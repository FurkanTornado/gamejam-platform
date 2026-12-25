import { lockEvent } from '@/lib/selection/selection-repository';
import { getDatabasePool } from '@/lib/db/pool';
import { insertAuditLog } from '@/lib/auth/auth-repository';
import { authorizeEventAction } from '@/lib/auth/authorization-service';
import type { AuthenticatedPrincipal } from '@/lib/auth/roles';
import { AppError, toAppError } from '@/lib/errors/app-error';
import { isContentRevision } from '@/lib/concurrency/content-revision';
import { findManagedEventBySlug } from '@/lib/events/event-management-repository';
import {
  isStudentReviewIdentity,
  sameStudentReviewIdentity,
} from '@/lib/applications/student-review-identity';
import {
  ensureApplicantEventMembership,
  findApplicationByEventAndUser,
  findApplicationByIdInEvent,
  findEventApplicationConfigByEventId,
  insertEmailVerificationToken,
  insertEventApplication,
  invalidatePendingEmailVerifications,
  listActiveDocumentsForApplication,
  listActiveDocumentsForEvent,
  listApplicationsByEventId,
  lockApplicationByEventAndUser,
  lockApplicationByIdInEvent,
  resetStudentStatusFromActiveCertificate,
  lockEmailVerificationTokenByHash,
  markEmailVerificationConsumed,
  toPublicDocumentMetadata,
  updateEventApplicationFields,
  updateStudentStatusVerification,
  upsertEventApplicationConfig,
} from '@/lib/applications/application-repository';
import {
  enqueueOutboxEmail,
  listOutboxMessagesForApplication,
} from '@/lib/applications/outbox-repository';
import {
  BAUN_MAILBOX_CHANNELS,
  EMAIL_VERIFICATION_TTL_MINUTES,
  type ApplicationDetailView,
  type ApplicationDocumentMetadata,
  type BaunMailboxChannel,
  type EventApplicationConfig,
  type EventApplicationRecord,
} from '@/lib/applications/types';
import {
  assertWithinRegistrationWindow,
  generateVerificationToken,
  hashVerificationToken,
  isDatabaseId,
  isWithinRegistrationWindow,
  validateApplicationInput,
  validateEventApplicationConfigInput,
} from '@/lib/applications/validation';

function buildVerificationEmailBody(params: {
  eventName: string;
  eventSlug: string;
  targetEmail: string;
  mailboxChannel: BaunMailboxChannel;
  rawToken: string;
  expiresAt: Date;
}): string {
  const channelInfo = BAUN_MAILBOX_CHANNELS[params.mailboxChannel];
  const baseUrl = (process.env.BETTER_AUTH_URL ?? 'http://localhost:3000').replace(/\/+$/, '');
  const verifyUrl = `${baseUrl}/events/${encodeURIComponent(params.eventSlug)}/apply?verifyToken=${encodeURIComponent(params.rawToken)}`;
  const portalLine = channelInfo.portalUrl
    ? `Posta kutusu: ${channelInfo.label} (${channelInfo.portalUrl})`
    : `Posta kutusu: ${channelInfo.label}`;

  return [
    `${params.eventName} başvurunuz için e-posta sahipliği doğrulama bağlantısı:`,
    verifyUrl,
    `Doğrulama kodu: ${params.rawToken}`,
    `Bağlı adres: ${params.targetEmail}`,
    portalLine,
    `Son geçerlilik (UTC): ${params.expiresAt.toISOString()}`,
    'Bu bağlantı tek kullanımlıktır ve yalnızca girilen adrese bağlıdır; başka bir üniversite posta kutusuyla ortak değildir.',
    'Not: E-posta doğrulaması aktif öğrencilik belgesi incelemesinin yerine geçmez.',
  ].join('\n');
}

function mapPgUniqueConflict(error: unknown): AppError | null {
  const pgError = error as { code?: string; constraint?: string } | null;
  if (pgError?.code !== '23505') return null;

  switch (pgError.constraint) {
    case 'event_applications_event_user_unique':
      return new AppError('CONFLICT', 'Bu etkinlik için zaten bir başvurunuz bulunuyor.');
    case 'event_applications_event_student_number_unique':
      return new AppError('CONFLICT', 'Bu öğrenci numarası ile bu etkinlikte zaten başvuru yapılmış.');
    case 'event_applications_event_email_unique':
      return new AppError('CONFLICT', 'Bu üniversite e-posta adresi ile bu etkinlikte zaten başvuru yapılmış.');
    default:
      return new AppError('CONFLICT', 'Mükerrer başvuru kaydı engellendi.');
  }
}

