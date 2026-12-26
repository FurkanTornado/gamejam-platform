import type { PoolClient } from 'pg';
import { getDatabasePool } from '@/lib/db/pool';
import { insertAuditLog } from '@/lib/auth/auth-repository';
import { authorizeEventAction } from '@/lib/auth/authorization-service';
import type { AuthenticatedPrincipal, EventRoleCode } from '@/lib/auth/roles';
import { AppError, toAppError } from '@/lib/errors/app-error';
import { isDatabaseId } from '@/lib/applications/validation';
import {
  dispatchLocalSyntheticOutboxBatch,
  type OutboxDispatchResult,
} from '@/lib/applications/outbox-service';
import { consumeEventRateLimit } from '@/lib/social/rate-limit';
import {
  ANNOUNCEMENT_TARGET_ROLES,
  ACTIVE_REMINDER_TYPES,
  parseTurkeyDateTime,
  validateTemplatePlaceholders,
  type MemberAnnouncementItem,
  type OrganizerAnnouncementRecord,
  type ReminderSettingRecord,
  type ReminderType,
} from './announcement-types';
import {
  cancelAnnouncementOutbox,
  enqueueDueOutboxNotificationsForEvent,
  insertAnnouncement,
  listOrganizerAnnouncements,
  listReminderSettings,
  listVisibleAnnouncementsForMember,
} from './announcement-repository';

const INVALID_UNICODE =
  /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?:^|[^\uD800-\uDBFF])[\uDC00-\uDFFF]/;

function assertText(value: unknown, max: number, label: string, required = true): string {
  if (typeof value !== 'string' || value.includes('\0') || INVALID_UNICODE.test(value)) {
    throw new AppError('VALIDATION_ERROR', `${label} geçersiz.`);
  }
  const trimmed = value.trim();
  if (required && !trimmed) {
    throw new AppError('VALIDATION_ERROR', `${label} zorunludur.`);
  }
  if (trimmed.length > max) {
    throw new AppError('VALIDATION_ERROR', `${label} en fazla ${max} karakter olabilir.`);
  }
  return trimmed;
}

function assertPositiveInt(value: unknown, min: number, max: number, label: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new AppError('VALIDATION_ERROR', `${label} ${min} ile ${max} arasında tam sayı olmalıdır.`);
  }
  return value;
}

function parseTargetRoles(value: unknown): EventRoleCode[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new AppError('VALIDATION_ERROR', 'En az bir hedef rol seçilmelidir.');
  }
  const allowed = new Set<string>(ANNOUNCEMENT_TARGET_ROLES);
  const unique = new Set<EventRoleCode>();
  for (const item of value) {
    if (typeof item !== 'string' || !allowed.has(item)) {
      throw new AppError('VALIDATION_ERROR', 'Geçersiz hedef rol seçildi.');
    }
    unique.add(item as EventRoleCode);
  }
  return [...unique];
}

function requireId(value: unknown, label: string): string {
  if (!isDatabaseId(value)) {
    throw new AppError('VALIDATION_ERROR', `${label} kimliği geçersiz.`);
  }
  return value;
}

async function authorizeOrganizer(principal: AuthenticatedPrincipal, eventSlug: string) {
  return authorizeEventAction(principal, eventSlug, 'event:manage_settings');
}

async function authorizeActiveMemberOrNotFound(
  principal: AuthenticatedPrincipal,
  eventSlug: string,
): Promise<{ event: { id: string; slug: string; name: string; status: string } }> {
  const pool = getDatabasePool();
  const res = await pool.query<{ id: string; slug: string; name: string; status: string }>(
    `SELECT e.id::text AS id, e.slug, e.name, e.status
     FROM events e
     WHERE e.slug = $1
     LIMIT 1`,
    [eventSlug.trim()],
  );
  const event = res.rows[0];
  if (!event) {
    throw new AppError('NOT_FOUND', 'Etkinlik bulunamadı.');
  }
  const membership = await pool.query(
    `SELECT 1 FROM event_memberships
     WHERE event_id = $1::bigint AND user_id = $2 AND status = 'active'
     LIMIT 1`,
    [event.id, principal.userId],
  );
  if (!membership.rowCount) {
    throw new AppError('NOT_FOUND', 'Duyuru sayfası bulunamadı.');
  }
  if (event.status === 'draft') {
    const org = await pool.query(
      `SELECT 1 FROM event_memberships
       WHERE event_id = $1::bigint AND user_id = $2 AND status = 'active' AND role_code = 'organizer'
       LIMIT 1`,
      [event.id, principal.userId],
    );
    if (!org.rowCount) {
      throw new AppError('NOT_FOUND', 'Duyuru sayfası bulunamadı.');
    }
  }
  return { event };
}

