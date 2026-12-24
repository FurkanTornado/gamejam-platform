import { lockEvent } from '@/lib/selection/selection-repository';
import { getDatabasePool } from '@/lib/db/pool';
import { insertAuditLog } from '@/lib/auth/auth-repository';
import { evaluateAuthorizationDecision, type AuthenticatedPrincipal } from '@/lib/auth/roles';
import { AppError, toAppError } from '@/lib/errors/app-error';
import { findManagedEventBySlug } from '@/lib/events/event-management-repository';
import {
  deactivateActiveDocumentOfKind,
  lockApplicationByEventAndUser,
  lockApplicationForDocuments,
  findDocumentByIdInEvent,
  insertQuarantinedDocument,
  softDeleteDocumentById,
  sumActiveDocumentBytesForApplicationExcludingKind,
  sumCumulativeUserEventUploadBytes,
  toPublicDocumentMetadata,
  updateDocumentScanOutcome,
  resetStudentStatusFromActiveCertificate,
} from '@/lib/applications/application-repository';
import {
  resolveDocumentScannerAdapter,
  type DocumentScannerAdapter,
} from '@/lib/applications/document-scanner';
import {
  promoteQuarantineDocumentToClean,
  readCleanPrivateDocumentFile,
  restoreCleanDocumentToQuarantine,
  removePrivateDocumentFile,
  writeQuarantineDocumentFile,
} from '@/lib/applications/private-storage';
import {
  APPLICATION_ACTIVE_QUOTA_BYTES,
  USER_EVENT_UPLOAD_QUOTA_BYTES,
  type ApplicationDocumentMetadata,
  type DocumentKind,
} from '@/lib/applications/types';
import {
  assertWithinRegistrationWindow,
  isDatabaseId,
  isDocumentKind,
  validatePdfUpload,
} from '@/lib/applications/validation';