export async function getPublicEventApplicationConfig(
  eventSlug: string,
): Promise<{ eventId: string; eventSlug: string; eventName: string; config: EventApplicationConfig; registrationOpen: boolean }> {
  const event = await findManagedEventBySlug(eventSlug.trim());
  if (!event || event.status !== 'published' || !event.settings.visibility.public) {
    throw new AppError('NOT_FOUND', 'Etkinlik bulunamadı.');
  }
  const config = await findEventApplicationConfigByEventId(event.id);
  return {
    eventId: event.id,
    eventSlug: event.slug,
    eventName: event.name,
    config,
    registrationOpen: isWithinRegistrationWindow(event),
  };
}

export async function getOrganizerEventApplicationConfig(
  principal: AuthenticatedPrincipal,
  eventSlug: string,
): Promise<EventApplicationConfig> {
  const { event } = await authorizeEventAction(principal, eventSlug, 'event:manage_settings');
  return findEventApplicationConfigByEventId(event.id);
}

export async function updateOrganizerEventApplicationConfig(
  principal: AuthenticatedPrincipal,
  eventSlug: string,
  rawPayload: unknown,
): Promise<EventApplicationConfig> {
  const { event } = await authorizeEventAction(principal, eventSlug, 'event:manage_settings');
  if (!rawPayload || typeof rawPayload !== 'object' || Array.isArray(rawPayload)) {
    throw new AppError('VALIDATION_ERROR', 'Başvuru ayarları geçerli bir nesne olmalıdır.');
  }
  const expectedRevision = (rawPayload as Record<string, unknown>).expectedRevision;
  if (!isContentRevision(expectedRevision)) {
    throw new AppError('VALIDATION_ERROR', 'Başvuru ayarları için geçerli bir başlangıç bilgisi gereklidir. Sayfayı yenileyip yeniden dene.');
  }
  const validated = validateEventApplicationConfigInput(rawPayload);

  const saved = await upsertEventApplicationConfig(
    event.id,
    validated.facultiesDepartments,
    validated.fieldConfig,
    principal.userId,
    expectedRevision,
  );

  await insertAuditLog({
    actorUserId: principal.userId,
    action: 'application_config:update',
    resourceType: 'event_application_config',
    resourceId: event.id,
    eventId: event.id,
    outcome: 'succeeded',
    metadata: {
      facultyCount: validated.facultiesDepartments.length,
      customFieldCount: validated.fieldConfig.customFields.length,
    },
  });

  return saved;
}

export async function getOwnApplicationForEvent(
  principal: AuthenticatedPrincipal,
  eventSlug: string,
): Promise<ApplicationDetailView | null> {
  const event = await findManagedEventBySlug(eventSlug.trim());
  if (!event || (event.status === 'draft' && !principal.globalRoles.includes('system_admin'))) {
    throw new AppError('NOT_FOUND', 'Etkinlik bulunamadı.');
  }

  const application = await findApplicationByEventAndUser(event.id, principal.userId);
  if (!application) {
    return null;
  }

  const [documents, outboxMessages] = await Promise.all([
    listActiveDocumentsForApplication(application.id),
    listOutboxMessagesForApplication(application.id),
  ]);

  const editable =
    isWithinRegistrationWindow(event) &&
    (application.applicationStatus === 'draft' || application.applicationStatus === 'submitted');

  return {
    application,
    documents: documents.map(toPublicDocumentMetadata),
    outboxMessages,
    editable,
    mailboxInfo: BAUN_MAILBOX_CHANNELS[application.emailMailboxChannel],
  };
}