async function withEventTx<T>(
  eventId: string,
  work: (client: PoolClient) => Promise<T>,
  fallbackMessage: string,
): Promise<T> {
  const client = await getDatabasePool().connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT id FROM events WHERE id = $1::bigint FOR UPDATE', [eventId]);
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    if (error instanceof AppError) throw error;
    throw toAppError(error, 'INTERNAL', fallbackMessage);
  } finally {
    client.release();
  }
}

export async function getMemberAnnouncements(
  principal: AuthenticatedPrincipal,
  eventSlug: string,
): Promise<{
  event: { slug: string; name: string };
  items: MemberAnnouncementItem[];
  unreadCount: number;
}> {
  const { event } = await authorizeActiveMemberOrNotFound(principal, eventSlug);
  const data = await listVisibleAnnouncementsForMember(getDatabasePool(), event.id, principal.userId);
  return {
    event: { slug: event.slug, name: event.name },
    items: data.items,
    unreadCount: data.unreadCount,
  };
}

export async function markAnnouncementRead(
  principal: AuthenticatedPrincipal,
  eventSlug: string,
  announcementId: string,
): Promise<{ announcementId: string; readAt: string }> {
  const { event } = await authorizeActiveMemberOrNotFound(principal, eventSlug);
  const validId = requireId(announcementId, 'Duyuru');

  return withEventTx(
    event.id,
    async (client) => {
      const visible = await client.query<{ id: string }>(
        `SELECT a.id::text AS id
         FROM event_announcements a
         WHERE a.event_id = $1::bigint
           AND a.id = $2::bigint
           AND (
             (a.status = 'published' AND a.published_at <= clock_timestamp())
             OR (a.status = 'scheduled' AND a.scheduled_for <= clock_timestamp())
           )
           AND EXISTS (
             SELECT 1
             FROM event_memberships m
             WHERE m.event_id = a.event_id
               AND m.user_id = $3
               AND m.status = 'active'
               AND m.role_code = ANY(a.target_roles)
           )
         LIMIT 1`,
        [event.id, validId, principal.userId],
      );
      if (!visible.rowCount) {
        throw new AppError('NOT_FOUND', 'Duyuru bulunamadı.');
      }

      const row = await client.query<{ readAt: string }>(
        `INSERT INTO event_announcement_reads (event_id, announcement_id, user_id)
         VALUES ($1::bigint, $2::bigint, $3)
         ON CONFLICT (announcement_id, user_id) DO UPDATE
           SET read_at = event_announcement_reads.read_at
         RETURNING read_at::text AS "readAt"`,
        [event.id, validId, principal.userId],
      );

      return { announcementId: validId, readAt: row.rows[0].readAt };
    },
    'Okundu bilgisi kaydedilemedi.',
  );
}

export async function markAllAnnouncementsRead(
  principal: AuthenticatedPrincipal,
  eventSlug: string,
): Promise<{ markedCount: number }> {
  const { event } = await authorizeActiveMemberOrNotFound(principal, eventSlug);

  return withEventTx(
    event.id,
    async (client) => {
      const result = await client.query(
        `INSERT INTO event_announcement_reads (event_id, announcement_id, user_id)
         SELECT a.event_id, a.id, $2
         FROM event_announcements a
         WHERE a.event_id = $1::bigint
           AND (
             (a.status = 'published' AND a.published_at <= clock_timestamp())
             OR (a.status = 'scheduled' AND a.scheduled_for <= clock_timestamp())
           )
           AND EXISTS (
             SELECT 1
             FROM event_memberships m
             WHERE m.event_id = a.event_id
               AND m.user_id = $2
               AND m.status = 'active'
               AND m.role_code = ANY(a.target_roles)
           )
         ON CONFLICT (announcement_id, user_id) DO NOTHING`,
        [event.id, principal.userId],
      );
      return { markedCount: result.rowCount ?? 0 };
    },
    'Duyurular okundu olarak işaretlenemedi.',
  );
}