export async function uploadOwnApplicationDocument(
  principal: AuthenticatedPrincipal,
  eventSlug: string,
  input: {
    documentKind: string;
    originalFilename: string;
    declaredMimeType: string;
    buffer: Buffer;
  },
  scannerOverride?: DocumentScannerAdapter,
): Promise<ApplicationDocumentMetadata> {
  if (!isDocumentKind(input.documentKind)) {
    throw new AppError(
      'VALIDATION_ERROR',
      'Belge türü yalnızca transcript (transkript) veya student_certificate (e-Devlet öğrenci belgesi) olabilir.',
    );
  }
  const documentKind: DocumentKind = input.documentKind;

  const event = await findManagedEventBySlug(eventSlug.trim());
  if (!event || !event.settings.visibility.public) {
    throw new AppError('NOT_FOUND', 'Etkinlik bulunamadı.');
  }
  assertWithinRegistrationWindow(event);

  const validated = validatePdfUpload({
    kind: documentKind,
    originalFilename: input.originalFilename,
    declaredMimeType: input.declaredMimeType,
    buffer: input.buffer,
  });

  const pool = getDatabasePool();
  const client = await pool.connect();
  const replacedFilesToRemove: string[] = [];
  let quarantineRelPath: string | null = null;
  let applicationId: string;
  let createdDocId: string;

  try {
    await client.query('BEGIN');
    await lockEvent(client, event.id);
    const application = await lockApplicationByEventAndUser(client, event.id, principal.userId);
    if (!application) {
      throw new AppError('NOT_FOUND', 'Belge yüklemeden önce etkinlik başvurusunu oluşturmalısınız.');
    }
    if (application.applicationStatus !== 'draft' && application.applicationStatus !== 'submitted') {
      throw new AppError('FORBIDDEN', 'Bu aşamadaki başvuruya yeni belge yüklenemez.');
    }
    const currentEvent = await findManagedEventBySlug(event.slug, client);
    if (!currentEvent || !currentEvent.settings.visibility.public) throw new AppError('NOT_FOUND', 'Etkinlik bulunamadı.');
    assertWithinRegistrationWindow(currentEvent);
    applicationId = application.id;

    const otherActiveBytes = await sumActiveDocumentBytesForApplicationExcludingKind(applicationId, documentKind, client);
    const cumulativeUserEventBytes = await sumCumulativeUserEventUploadBytes(event.id, principal.userId, client);
    if (otherActiveBytes + validated.byteSize > APPLICATION_ACTIVE_QUOTA_BYTES) {
      throw new AppError('VALIDATION_ERROR', 'Başvuru belge kotası (20 MB) aşıldı.');
    }
    if (cumulativeUserEventBytes + validated.byteSize > USER_EVENT_UPLOAD_QUOTA_BYTES) {
      throw new AppError('VALIDATION_ERROR', 'Etkinlik kullanıcı belge yükleme kotası (25 MB) aşıldı.');
    }

    const written = await writeQuarantineDocumentFile(validated.safeStorageName, input.buffer);
    quarantineRelPath = written.storageRelativePath;

    const deactivated = await deactivateActiveDocumentOfKind(
      client,
      applicationId,
      documentKind,
      principal.userId,
    );
    for (const oldDoc of deactivated) {
      replacedFilesToRemove.push(oldDoc.storageRelativePath);
    }

    const inserted = await insertQuarantinedDocument(client, {
      applicationId,
      eventId: event.id,
      ownerUserId: principal.userId,
      documentKind,
      originalFilename: validated.originalFilename,
      safeStorageName: validated.safeStorageName,
      storageRelativePath: quarantineRelPath,
      declaredMimeType: validated.declaredMimeType,
      detectedMimeType: validated.detectedMimeType,
      byteSize: validated.byteSize,
      sha256: validated.sha256,
    });
    createdDocId = inserted.id;
    if (documentKind === 'student_certificate') {
      await resetStudentStatusFromActiveCertificate(client, applicationId);
    }

    await insertAuditLog(
      {
        actorUserId: principal.userId,
        action: 'document:upload_quarantine',
        resourceType: 'application_document',
        resourceId: inserted.id,
        eventId: event.id,
        outcome: 'succeeded',
        metadata: {
          documentKind,
          byteSize: validated.byteSize,
          sha256: validated.sha256,
          retentionPolicyStatus: 'pending_user_decision',
        },
      },
      client,
    );

    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    if (quarantineRelPath) await removePrivateDocumentFile(quarantineRelPath).catch(() => {});
    if (error instanceof AppError) {
      throw error;
    }
    throw toAppError(error, 'INTERNAL', 'Belge karantina kaydı oluşturulamadı.');
  } finally {
    client.release();
  }

  // Clean up replaced disk files after DB commit
  for (const oldPath of replacedFilesToRemove) {
    await removePrivateDocumentFile(oldPath).catch(() => {});
  }

  // 2. Run swappable scanner adapter (strictly fail-closed in production or when unconfigured)
  const adapter = scannerOverride ?? resolveDocumentScannerAdapter();
  let scanResult;
  try {
    scanResult = await adapter.scan({
      documentId: createdDocId,
      safeStorageName: validated.safeStorageName,
      documentKind,
      byteSize: validated.byteSize,
      sha256: validated.sha256,
      content: input.buffer,
    });
  } catch {
    scanResult = {
      verdict: 'error' as const,
      adapterName: adapter.name,
      detail: 'Tarama adaptörü çalışma hatası verdi; belge karantinada kapalı (fail-closed).',
      scannedAt: new Date().toISOString(),
    };
  }

  // Scanning runs without a database lock. Reacquire the application lock before
  // moving any file or publishing the result, so replacement and deletion win
  // when they have already committed.
  const updateClient = await pool.connect();
  let promotedPath: string | null = null;
  try {
    await updateClient.query('BEGIN');
    await lockEvent(updateClient, event.id);
    await lockApplicationForDocuments(updateClient, applicationId);
    const current = await findDocumentByIdInEvent(event.id, createdDocId, updateClient);
    if (!current) throw new AppError('NOT_FOUND', 'Belge bulunamadı.');
    if (!current.isActive || current.deletedAt !== null) {
      await updateClient.query('COMMIT');
      await removePrivateDocumentFile(quarantineRelPath).catch(() => {});
      return toPublicDocumentMetadata(current);
    }

    let finalRelativePath = quarantineRelPath;
    let finalZone: 'quarantine' | 'private_clean' = 'quarantine';
    let effectiveVerdict = scanResult.verdict;
    let effectiveDetail = scanResult.detail;
    if (effectiveVerdict === 'clean') {
      try {
        const promoted = await promoteQuarantineDocumentToClean(validated.safeStorageName);
        promotedPath = promoted.storageRelativePath;
        finalRelativePath = promotedPath;
        finalZone = 'private_clean';
      } catch {
        effectiveVerdict = 'error';
        effectiveDetail = 'Temiz alana taşıma başarısız; belge karantinada kapalı (fail-closed).';
      }
    }

    const finalized = await updateDocumentScanOutcome(updateClient, {
      documentId: createdDocId,
      scanStatus: effectiveVerdict,
      storageZone: finalZone,
      storageRelativePath: finalRelativePath,
      scanAdapter: scanResult.adapterName,
      scanDetail: effectiveDetail,
      scannedAt: scanResult.scannedAt,
    });

    if (documentKind === 'student_certificate' && effectiveVerdict === 'clean') {
      await resetStudentStatusFromActiveCertificate(updateClient, applicationId);
    }

    await insertAuditLog(
      {
        actorUserId: principal.userId,
        action: 'document:scan_complete',
        resourceType: 'application_document',
        resourceId: finalized.id,
        eventId: event.id,
        outcome: effectiveVerdict === 'clean' ? 'succeeded' : 'failed',
        metadata: {
          documentKind,
          scanStatus: finalized.scanStatus,
          scanAdapter: finalized.scanAdapter,
          storageZone: finalized.storageZone,
        },
      },
      updateClient,
    );

    await updateClient.query('COMMIT');
    return toPublicDocumentMetadata(finalized);
  } catch (error) {
    // Restore the quarantine file while the application lock is still held.
    try {
      if (promotedPath) await restoreCleanDocumentToQuarantine(validated.safeStorageName);
    } finally {
      await updateClient.query('ROLLBACK');
    }
    if (error instanceof AppError) throw error;
    throw toAppError(error, 'INTERNAL', 'Belge tarama sonucu kaydedilemedi.');
  } finally {
    updateClient.release();
  }
}