export async function submitOwnApplicationForEvent(
  principal: AuthenticatedPrincipal,
  eventSlug: string,
  rawPayload: unknown,
): Promise<ApplicationDetailView> {
  const event = await findManagedEventBySlug(eventSlug.trim());
  if (!event || !event.settings.visibility.public) {
    throw new AppError('NOT_FOUND', 'Etkinlik bulunamadı.');
  }
  assertWithinRegistrationWindow(event);

  const config = await findEventApplicationConfigByEventId(event.id);
  const { input, mailboxChannel } = validateApplicationInput(rawPayload, event, config);

  const pool = getDatabasePool();
  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    await lockEvent(client, event.id);

    await lockEvent(client, event.id);
    const lockedEvent = await findManagedEventBySlug(event.slug, client);
    if (!lockedEvent || !lockedEvent.settings.visibility.public) throw new AppError('NOT_FOUND', 'Etkinlik bulunamadı.');
    assertWithinRegistrationWindow(lockedEvent);
    validateApplicationInput(rawPayload, lockedEvent, config);
    const existing = await lockApplicationByEventAndUser(client, event.id, principal.userId);
    if (existing) {
      throw new AppError('CONFLICT', 'Bu etkinlik için zaten bir başvurunuz bulunuyor.');
    }

    const application = await insertEventApplication(client, {
      eventId: event.id,
      eventSlug: event.slug,
      applicantUserId: principal.userId,
      input,
      mailboxChannel,
    });

    await ensureApplicantEventMembership(client, event.id, principal.userId);

    const { rawToken, tokenHash } = generateVerificationToken();
    const expiresAt = new Date(Date.now() + EMAIL_VERIFICATION_TTL_MINUTES * 60 * 1000);
    await insertEmailVerificationToken(client, {
      applicationId: application.id,
      eventId: event.id,
      targetEmail: application.universityEmail,
      mailboxChannel,
      tokenHash,
      expiresAt,
    });

    await enqueueOutboxEmail(
      {
        deduplicationKey: `app:${application.id}:verify:${tokenHash.slice(0, 16)}`,
        eventId: event.id,
        applicationId: application.id,
        recipientEmail: application.universityEmail,
        mailboxChannel,
        messageType: 'email_verification',
        subject: `${event.name} — E-posta Sahipliği Doğrulama`,
        bodyText: buildVerificationEmailBody({
          eventName: event.name,
          eventSlug: event.slug,
          targetEmail: application.universityEmail,
          mailboxChannel,
          rawToken,
          expiresAt,
        }),
      },
      client,
    );

    await enqueueOutboxEmail(
      {
        deduplicationKey: `app:${application.id}:received:v1`,
        eventId: event.id,
        applicationId: application.id,
        recipientEmail: application.universityEmail,
        mailboxChannel,
        messageType: 'application_received',
        subject: `${event.name} — Başvurunuz Alındı`,
        bodyText: [
          `Merhaba ${application.fullName},`,
          `${event.name} başvurunuz kaydedildi (Başvuru No: #${application.id}).`,
          'Sonraki adımlar: (1) Girilen e-posta adresinizi doğrulayın, (2) Transkript (en fazla 10 MB PDF) ve e-Devlet öğrenci belgenizi (ayrı PDF) yükleyin.',
        ].join('\n'),
      },
      client,
    );

    await insertAuditLog(
      {
        actorUserId: principal.userId,
        action: 'application:create',
        resourceType: 'event_application',
        resourceId: application.id,
        eventId: event.id,
        outcome: 'succeeded',
        metadata: {
          mailboxChannel,
          category: application.category,
        },
      },
      client,
    );

    await client.query('COMMIT');

    const [documents, outboxMessages] = await Promise.all([
      listActiveDocumentsForApplication(application.id),
      listOutboxMessagesForApplication(application.id),
    ]);

    return {
      application,
      documents: documents.map(toPublicDocumentMetadata),
      outboxMessages,
      editable: true,
      mailboxInfo: BAUN_MAILBOX_CHANNELS[mailboxChannel],
    };
  } catch (error) {
    await client.query('ROLLBACK');
    const conflict = mapPgUniqueConflict(error);
    if (conflict) {
      throw conflict;
    }
    if (error instanceof AppError) {
      throw error;
    }
    throw toAppError(error, 'INTERNAL', 'Başvuru kaydedilemedi.');
  } finally {
    client.release();
  }
}

