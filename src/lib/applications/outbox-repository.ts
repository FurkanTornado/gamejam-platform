import type { Pool, PoolClient } from 'pg';
import { getDatabasePool } from '@/lib/db/pool';
import {
  BAUN_MAILBOX_CHANNELS,
  type BaunMailboxChannel,
  type OutboxMessageSummary,
  type OutboxMessageType,
  type SyntheticLocalMailboxMessage,
} from '@/lib/applications/types';

type Queryable = Pick<Pool, 'query'> | Pick<PoolClient, 'query'>;

function resolveDb(db?: Queryable): Queryable {
  return db ?? getDatabasePool();
}

export type EnqueueOutboxEmailInput = {
  deduplicationKey: string;
  eventId: string | null;
  applicationId: string | null;
  recipientEmail: string;
  mailboxChannel: BaunMailboxChannel;
  messageType: OutboxMessageType;
  subject: string;
  bodyText: string;
  maxAttempts?: number;
  /** Set for announcements and reminders so eligibility can be re-checked before delivery. */
  recipientUserId?: string;
};

export type InternalOutboxRow = OutboxMessageSummary & {
  bodyText: string;
};

export async function enqueueOutboxEmail(
  input: EnqueueOutboxEmailInput,
  db?: Queryable,
): Promise<{ id: string; inserted: boolean }> {
  const result = await resolveDb(db).query<{ id: string }>(
    `INSERT INTO email_outbox (
       deduplication_key,
       event_id,
       application_id,
       recipient_email,
       mailbox_channel,
       message_type,
       subject,
       body_text,
       max_attempts,
       recipient_user_id
     )
     VALUES ($1, $2::bigint, $3::bigint, $4, $5, $6, $7, $8, $9, $10)
     ON CONFLICT (deduplication_key) DO NOTHING
     RETURNING id::text AS id`,
    [
      input.deduplicationKey,
      input.eventId,
      input.applicationId,
      input.recipientEmail.trim().toLowerCase(),
      input.mailboxChannel,
      input.messageType,
      input.subject,
      input.bodyText,
      input.maxAttempts ?? 3,
      input.recipientUserId ?? null,
    ],
  );

  if (result.rows[0]) {
    return { id: result.rows[0].id, inserted: true };
  }

  const existing = await resolveDb(db).query<{ id: string }>(
    `SELECT id::text AS id
     FROM email_outbox
     WHERE deduplication_key = $1
     LIMIT 1`,
    [input.deduplicationKey],
  );

  return { id: existing.rows[0]?.id ?? '', inserted: false };
}

export async function listOutboxMessagesForApplication(
  applicationId: string,
  db?: Queryable,
): Promise<OutboxMessageSummary[]> {
  const result = await resolveDb(db).query<OutboxMessageSummary>(
    `SELECT
       id::text AS id,
       deduplication_key AS "deduplicationKey",
       event_id::text AS "eventId",
       application_id::text AS "applicationId",
       recipient_email AS "recipientEmail",
       mailbox_channel AS "mailboxChannel",
       message_type AS "messageType",
       subject,
       status,
       attempt_count AS "attemptCount",
       max_attempts AS "maxAttempts",
       next_attempt_at::text AS "nextAttemptAt",
       last_error AS "lastError",
       sent_at::text AS "sentAt",
       created_at::text AS "createdAt"
     FROM email_outbox
     WHERE application_id = $1::bigint
     ORDER BY id DESC`,
    [applicationId],
  );

  return result.rows;
}

export async function claimDueOutboxRowsForProcessing(
  client: PoolClient,
  limit: number,
  eventId?: string,
): Promise<InternalOutboxRow[]> {
  const result = await client.query<InternalOutboxRow>(
    `WITH due AS (
       SELECT id
       FROM email_outbox
       WHERE status IN ('pending', 'retry_scheduled')
         AND next_attempt_at <= CURRENT_TIMESTAMP
         AND ($2::bigint IS NULL OR event_id = $2::bigint)
       ORDER BY id ASC
       LIMIT $1
       FOR UPDATE SKIP LOCKED
     )
     UPDATE email_outbox AS target
     SET status = 'processing',
         attempt_count = target.attempt_count + 1,
         updated_at = CURRENT_TIMESTAMP
     FROM due
     WHERE target.id = due.id
     RETURNING
       target.id::text AS id,
       target.deduplication_key AS "deduplicationKey",
       target.event_id::text AS "eventId",
       target.application_id::text AS "applicationId",
       target.recipient_email AS "recipientEmail",
       target.mailbox_channel AS "mailboxChannel",
       target.message_type AS "messageType",
       target.subject,
       target.body_text AS "bodyText",
       target.status,
       target.attempt_count AS "attemptCount",
       target.max_attempts AS "maxAttempts",
       target.next_attempt_at::text AS "nextAttemptAt",
       target.last_error AS "lastError",
       target.sent_at::text AS "sentAt",
       target.created_at::text AS "createdAt"`,
    [limit, eventId ?? null],
  );

  return result.rows;
}