export async function getOrganizerAnnouncementsDashboard(
  principal: AuthenticatedPrincipal,
  eventSlug: string,
): Promise<{
  event: { id: string; slug: string; name: string };
  announcements: OrganizerAnnouncementRecord[];
  reminders: ReminderSettingRecord[];
  outboxSummary: { pending: number; sent: number; retryScheduled: number; failed: number; cancelled: number };
  queueWaiting: number;
}> {
  const { event } = await authorizeOrganizer(principal, eventSlug);
  const pool = getDatabasePool();
  const [announcements, reminders, summaryRes, queueWaiting] = await Promise.all([
    listOrganizerAnnouncements(pool, event.id),
    listReminderSettings(pool, event.id),
    pool.query<{
      pending: number;
      sent: number;
      retryScheduled: number;
      failed: number;
      cancelled: number;
    }>(
      `SELECT
         count(*) FILTER (WHERE status = 'pending')::int AS pending,
         count(*) FILTER (WHERE status = 'sent')::int AS sent,
         count(*) FILTER (WHERE status = 'retry_scheduled')::int AS "retryScheduled",
         count(*) FILTER (WHERE status = 'failed')::int AS failed,
         count(*) FILTER (WHERE status = 'cancelled')::int AS cancelled
       FROM email_outbox
       WHERE event_id = $1::bigint
         AND (message_type = 'event_announcement' OR message_type LIKE 'reminder_%')`,
      [event.id],
    ),
    countWaitingMessages(event.id),
  ]);

  return {
    event: { id: event.id, slug: event.slug, name: event.name },
    announcements,
    reminders,
    outboxSummary: summaryRes.rows[0] ?? { pending: 0, sent: 0, retryScheduled: 0, failed: 0, cancelled: 0 },
    queueWaiting,
  };
}

/** Every message of this event that still needs another processing step (all message types). */
async function countWaitingMessages(eventId: string): Promise<number> {
  const result = await getDatabasePool().query<{ n: number }>(
    `SELECT count(*)::int AS n FROM email_outbox
     WHERE event_id = $1::bigint AND status IN ('pending', 'retry_scheduled')`,
    [eventId],
  );
  return result.rows[0]?.n ?? 0;
}

export async function createAnnouncement(
  principal: AuthenticatedPrincipal,
  eventSlug: string,
  input: Record<string, unknown>,
) {
  const { event } = await authorizeOrganizer(principal, eventSlug);
  const title = assertText(input.title, 200, 'Duyuru başlığı');
  const body = assertText(input.body, 8000, 'Duyuru metni');
  const targetRoles = parseTargetRoles(input.targetRoles);
  const mode = input.mode;
  if (mode !== 'draft' && mode !== 'scheduled' && mode !== 'published') {
    throw new AppError('VALIDATION_ERROR', 'Duyuru yayın türü geçersiz.');
  }
  const scheduledFor =
    mode === 'scheduled' ? parseTurkeyDateTime(input.scheduledFor, 'Yayın zamanı', false) : null;

  return withEventTx(
    event.id,
    async (client) => {
      if (mode === 'scheduled' && scheduledFor) {
        const future = await client.query<{ ok: boolean }>(
          `SELECT ($1::timestamptz > clock_timestamp()) AS ok`,
          [scheduledFor],
        );
        if (!future.rows[0]?.ok) {
          throw new AppError(
            'VALIDATION_ERROR',
            'Zamanlanmış duyuru için gelecekte bir Türkiye saati seçmelisiniz.',
          );
        }
      }

      const created = await insertAnnouncement(client, {
        eventId: event.id,
        title,
        body,
        targetRoles,
        status: mode,
        scheduledFor,
        actorUserId: principal.userId,
      });

      await insertAuditLog(
        {
          actorUserId: principal.userId,
          action: `announcement:${mode}`,
          resourceType: 'event_announcement',
          resourceId: created.id,
          eventId: event.id,
          outcome: 'succeeded',
          metadata: { targetRoles, status: mode, scheduledFor },
        },
        client,
      );

      return created;
    },
    'Duyuru oluşturulamadı.',
  );
}