export async function updateOwnApplicationForEvent(
  principal: AuthenticatedPrincipal,
  eventSlug: string,
  rawPayload: unknown,
): Promise<ApplicationDetailView> {
  const event = await findManagedEventBySlug(eventSlug.trim());
  if (!event || !event.settings.visibility.public) {
    throw new AppError('NOT_FOUND', 'Etkinlik bulunamadı.');
  }
  assertWithinRegistrationWindow(event);

  const config = await findEventApplicationConfigByEventId(event.id);
  const { input, mailboxChannel } = validateApplicationInput(rawPayload, event, config);

  const pool = getDatabasePool();
  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    await lockEvent(client, event.id);

    await lockEvent(client, event.id);
    const lockedEvent = await findManagedEventBySlug(event.slug, client);
    if (!lockedEvent || !lockedEvent.settings.visibility.public) throw new AppError('NOT_FOUND', 'Etkinlik bulunamadı.');
    assertWithinRegistrationWindow(lockedEvent);
    validateApplicationInput(rawPayload, lockedEvent, config);
    const existing = await lockApplicationByEventAndUser(client, event.id, principal.userId);
    if (!existing) {
      throw new AppError('NOT_FOUND', 'Güncellenecek başvuru bulunamadı.');
    }
    if (existing.applicationStatus !== 'draft' && existing.applicationStatus !== 'submitted') {
      throw new AppError('FORBIDDEN', 'Bu aşamadaki başvuru artık düzenlenemez.');
    }

    const currentEvent = await findManagedEventBySlug(event.slug, client);
    if (!currentEvent || !currentEvent.settings.visibility.public) throw new AppError('NOT_FOUND', 'Etkinlik bulunamadı.');
    assertWithinRegistrationWindow(currentEvent);
    const identityChanged = !sameStudentReviewIdentity(existing, input);
    const emailChanged = existing.universityEmail !== input.universityEmail;
    let updated = await updateEventApplicationFields(client, {
      applicationId: existing.id,
      eventSlug: event.slug,
      input,
      mailboxChannel,
      resetEmailVerification: emailChanged,
    });

    if (identityChanged) {
      await resetStudentStatusFromActiveCertificate(client, updated.id);
      updated = (await findApplicationByIdInEvent(event.id, updated.id, client))!;
    }

    if (emailChanged) {
      await invalidatePendingEmailVerifications(client, updated.id);
      const { rawToken, tokenHash } = generateVerificationToken();
      const expiresAt = new Date(Date.now() + EMAIL_VERIFICATION_TTL_MINUTES * 60 * 1000);
      await insertEmailVerificationToken(client, {
        applicationId: updated.id,
        eventId: event.id,
        targetEmail: updated.universityEmail,
        mailboxChannel,
        tokenHash,
        expiresAt,
      });

      await enqueueOutboxEmail(
        {
          deduplicationKey: `app:${updated.id}:verify:${tokenHash.slice(0, 16)}`,
          eventId: event.id,
          applicationId: updated.id,
          recipientEmail: updated.universityEmail,
          mailboxChannel,
          messageType: 'email_verification',
          subject: `${event.name} — Güncel E-posta Doğrulama`,
          bodyText: buildVerificationEmailBody({
            eventName: event.name,
            eventSlug: event.slug,
            targetEmail: updated.universityEmail,
            mailboxChannel,
            rawToken,
            expiresAt,
          }),
        },
        client,
      );
    }

    await enqueueOutboxEmail(
      {
        deduplicationKey: `app:${updated.id}:updated:${updated.updatedAt}`,
        eventId: event.id,
        applicationId: updated.id,
        recipientEmail: updated.universityEmail,
        mailboxChannel,
        messageType: 'application_updated',
        subject: `${event.name} — Başvurunuz Güncellendi`,
        bodyText: `${event.name} başvurunuz (No: #${updated.id}) başarıyla güncellendi.`,
      },
      client,
    );

    await insertAuditLog(
      {
        actorUserId: principal.userId,
        action: 'application:update',
        resourceType: 'event_application',
        resourceId: updated.id,
        eventId: event.id,
        outcome: 'succeeded',
        metadata: {
          emailChanged,
          mailboxChannel,
        },
      },
      client,
    );

    await client.query('COMMIT');

    const [documents, outboxMessages] = await Promise.all([
      listActiveDocumentsForApplication(updated.id),
      listOutboxMessagesForApplication(updated.id),
    ]);

    return {
      application: updated,
      documents: documents.map(toPublicDocumentMetadata),
      outboxMessages,
      editable: true,
      mailboxInfo: BAUN_MAILBOX_CHANNELS[mailboxChannel],
    };
  } catch (error) {
    await client.query('ROLLBACK');
    const conflict = mapPgUniqueConflict(error);
    if (conflict) {
      throw conflict;
    }
    if (error instanceof AppError) {
      throw error;
    }
    throw toAppError(error, 'INTERNAL', 'Başvuru güncellenemedi.');
  } finally {
    client.release();
  }
}