export async function markOutboxDeliveredToSyntheticMailbox(
  client: PoolClient,
  row: InternalOutboxRow,
): Promise<void> {
  const channelInfo = BAUN_MAILBOX_CHANNELS[row.mailboxChannel];
  const portalLabel = channelInfo.portalUrl
    ? `${channelInfo.label} (${channelInfo.portalUrl})`
    : channelInfo.label;

  await client.query(
    `INSERT INTO synthetic_local_mailbox_messages (
       outbox_id,
       recipient_email,
       mailbox_channel,
       mailbox_portal_label,
       subject,
       body_text
     )
     VALUES ($1::bigint, $2, $3, $4, $5, $6)
     ON CONFLICT (outbox_id) DO NOTHING`,
    [row.id, row.recipientEmail, row.mailboxChannel, portalLabel, row.subject, row.bodyText],
  );

  await client.query(
    `UPDATE email_outbox
     SET status = 'sent',
         last_error = '',
         sent_at = CURRENT_TIMESTAMP,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = $1::bigint`,
    [row.id],
  );
}

export async function markOutboxDeliveryRetryOrFailed(
  client: PoolClient,
  row: InternalOutboxRow,
  errorMessage: string,
  retryDelaySeconds: number,
): Promise<'retry_scheduled' | 'failed'> {
  const exhausted = row.attemptCount >= row.maxAttempts;
  const nextStatus = exhausted ? 'failed' : 'retry_scheduled';

  await client.query(
    `UPDATE email_outbox
     SET status = $2,
         last_error = $3,
         next_attempt_at = CASE
           WHEN $2 = 'retry_scheduled' THEN CURRENT_TIMESTAMP + ($4::integer * interval '1 second')
           ELSE next_attempt_at
         END,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = $1::bigint`,
    [row.id, nextStatus, errorMessage.slice(0, 500), Math.max(0, retryDelaySeconds)],
  );

  return nextStatus;
}

export async function listSyntheticMailboxMessagesForApplication(
  applicationId: string,
  limit = 20,
  db?: Queryable,
): Promise<SyntheticLocalMailboxMessage[]> {
  const result = await resolveDb(db).query<SyntheticLocalMailboxMessage>(
    `SELECT
       m.id::text AS id,
       m.outbox_id::text AS "outboxId",
       m.recipient_email AS "recipientEmail",
       m.mailbox_channel AS "mailboxChannel",
       m.mailbox_portal_label AS "mailboxPortalLabel",
       m.subject,
       m.body_text AS "bodyText",
       m.delivered_at::text AS "deliveredAt"
     FROM synthetic_local_mailbox_messages AS m
     JOIN email_outbox AS o ON o.id = m.outbox_id
     WHERE o.application_id = $1::bigint
     ORDER BY m.id DESC
     LIMIT $2`,
    [applicationId, limit],
  );

  return result.rows;
}

export async function listSyntheticMailboxMessagesForEvent(
  eventId: string,
  limit = 50,
  db?: Queryable,
): Promise<SyntheticLocalMailboxMessage[]> {
  const result = await resolveDb(db).query<SyntheticLocalMailboxMessage>(
    `SELECT
       m.id::text AS id,
       m.outbox_id::text AS "outboxId",
       m.recipient_email AS "recipientEmail",
       m.mailbox_channel AS "mailboxChannel",
       m.mailbox_portal_label AS "mailboxPortalLabel",
       m.subject,
       m.body_text AS "bodyText",
       m.delivered_at::text AS "deliveredAt"
     FROM synthetic_local_mailbox_messages AS m
     JOIN email_outbox AS o ON o.id = m.outbox_id
     WHERE o.event_id = $1::bigint
     ORDER BY m.id DESC
     LIMIT $2`,
    [eventId, limit],
  );

  return result.rows;
}