export async function downloadAuthorizedApplicationDocument(
  principal: AuthenticatedPrincipal,
  eventSlug: string,
  documentId: string,
): Promise<{
  buffer: Buffer;
  filename: string;
  contentType: 'application/pdf';
  sha256: string;
}> {
  if (!isDatabaseId(documentId)) {
    throw new AppError('VALIDATION_ERROR', 'Geçerli bir belge kimliği gereklidir.');
  }

  const event = await findManagedEventBySlug(eventSlug.trim());
  if (!event) {
    throw new AppError('NOT_FOUND', 'Etkinlik bulunamadı.');
  }

  const doc = await findDocumentByIdInEvent(event.id, documentId);
  if (!doc || !doc.isActive || doc.deletedAt !== null) {
    await insertAuditLog({
      actorUserId: principal.userId,
      action: 'document:download',
      resourceType: 'application_document',
      resourceId: documentId,
      eventId: event.id,
      outcome: 'denied',
      metadata: { reason: 'document_not_found' },
    });
    throw new AppError('NOT_FOUND', 'Belge bulunamadı.');
  }

  // Server-side ownership, role, and event-scope check (AC-06 & AC-07)
  const decision = evaluateAuthorizationDecision({
    principal,
    action: 'event:read_private_resource',
    eventId: event.id,
    resourceOwnerUserId: doc.ownerUserId,
  });

  if (!decision.allowed) {
    await insertAuditLog({
      actorUserId: principal.userId,
      action: 'document:download',
      resourceType: 'application_document',
      resourceId: doc.id,
      eventId: event.id,
      outcome: 'denied',
      metadata: {
        reason: decision.reason,
        documentKind: doc.documentKind,
      },
    });
    throw new AppError('FORBIDDEN', 'Bu özel belgeye erişim yetkiniz bulunmuyor.');
  }

  // Fail-closed scan gate: ONLY clean documents in private_clean zone can be read
  if (doc.scanStatus !== 'clean' || doc.storageZone !== 'private_clean') {
    await insertAuditLog({
      actorUserId: principal.userId,
      action: 'document:download',
      resourceType: 'application_document',
      resourceId: doc.id,
      eventId: event.id,
      outcome: 'denied',
      metadata: {
        reason: 'scan_not_clean_fail_closed',
        scanStatus: doc.scanStatus,
        storageZone: doc.storageZone,
      },
    });
    throw new AppError(
      'FORBIDDEN',
      'Belge yalnızca temiz tarama sonucunda yetkili erişime açılır; bekleme, ret veya hata durumlarında erişim kapalıdır.',
    );
  }

  const buffer = await readCleanPrivateDocumentFile(doc.storageRelativePath);

  await insertAuditLog({
    actorUserId: principal.userId,
    action: 'document:download',
    resourceType: 'application_document',
    resourceId: doc.id,
    eventId: event.id,
    outcome: 'allowed',
    metadata: {
      reason: decision.reason,
      matchedRoles: decision.matchedRoles,
      documentKind: doc.documentKind,
    },
  });

  return {
    buffer,
    filename: doc.safeStorageName,
    contentType: 'application/pdf',
    sha256: doc.sha256,
  };
}