export async function resendOwnApplicationEmailVerification(
  principal: AuthenticatedPrincipal,
  eventSlug: string,
): Promise<{ outboxId: string; targetEmail: string; mailboxChannel: BaunMailboxChannel }> {
  const event = await findManagedEventBySlug(eventSlug.trim());
  if (!event || !event.settings.visibility.public) {
    throw new AppError('NOT_FOUND', 'Etkinlik bulunamadı.');
  }

  const pool = getDatabasePool();
  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    await lockEvent(client, event.id);

    const application = await lockApplicationByEventAndUser(client, event.id, principal.userId);
    if (!application) {
      throw new AppError('NOT_FOUND', 'Başvuru bulunamadı.');
    }
    if (application.emailVerificationStatus === 'verified') {
      throw new AppError('CONFLICT', 'Başvuru e-posta adresi zaten doğrulanmış.');
    }

    await invalidatePendingEmailVerifications(client, application.id);

    const { rawToken, tokenHash } = generateVerificationToken();
    const expiresAt = new Date(Date.now() + EMAIL_VERIFICATION_TTL_MINUTES * 60 * 1000);
    await insertEmailVerificationToken(client, {
      applicationId: application.id,
      eventId: event.id,
      targetEmail: application.universityEmail,
      mailboxChannel: application.emailMailboxChannel,
      tokenHash,
      expiresAt,
    });

    const outbox = await enqueueOutboxEmail(
      {
        deduplicationKey: `app:${application.id}:verify:${tokenHash.slice(0, 16)}`,
        eventId: event.id,
        applicationId: application.id,
        recipientEmail: application.universityEmail,
        mailboxChannel: application.emailMailboxChannel,
        messageType: 'email_verification',
        subject: `${event.name} — E-posta Sahipliği Doğrulama`,
        bodyText: buildVerificationEmailBody({
          eventName: event.name,
          eventSlug: event.slug,
          targetEmail: application.universityEmail,
          mailboxChannel: application.emailMailboxChannel,
          rawToken,
          expiresAt,
        }),
      },
      client,
    );

    await insertAuditLog(
      {
        actorUserId: principal.userId,
        action: 'application:resend_email_verification',
        resourceType: 'event_application',
        resourceId: application.id,
        eventId: event.id,
        outcome: 'succeeded',
        metadata: {
          mailboxChannel: application.emailMailboxChannel,
          outboxId: outbox.id,
        },
      },
      client,
    );

    await client.query('COMMIT');
    return {
      outboxId: outbox.id,
      targetEmail: application.universityEmail,
      mailboxChannel: application.emailMailboxChannel,
    };
  } catch (error) {
    await client.query('ROLLBACK');
    if (error instanceof AppError) {
      throw error;
    }
    throw toAppError(error, 'INTERNAL', 'Doğrulama bağlantısı yeniden oluşturulamadı.');
  } finally {
    client.release();
  }
}

