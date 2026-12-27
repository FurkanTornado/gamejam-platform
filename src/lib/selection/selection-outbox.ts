import type { PoolClient } from 'pg';
import { getDatabasePool } from '@/lib/db/pool';
export async function listSelectionOutbox(eventId: string) {
  const result = await getDatabasePool().query(`SELECT id::text,application_id::text AS "applicationId",
    message_type AS type,status,attempt_count AS attempts,next_attempt_at::text AS "nextAttemptAt"
    FROM email_outbox WHERE event_id=$1 AND message_type IN
    ('selection_accepted','selection_rejected','selection_waitlisted','waitlist_invited') ORDER BY id DESC LIMIT 201`,[eventId]);
  return { rows: result.rows.slice(0, 200), truncated: result.rows.length > 200 };
}
export async function resetSelectionOutbox(client: PoolClient, eventId: string, id: string) {
  const result = await client.query(`UPDATE email_outbox SET status='pending',attempt_count=0,last_error='',
    next_attempt_at=clock_timestamp(),updated_at=clock_timestamp()
    WHERE event_id=$1 AND id=$2 AND status IN ('retry_scheduled','failed') AND message_type IN
    ('selection_accepted','selection_rejected','selection_waitlisted','waitlist_invited') RETURNING id`,[eventId,id]);
  return !!result.rowCount;
}