export async function deleteAuthorizedApplicationDocument(
  principal: AuthenticatedPrincipal,
  eventSlug: string,
  documentId: string,
): Promise<{ id: string; deleted: true }> {
  if (!isDatabaseId(documentId)) {
    throw new AppError('VALIDATION_ERROR', 'Geçerli bir belge kimliği gereklidir.');
  }

  const event = await findManagedEventBySlug(eventSlug.trim());
  if (!event) {
    throw new AppError('NOT_FOUND', 'Etkinlik bulunamadı.');
  }

  const doc = await findDocumentByIdInEvent(event.id, documentId);
  if (!doc || !doc.isActive || doc.deletedAt !== null) {
    throw new AppError('NOT_FOUND', 'Belge bulunamadı.');
  }

  const decision = evaluateAuthorizationDecision({
    principal,
    action: 'event:manage_resource',
    eventId: event.id,
    resourceOwnerUserId: doc.ownerUserId,
  });

  if (!decision.allowed) {
    await insertAuditLog({
      actorUserId: principal.userId,
      action: 'document:delete',
      resourceType: 'application_document',
      resourceId: doc.id,
      eventId: event.id,
      outcome: 'denied',
      metadata: { reason: decision.reason },
    });
    throw new AppError('FORBIDDEN', 'Bu belgeyi silme yetkiniz bulunmuyor.');
  }

  const pool = getDatabasePool();
  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    await lockEvent(client, event.id);
    await lockApplicationForDocuments(client, doc.applicationId);
    const current = await findDocumentByIdInEvent(event.id, doc.id, client);
    if (!current || !current.isActive || current.deletedAt !== null) throw new AppError('NOT_FOUND', 'Belge bulunamadı.');
    // Organizers and administrators retain their existing authority outside the edit window.
    if (decision.reason === 'resource_owner_match') {
      const currentEvent = await findManagedEventBySlug(event.slug, client);
      if (!currentEvent || !currentEvent.settings.visibility.public) throw new AppError('NOT_FOUND', 'Etkinlik bulunamadı.');
      assertWithinRegistrationWindow(currentEvent);
      const app = await lockApplicationByEventAndUser(client, event.id, principal.userId);
      if (!app || app.id !== current.applicationId || !['draft', 'submitted'].includes(app.applicationStatus)) {
        throw new AppError('FORBIDDEN', 'Bu aşamadaki başvurunun belgesi silinemez.');
      }
    }
    const deleted = await softDeleteDocumentById(client, current.id, principal.userId);
    if (!deleted) throw new AppError('NOT_FOUND', 'Belge bulunamadı.');
    doc.storageRelativePath = deleted.storageRelativePath;
    if (current.documentKind === 'student_certificate') {
      await resetStudentStatusFromActiveCertificate(client, current.applicationId);
    }
    await insertAuditLog(
      {
        actorUserId: principal.userId,
        action: 'document:delete',
        resourceType: 'application_document',
        resourceId: doc.id,
        eventId: event.id,
        outcome: 'succeeded',
        metadata: {
          documentKind: doc.documentKind,
          reason: decision.reason,
        },
      },
      client,
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    if (error instanceof AppError) {
      throw error;
    }
    throw toAppError(error, 'INTERNAL', 'Belge silinemedi.');
  } finally {
    client.release();
  }

  await removePrivateDocumentFile(doc.storageRelativePath).catch(() => {});
  return { id: doc.id, deleted: true };
}