export async function verifyOwnApplicationEmailToken(
  principal: AuthenticatedPrincipal,
  eventSlug: string,
  rawTokenInput: unknown,
): Promise<{
  applicationId: string;
  verifiedEmail: string;
  mailboxChannel: BaunMailboxChannel;
  studentStatusVerification: EventApplicationRecord['studentStatusVerification'];
}> {
  if (typeof rawTokenInput !== 'string' || !/^[a-f0-9]{48}$/.test(rawTokenInput.trim())) {
    throw new AppError('INVALID_TOKEN', 'Geçerli bir doğrulama kodu gereklidir.');
  }

  const event = await findManagedEventBySlug(eventSlug.trim());
  if (!event) {
    throw new AppError('NOT_FOUND', 'Etkinlik bulunamadı.');
  }

  const tokenHash = hashVerificationToken(rawTokenInput.trim());
  const pool = getDatabasePool();
  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    await lockEvent(client, event.id);

    const locked = await lockEmailVerificationTokenByHash(client, tokenHash, event.id);
    if (!locked) {
      throw new AppError('INVALID_TOKEN', 'Doğrulama bağlantısı geçersiz.');
    }

    if (locked.applicantUserId !== principal.userId) {
      await insertAuditLog(
        {
          actorUserId: principal.userId,
          action: 'application:verify_email',
          resourceType: 'application_email_verification',
          resourceId: locked.id,
          eventId: event.id,
          outcome: 'denied',
          metadata: { reason: 'owner_mismatch' },
        },
        client,
      );
      await client.query('COMMIT');
      throw new AppError('FORBIDDEN', 'Bu doğrulama bağlantısı başka bir başvuruya aittir.');
    }

    if (locked.consumedAt !== null || locked.invalidatedAt !== null) {
      throw new AppError('INVALID_TOKEN', 'Doğrulama bağlantısı daha önce kullanılmış veya geçersiz kılınmış.');
    }

    if (new Date(locked.expiresAt).getTime() <= Date.now()) {
      throw new AppError('INVALID_TOKEN', 'Doğrulama bağlantısının süresi dolmuş.');
    }

    if (locked.targetEmail !== locked.applicationEmail) {
      throw new AppError(
        'INVALID_TOKEN',
        'Doğrulama bağlantısı yalnızca oluşturulduğu e-posta adresine bağlıdır.',
      );
    }

    await markEmailVerificationConsumed(client, locked.id, locked.applicationId, locked.targetEmail);

    const updatedApp = await findApplicationByIdInEvent(event.id, locked.applicationId, client);

    await insertAuditLog(
      {
        actorUserId: principal.userId,
        action: 'application:verify_email',
        resourceType: 'event_application',
        resourceId: locked.applicationId,
        eventId: event.id,
        outcome: 'succeeded',
        metadata: {
          mailboxChannel: locked.mailboxChannel,
          studentStatusUnchanged: updatedApp?.studentStatusVerification ?? 'unverified',
        },
      },
      client,
    );

    await client.query('COMMIT');

    return {
      applicationId: locked.applicationId,
      verifiedEmail: locked.targetEmail,
      mailboxChannel: locked.mailboxChannel,
      studentStatusVerification: updatedApp?.studentStatusVerification ?? 'unverified',
    };
  } catch (error) {
    await client.query('ROLLBACK');
    if (error instanceof AppError) {
      throw error;
    }
    throw toAppError(error, 'INTERNAL', 'E-posta doğrulaması tamamlanamadı.');
  } finally {
    client.release();
  }
}

export type OrganizerApplicationItem = {
  application: EventApplicationRecord;
  documents: ApplicationDocumentMetadata[];
};

export async function listEventApplicationsForOrganizer(
  principal: AuthenticatedPrincipal,
  eventSlug: string,
): Promise<OrganizerApplicationItem[]> {
  const { event } = await authorizeEventAction(principal, eventSlug, 'event:manage_settings');
  const [applications, documents] = await Promise.all([
    listApplicationsByEventId(event.id),
    listActiveDocumentsForEvent(event.id),
  ]);

  const docsByApp = new Map<string, ApplicationDocumentMetadata[]>();
  for (const doc of documents) {
    const existing = docsByApp.get(doc.applicationId) ?? [];
    existing.push(toPublicDocumentMetadata(doc));
    docsByApp.set(doc.applicationId, existing);
  }

  return applications.map((application) => ({
    application,
    documents: docsByApp.get(application.id) ?? [],
  }));
}

