import { getDatabasePool } from '@/lib/db/pool';
import { insertAuditLog } from '@/lib/auth/auth-repository';
import { authorizeEventAction } from '@/lib/auth/authorization-service';
import type { AuthenticatedPrincipal } from '@/lib/auth/roles';
import { AppError, toAppError } from '@/lib/errors/app-error';
import {
  claimDueOutboxRowsForProcessing,
  listSyntheticMailboxMessagesForApplication,
  listSyntheticMailboxMessagesForEvent,
  markOutboxDeliveredToSyntheticMailbox,
  markOutboxDeliveryRetryOrFailed,
} from '@/lib/applications/outbox-repository';
import {
  cancelIneligibleOutboxRows,
  enqueueDueOutboxNotificationsForEvent,
} from '@/lib/announcements/announcement-repository';
import { enqueueDueScheduledResultsEmails } from '@/lib/jury/jury-repository';
import type { SyntheticLocalMailboxMessage } from '@/lib/applications/types';
import { isDemoTeacherMode } from '@/lib/demo/teacher-mode.mjs';

export type OutboxDispatchResult = {
  processed: number;
  sent: number;
  retryScheduled: number;
  failed: number;
};

export function assertSyntheticMailboxAllowedInCurrentRuntime(): void {
  if ((process.env.NODE_ENV === 'production' || process.env.APP_ENV === 'production') && !isDemoTeacherMode()) {
    throw new AppError(
      'FORBIDDEN',
      'Sentetik yerel test posta kutusu üretim ortamında kullanılamaz; canlı e-posta sağlayıcısı ayrı onay gerektirir.',
    );
  }
}

export type TeacherDemoInboxMessage = {
  id: string;
  messageType: string;
  subject: string;
  bodyText: string;
  status: string;
  createdAt: string;
};

export async function listOwnTeacherDemoInboxMessages(principal: AuthenticatedPrincipal): Promise<TeacherDemoInboxMessage[]> {
  if (!isDemoTeacherMode()) throw new AppError('NOT_FOUND', 'Demo e-posta kutusu bu kurulumda kapalıdır.');
  const pool = getDatabasePool();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const events = await client.query<{ id: string }>(
      `SELECT DISTINCT event_id::text AS id
       FROM (
         SELECT event_id FROM event_memberships WHERE user_id = $1 AND status = 'active'
         UNION SELECT event_id FROM event_applications WHERE applicant_user_id = $1
         UNION SELECT event_id FROM event_team_memberships WHERE user_id = $1 AND active
       ) AS accessible_events
       ORDER BY id`,
      [principal.userId],
    );
    for (const event of events.rows) {
      await client.query('SELECT id FROM events WHERE id = $1::bigint FOR UPDATE', [event.id]);
      await enqueueDueOutboxNotificationsForEvent(client, event.id);
      await enqueueDueScheduledResultsEmails(client, event.id);
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw toAppError(error, 'INTERNAL', 'Demo e-posta kutusu hazırlanamadı.');
  } finally {
    client.release();
  }
  const result = await pool.query<TeacherDemoInboxMessage>(
    `SELECT id::text AS id, message_type AS "messageType", subject, body_text AS "bodyText",
            status, created_at::text AS "createdAt"
     FROM email_outbox
     WHERE recipient_user_id = $1
        OR (recipient_user_id IS NULL AND lower(recipient_email) = lower($2))
        OR application_id IN (SELECT id FROM event_applications WHERE applicant_user_id = $1)
     ORDER BY id DESC
     LIMIT 100`,
    [principal.userId, principal.email],
  );
  return result.rows;
}

/**
 * Processes due transactional outbox messages and delivers them ONLY to the
 * local synthetic PostgreSQL test inbox. Never connects to SMTP or external services.
 */
export async function dispatchLocalSyntheticOutboxBatch(options: {
  eventId?: string;
  limit?: number;
  deliver?: typeof markOutboxDeliveredToSyntheticMailbox;
} = {}): Promise<OutboxDispatchResult> {
  assertSyntheticMailboxAllowedInCurrentRuntime();

  const limit = Math.min(Math.max(1, options.limit ?? 20), 100);
  const pool = getDatabasePool();
  const client = await pool.connect();

  let sent = 0;
  let retryScheduled = 0;
  let failed = 0;

  try {
    await client.query('BEGIN');
    if (options.eventId) {
      // Lock events row first so concurrent enqueue + outbox dispatch follow one lock order.
      await client.query('SELECT id FROM events WHERE id = $1::bigint FOR UPDATE', [options.eventId]);
    }
    await enqueueDueScheduledResultsEmails(client, options.eventId);
    await cancelIneligibleOutboxRows(client, options.eventId ?? null);
    const claimed = await claimDueOutboxRowsForProcessing(client, limit, options.eventId);

    for (const row of claimed) {
      await client.query('SAVEPOINT outbox_delivery');
      try {
        await (options.deliver ?? markOutboxDeliveredToSyntheticMailbox)(client, row);
        await client.query('RELEASE SAVEPOINT outbox_delivery');
        sent += 1;
      } catch {
        await client.query('ROLLBACK TO SAVEPOINT outbox_delivery');
        await client.query('RELEASE SAVEPOINT outbox_delivery');
        const outcome = await markOutboxDeliveryRetryOrFailed(
          client, row, 'Yerel teslim başarısız oldu.', 30,
        );
        if (outcome === 'retry_scheduled') retryScheduled += 1;
        else failed += 1;
      }
    }

    await client.query('COMMIT');
    return {
      processed: claimed.length,
      sent,
      retryScheduled,
      failed,
    };
  } catch (error) {
    await client.query('ROLLBACK');
    if (error instanceof AppError) {
      throw error;
    }
    throw toAppError(error, 'INTERNAL', 'Yerel sentetik outbox işlenemedi.');
  } finally {
    client.release();
  }
}

export async function dispatchEventOutboxAsOrganizer(
  principal: AuthenticatedPrincipal,
  eventSlug: string,
): Promise<OutboxDispatchResult> {
  const { event } = await authorizeEventAction(principal, eventSlug, 'event:manage_settings');
  const pool = getDatabasePool();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT id FROM events WHERE id = $1::bigint FOR UPDATE', [event.id]);
    await enqueueDueOutboxNotificationsForEvent(client, event.id);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    if (error instanceof AppError) throw error;
    throw toAppError(error, 'INTERNAL', 'Duyuru ve hatırlatma iletileri sıraya alınamadı.');
  } finally {
    client.release();
  }
  const result = await dispatchLocalSyntheticOutboxBatch({ eventId: event.id });
  await insertAuditLog({
    actorUserId: principal.userId,
    action: 'outbox:dispatch_local_synthetic',
    resourceType: 'email_outbox',
    resourceId: event.id,
    eventId: event.id,
    outcome: 'succeeded',
    metadata: result,
  });
  return result;
}

export async function listEventSyntheticMailboxMessagesForOrganizer(
  principal: AuthenticatedPrincipal,
  eventSlug: string,
): Promise<SyntheticLocalMailboxMessage[]> {
  assertSyntheticMailboxAllowedInCurrentRuntime();
  const { event } = await authorizeEventAction(principal, eventSlug, 'event:manage_settings');
  return listSyntheticMailboxMessagesForEvent(event.id);
}

export async function listOwnSyntheticMailboxMessages(
  applicationId: string,
): Promise<SyntheticLocalMailboxMessage[]> {
  assertSyntheticMailboxAllowedInCurrentRuntime();
  return listSyntheticMailboxMessagesForApplication(applicationId);
}