export async function updateUnpublishedAnnouncement(
  principal: AuthenticatedPrincipal,
  eventSlug: string,
  announcementId: string,
  input: Record<string, unknown>,
) {
  const { event } = await authorizeOrganizer(principal, eventSlug);
  const validId = requireId(announcementId, 'Duyuru');
  const expectedRevision = assertPositiveInt(input.revision, 1, 1000000, 'Kayıt sürümü');
  const title = assertText(input.title, 200, 'Duyuru başlığı');
  const body = assertText(input.body, 8000, 'Duyuru metni');
  const targetRoles = parseTargetRoles(input.targetRoles);
  const mode = input.mode;
  if (mode !== 'draft' && mode !== 'scheduled' && mode !== 'published') {
    throw new AppError('VALIDATION_ERROR', 'Duyuru yayın türü geçersiz.');
  }
  const scheduledFor =
    mode === 'scheduled' ? parseTurkeyDateTime(input.scheduledFor, 'Yayın zamanı', false) : null;

  return withEventTx(
    event.id,
    async (client) => {
      const currentRes = await client.query<{
        id: string;
        title: string;
        body: string;
        targetRoles: EventRoleCode[];
        status: string;
        scheduledFor: string | null;
        revision: number;
        alreadyLive: boolean;
      }>(
        `SELECT
           id::text AS id,
           title,
           body,
           target_roles AS "targetRoles",
           status,
           scheduled_for::text AS "scheduledFor",
           revision,
           (
             status IN ('published','withdrawn')
             OR (status = 'scheduled' AND scheduled_for <= clock_timestamp())
           ) AS "alreadyLive"
         FROM event_announcements
         WHERE event_id = $1::bigint AND id = $2::bigint
         FOR UPDATE`,
        [event.id, validId],
      );
      const current = currentRes.rows[0];
      if (!current) throw new AppError('NOT_FOUND', 'Duyuru bulunamadı.');
      if (current.revision !== expectedRevision) {
        throw new AppError(
          'CONFLICT',
          'Bu duyuru başka bir organizatör tarafından değiştirildi. Yazdığınız metin korunuyor; güncel kaydı alıp yeniden kaydedin.',
        );
      }
      if (current.alreadyLive) {
        throw new AppError(
          'CONFLICT',
          'Yayımlanmış duyurunun metni değiştirilemez. Gerekirse gerekçeyle geri çekin.',
        );
      }
      if (current.status === 'cancelled') {
        throw new AppError('CONFLICT', 'İptal edilmiş duyuru düzenlenemez.');
      }

      if (mode === 'scheduled' && scheduledFor) {
        const future = await client.query<{ ok: boolean }>(
          `SELECT ($1::timestamptz > clock_timestamp()) AS ok`,
          [scheduledFor],
        );
        if (!future.rows[0]?.ok) {
          throw new AppError(
            'VALIDATION_ERROR',
            'Zamanlanmış duyuru için gelecekte bir Türkiye saati seçmelisiniz.',
          );
        }
      }

      const updated = await client.query<{ id: string; status: string; revision: number }>(
        `UPDATE event_announcements
         SET title = $3,
             body = $4,
             target_roles = $5::text[],
             status = $6,
             scheduled_for = $7::timestamptz,
             published_at = CASE WHEN $6 = 'published' THEN clock_timestamp() ELSE NULL END,
             revision = revision + 1,
             updated_at = clock_timestamp()
         WHERE event_id = $1::bigint AND id = $2::bigint AND revision = $8
         RETURNING id::text AS id, status, revision`,
        [
          event.id,
          validId,
          title,
          body,
          targetRoles,
          mode,
          mode === 'scheduled' ? scheduledFor : null,
          expectedRevision,
        ],
      );
      if (!updated.rowCount) {
        throw new AppError('CONFLICT', 'Duyuru eş zamanlı güncellendi.');
      }

      await client.query(
        `INSERT INTO event_announcement_history (
           event_id, announcement_id, action, actor_user_id, reason, before_data, after_data
         )
         VALUES ($1::bigint, $2::bigint, $3, $4, '', $5::jsonb, $6::jsonb)`,
        [
          event.id,
          validId,
          mode === 'published' ? 'published' : 'updated',
          principal.userId,
          JSON.stringify({
            title: current.title,
            body: current.body,
            targetRoles: current.targetRoles,
            status: current.status,
            scheduledFor: current.scheduledFor,
          }),
          JSON.stringify({ title, body, targetRoles, status: mode, scheduledFor }),
        ],
      );

      await insertAuditLog(
        {
          actorUserId: principal.userId,
          action: mode === 'published' ? 'announcement:publish' : 'announcement:update',
          resourceType: 'event_announcement',
          resourceId: validId,
          eventId: event.id,
          outcome: 'succeeded',
          metadata: { status: mode, targetRoles },
        },
        client,
      );

      return updated.rows[0];
    },
    'Duyuru güncellenemedi.',
  );
}

