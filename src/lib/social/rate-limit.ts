import type { PoolClient } from 'pg';
import { AppError } from '@/lib/errors/app-error';

export type RateLimitedAction =
  | 'social_post'
  | 'social_comment'
  | 'social_report'
  | 'social_upload'
  | 'announcement_dispatch';

/**
 * Single source of truth for per-user, per-event DB-backed rate limits.
 */
export const EVENT_RATE_LIMITS: Readonly<
  Record<RateLimitedAction, { max: number; windowSeconds: number; label: string }>
> = Object.freeze({
  social_post: { max: 10, windowSeconds: 300, label: 'Paylaşım' },
  social_comment: { max: 30, windowSeconds: 300, label: 'Yorum' },
  social_report: { max: 10, windowSeconds: 600, label: 'İçerik bildirimi' },
  social_upload: { max: 30, windowSeconds: 600, label: 'Dosya yükleme' },
  announcement_dispatch: { max: 10, windowSeconds: 300, label: 'Bildirim işleme' },
});

export async function consumeEventRateLimit(
  client: PoolClient,
  eventId: string,
  userId: string,
  action: RateLimitedAction,
): Promise<void> {
  const rule = EVENT_RATE_LIMITS[action];

  await client.query(
    `SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`,
    [`rate-limit:${eventId}:${userId}:${action}`],
  );

  await client.query(
    `DELETE FROM event_action_rate_limits
     WHERE event_id = $1::bigint
       AND user_id = $2
       AND action_kind = $3
       AND created_at < clock_timestamp() - make_interval(secs => $4::double precision)`,
    [eventId, userId, action, rule.windowSeconds],
  );

  const countResult = await client.query<{ n: number }>(
    `SELECT count(*)::int AS n
     FROM event_action_rate_limits
     WHERE event_id = $1::bigint
       AND user_id = $2
       AND action_kind = $3
       AND created_at >= clock_timestamp() - make_interval(secs => $4::double precision)`,
    [eventId, userId, action, rule.windowSeconds],
  );

  if ((countResult.rows[0]?.n ?? 0) >= rule.max) {
    throw new AppError(
      'RATE_LIMITED',
      `${rule.label} hız sınırına ulaşıldı. Lütfen biraz bekleyip yeniden deneyin.`,
    );
  }

  await client.query(
    `INSERT INTO event_action_rate_limits (event_id, user_id, action_kind)
     VALUES ($1::bigint, $2, $3)`,
    [eventId, userId, action],
  );
}
