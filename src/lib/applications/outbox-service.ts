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
import { enqueueDueScheduledResultsEmails } from '@/lib/jury/jury-repository';
import type { SyntheticLocalMailboxMessage } from '@/lib/applications/types';

export type OutboxDispatchResult = {
  processed: number;
  sent: number;
  retryScheduled: number;
  failed: number;
};

export function assertSyntheticMailboxAllowedInCurrentRuntime(): void {
  if (process.env.NODE_ENV === 'production' || process.env.APP_ENV === 'production') {
    throw new AppError(
      'FORBIDDEN',
      'Sentetik yerel test posta kutusu üretim ortamında kullanılamaz; canlı e-posta sağlayıcısı ayrı onay gerektirir.',
    );
  }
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
    await enqueueDueScheduledResultsEmails(client, options.eventId);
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