export async function cancelUnpublishedAnnouncement(
  principal: AuthenticatedPrincipal,
  eventSlug: string,
  announcementId: string,
  input: Record<string, unknown>,
) {
  const { event } = await authorizeOrganizer(principal, eventSlug);
  const validId = requireId(announcementId, 'Duyuru');
  const expectedRevision = assertPositiveInt(input.revision, 1, 1000000, 'Kayıt sürümü');
  const reason = assertText(input.reason ?? '', 1000, 'İptal gerekçesi', false);

  return withEventTx(
    event.id,
    async (client) => {
      const currentRes = await client.query<{
        status: string;
        revision: number;
        alreadyLive: boolean;
      }>(
        `SELECT
           status,
           revision,
           (
             status IN ('published','withdrawn')
             OR (status = 'scheduled' AND scheduled_for <= clock_timestamp())
           ) AS "alreadyLive"
         FROM event_announcements
         WHERE event_id = $1::bigint AND id = $2::bigint
         FOR UPDATE`,
        [event.id, validId],
      );
      const current = currentRes.rows[0];
      if (!current) throw new AppError('NOT_FOUND', 'Duyuru bulunamadı.');
      if (current.revision !== expectedRevision) {
        throw new AppError('CONFLICT', 'Bu duyuru başka bir organizatör tarafından değiştirildi.');
      }
      if (current.alreadyLive) {
        throw new AppError('CONFLICT', 'Yayımlanmış duyuru iptal edilemez; gerekçeyle geri çekilmelidir.');
      }
      if (current.status === 'cancelled') {
        throw new AppError('CONFLICT', 'Duyuru zaten iptal edildi.');
      }

      const updated = await client.query<{ id: string; status: string; revision: number }>(
        `UPDATE event_announcements
         SET status = 'cancelled',
             cancelled_at = clock_timestamp(),
             cancelled_by = $3,
             revision = revision + 1,
             updated_at = clock_timestamp()
         WHERE event_id = $1::bigint AND id = $2::bigint AND revision = $4
         RETURNING id::text AS id, status, revision`,
        [event.id, validId, principal.userId, expectedRevision],
      );

      await client.query(
        `INSERT INTO event_announcement_history (
           event_id, announcement_id, action, actor_user_id, reason, before_data, after_data
         )
         VALUES ($1::bigint, $2::bigint, 'cancelled', $3, $4, $5::jsonb, $6::jsonb)`,
        [
          event.id,
          validId,
          principal.userId,
          reason,
          JSON.stringify({ status: current.status }),
          JSON.stringify({ status: 'cancelled' }),
        ],
      );

      return updated.rows[0];
    },
    'Duyuru iptal edilemedi.',
  );
}