export async function reviewApplicationStudentStatus(
  principal: AuthenticatedPrincipal,
  eventSlug: string,
  applicationId: string,
  rawPayload: unknown,
): Promise<EventApplicationRecord> {
  if (!isDatabaseId(applicationId)) {
    throw new AppError('VALIDATION_ERROR', 'Geçerli bir başvuru kimliği gereklidir.');
  }

  const { event } = await authorizeEventAction(principal, eventSlug, 'event:manage_settings');

  if (!rawPayload || typeof rawPayload !== 'object' || Array.isArray(rawPayload)) {
    throw new AppError('VALIDATION_ERROR', 'İnceleme kararı geçerli bir nesne olmalıdır.');
  }
  const body = rawPayload as Record<string, unknown>;
  if (!isDatabaseId(body.documentId)) {
    throw new AppError('VALIDATION_ERROR', 'İncelenen öğrenci belgesinin kimliği gereklidir.');
  }
  const documentId = body.documentId;
  if (!isStudentReviewIdentity(body.identity)) {
    throw new AppError('VALIDATION_ERROR', 'İncelenen kimliğin tüm alanları geçerli olmalıdır.');
  }
  const identity = body.identity;
  const decision = body.decision;
  if (decision !== 'verified' && decision !== 'rejected') {
    throw new AppError('VALIDATION_ERROR', 'Karar yalnızca verified veya rejected olabilir.');
  }
  const note = typeof body.note === 'string' ? body.note.trim() : '';
  if (note.length > 500) {
    throw new AppError('VALIDATION_ERROR', 'İnceleme notu en fazla 500 karakter olabilir.');
  }
  if (decision === 'rejected' && !note) {
    throw new AppError('VALIDATION_ERROR', 'Red kararında gerekçe notu zorunludur.');
  }

  const pool = getDatabasePool();
  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    await lockEvent(client, event.id);

    const application = await lockApplicationByIdInEvent(client, event.id, applicationId);
    if (!application) {
      throw new AppError('NOT_FOUND', 'Başvuru bu etkinlikte bulunamadı.');
    }
    if (application.applicantUserId === principal.userId) {
      throw new AppError('FORBIDDEN', 'Kendi başvurunuzun öğrencilik durumuna karar veremezsiniz.');
    }
    if (!sameStudentReviewIdentity(application, identity)) {
      throw new AppError('CONFLICT', 'Başvuranın kimlik bilgileri değişti. Yenilenen listeyi inceleyin.');
    }

    const docs = await listActiveDocumentsForApplication(application.id, client);
    const cleanCert = docs.find(
      (doc) => doc.documentKind === 'student_certificate' && doc.scanStatus === 'clean' && doc.storageZone === 'private_clean',
    );
    if (!cleanCert || cleanCert.id !== documentId) {
      throw new AppError('CONFLICT', 'Öğrenci belgesi değişti veya artık incelemeye açık değil. Listeyi yenileyin.');
    }
    await updateStudentStatusVerification(client, {
      applicationId: application.id,
      status: decision,
      reviewedBy: principal.userId,
      note,
    });

    const updated = await findApplicationByIdInEvent(event.id, application.id, client);
    if (!updated) {
      throw new AppError('NOT_FOUND', 'Başvuru güncellenemedi.');
    }

    await enqueueOutboxEmail(
      {
        deduplicationKey: `app:${updated.id}:student-status:${decision}:${updated.studentStatusReviewedAt ?? ''}`,
        eventId: event.id,
        applicationId: updated.id,
        recipientEmail: updated.universityEmail,
        mailboxChannel: updated.emailMailboxChannel,
        messageType: 'student_status_reviewed',
        subject: `${event.name} — Öğrenci Belgesi İnceleme Sonucu`,
        bodyText:
          decision === 'verified'
            ? `${event.name} başvurunuzdaki e-Devlet öğrenci belgesi yetkili manuel incelemede onaylandı.`
            : `${event.name} başvurunuzdaki e-Devlet öğrenci belgesi manuel incelemede reddedildi. Not: ${note}`,
      },
      client,
    );

    await insertAuditLog(
      {
        actorUserId: principal.userId,
        action: 'application:review_student_status',
        resourceType: 'event_application',
        resourceId: updated.id,
        eventId: event.id,
        outcome: 'succeeded',
        metadata: {
          decision,
          studentCertificateDocumentId: cleanCert?.id ?? null,
        },
      },
      client,
    );

    await client.query('COMMIT');
    return updated;
  } catch (error) {
    await client.query('ROLLBACK');
    if (error instanceof AppError) {
      throw error;
    }
    throw toAppError(error, 'INTERNAL', 'Öğrenci statüsü incelemesi kaydedilemedi.');
  } finally {
    client.release();
  }
}