export async function withdrawPublishedAnnouncement(
  principal: AuthenticatedPrincipal,
  eventSlug: string,
  announcementId: string,
  input: Record<string, unknown>,
) {
  const { event } = await authorizeOrganizer(principal, eventSlug);
  const validId = requireId(announcementId, 'Duyuru');
  const expectedRevision = assertPositiveInt(input.revision, 1, 1000000, 'Kayıt sürümü');
  const reason = assertText(input.reason, 1000, 'Geri çekme gerekçesi', true);

  return withEventTx(
    event.id,
    async (client) => {
      const currentRes = await client.query<{
        status: string;
        scheduledFor: string | null;
        publishedAt: string | null;
        revision: number;
        alreadyLive: boolean;
      }>(
        `SELECT
           status,
           scheduled_for::text AS "scheduledFor",
           published_at::text AS "publishedAt",
           revision,
           (
             status = 'published'
             OR (status = 'scheduled' AND scheduled_for <= clock_timestamp())
           ) AS "alreadyLive"
         FROM event_announcements
         WHERE event_id = $1::bigint AND id = $2::bigint
         FOR UPDATE`,
        [event.id, validId],
      );
      const current = currentRes.rows[0];
      if (!current) throw new AppError('NOT_FOUND', 'Duyuru bulunamadı.');
      if (current.revision !== expectedRevision) {
        throw new AppError('CONFLICT', 'Bu duyuru başka bir organizatör tarafından değiştirildi.');
      }
      if (current.status === 'withdrawn') {
        throw new AppError('CONFLICT', 'Duyuru zaten geri çekildi.');
      }
      if (!current.alreadyLive) {
        throw new AppError('CONFLICT', 'Henüz yayımlanmamış duyuru geri çekilmek yerine iptal edilir.');
      }

      const updated = await client.query<{ id: string; status: string; revision: number }>(
        `UPDATE event_announcements
         SET status = 'withdrawn',
             published_at = COALESCE(published_at, scheduled_for, clock_timestamp()),
             withdrawn_at = clock_timestamp(),
             withdrawn_by = $3,
             withdraw_reason = $4,
             revision = revision + 1,
             updated_at = clock_timestamp()
         WHERE event_id = $1::bigint AND id = $2::bigint AND revision = $5
         RETURNING id::text AS id, status, revision`,
        [event.id, validId, principal.userId, reason, expectedRevision],
      );

      const cancelledMessages = await cancelAnnouncementOutbox(client, event.id, validId);

      await client.query(
        `INSERT INTO event_announcement_history (
           event_id, announcement_id, action, actor_user_id, reason, before_data, after_data
         )
         VALUES ($1::bigint, $2::bigint, 'withdrawn', $3, $4, $5::jsonb, $6::jsonb)`,
        [
          event.id,
          validId,
          principal.userId,
          reason,
          JSON.stringify({ status: current.status }),
          JSON.stringify({ status: 'withdrawn', withdrawReason: reason, cancelledMessages }),
        ],
      );

      await insertAuditLog(
        {
          actorUserId: principal.userId,
          action: 'announcement:withdraw',
          resourceType: 'event_announcement',
          resourceId: validId,
          eventId: event.id,
          outcome: 'succeeded',
          metadata: { reason, cancelledMessages },
        },
        client,
      );

      return { ...updated.rows[0], cancelledMessages };
    },
    'Duyuru geri çekilemedi.',
  );
}

export async function updateReminderSetting(
  principal: AuthenticatedPrincipal,
  eventSlug: string,
  input: Record<string, unknown>,
) {
  const { event } = await authorizeOrganizer(principal, eventSlug);
  const type = input.reminderType;
  if (typeof type !== 'string' || !(ACTIVE_REMINDER_TYPES as readonly string[]).includes(type)) {
    throw new AppError(
      'VALIDATION_ERROR',
      type === 'jury_deadline'
        ? 'Jüri hatırlatması henüz kullanılamıyor.'
        : 'Hatırlatma türü geçersiz.',
    );
  }
  if (typeof input.enabled !== 'boolean') {
    throw new AppError('VALIDATION_ERROR', 'Hatırlatma açık/kapalı bilgisi geçersiz.');
  }
  const leadMinutes = assertPositiveInt(input.leadMinutes, 15, 43200, 'Öncelik süresi (dakika)');
  const subjectTemplate = assertText(input.subjectTemplate, 200, 'Konu şablonu');
  const bodyTemplate = assertText(input.bodyTemplate, 4000, 'Metin şablonu');
  validateTemplatePlaceholders(subjectTemplate, 'Konu şablonu');
  validateTemplatePlaceholders(bodyTemplate, 'Metin şablonu');

  const expectedRevision =
    input.revision === undefined || input.revision === null ? 0 : assertPositiveInt(input.revision, 0, 1000000, 'Kayıt sürümü');

  return withEventTx(
    event.id,
    async (client) => {
      const existing = await client.query<{ revision: number }>(
        `SELECT revision FROM event_reminder_settings
         WHERE event_id = $1::bigint AND reminder_type = $2
         FOR UPDATE`,
        [event.id, type],
      );
      if (existing.rows[0]) {
        if (existing.rows[0].revision !== expectedRevision) {
          throw new AppError(
            'CONFLICT',
            'Bu hatırlatma ayarı başka bir organizatör tarafından değiştirildi. Metniniz korunuyor.',
          );
        }
        const upd = await client.query<{ reminderType: ReminderType; revision: number }>(
          `UPDATE event_reminder_settings
           SET enabled = $3,
               lead_minutes = $4,
               subject_template = $5,
               body_template = $6,
               revision = revision + 1,
               updated_by = $7,
               updated_at = clock_timestamp()
           WHERE event_id = $1::bigint AND reminder_type = $2 AND revision = $8
           RETURNING reminder_type AS "reminderType", revision`,
          [event.id, type, input.enabled, leadMinutes, subjectTemplate, bodyTemplate, principal.userId, expectedRevision],
        );
        return upd.rows[0];
      }

      if (expectedRevision !== 0) {
        throw new AppError('CONFLICT', 'Hatırlatma sürümü uyuşmuyor.');
      }

      const ins = await client.query<{ reminderType: ReminderType; revision: number }>(
        `INSERT INTO event_reminder_settings (
           event_id, reminder_type, enabled, lead_minutes, subject_template, body_template, updated_by
         )
         VALUES ($1::bigint, $2, $3, $4, $5, $6, $7)
         RETURNING reminder_type AS "reminderType", revision`,
        [event.id, type, input.enabled, leadMinutes, subjectTemplate, bodyTemplate, principal.userId],
      );
      return ins.rows[0];
    },
    'Hatırlatma ayarı kaydedilemedi.',
  );
}

/**
 * Enqueues due announcements & reminders into email_outbox safely (concurrency-safe, no duplicates).
 * Called by both the dedicated dispatch endpoint and the existing organizer outbox dispatch action.
 */
export async function enqueueDueAnnouncementsAndReminders(eventId: string) {
  return withEventTx(
    eventId,
    async (client) => enqueueDueOutboxNotificationsForEvent(client, eventId),
    'Duyuru ve hatırlatma iletileri sıraya alınamadı.',
  );
}

export async function dispatchEventNotificationsAsOrganizer(
  principal: AuthenticatedPrincipal,
  eventSlug: string,
): Promise<{
  announcementsQueued: number;
  remindersQueued: number;
  outbox: OutboxDispatchResult;
  remaining: number;
}> {
  const { event } = await authorizeOrganizer(principal, eventSlug);
  const queued = await withEventTx(
    event.id,
    async (client) => {
      await consumeEventRateLimit(client, event.id, principal.userId, 'announcement_dispatch');
      return enqueueDueOutboxNotificationsForEvent(client, event.id);
    },
    'Duyuru ve hatırlatma iletileri sıraya alınamadı.',
  );

  const outbox = await dispatchLocalSyntheticOutboxBatch({ eventId: event.id });
  await insertAuditLog({
    actorUserId: principal.userId,
    action: 'announcement:dispatch_outbox',
    resourceType: 'email_outbox',
    resourceId: event.id,
    eventId: event.id,
    outcome: 'succeeded',
    metadata: { ...queued, ...outbox },
  });
  return { ...queued, outbox, remaining: await countWaitingMessages(event.id) };
}
