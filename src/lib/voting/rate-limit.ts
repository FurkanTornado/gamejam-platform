import { createHmac } from 'node:crypto';
import { getDatabasePool } from '@/lib/db/pool';
import { AppError } from '@/lib/errors/app-error';

export class RateLimitedError extends AppError {
  constructor(message = 'Çok fazla istek gönderdiniz. Lütfen bir süre sonra tekrar deneyin.') {
    super('CONFLICT', message);
    this.name = 'RateLimitedError';
  }
}

export function hashRateLimitKey(rawKey: string, purpose: string): string {
  const secret = process.env.BETTER_AUTH_SECRET || 'synthetic-local-hmac-key-do-not-use-in-prod';
  return createHmac('sha256', secret)
    .update(`rate-limit:${purpose}:v1:${rawKey}`)
    .digest('hex');
}

export function extractClientIpForHmac(headers: Headers): string {
  const forwarded = headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  const realIp = headers.get('x-real-ip')?.trim();
  const raw = forwarded || realIp || 'local-unknown';
  return raw.slice(0, 128);
}

/**
 * Computes a short-lived keyed digest of the client IP (never stores raw IP).
 */
export function computeShortLivedIpHmac(headers: Headers): string {
  return hashRateLimitKey(extractClientIpForHmac(headers), 'vote-ip-audit');
}

/**
 * Enforces a PostgreSQL-backed fixed-window rate limit using only HMAC digests.
 * Opportunistically purges expired rows so IP hashes are short-lived.
 */
export async function enforceRateLimit(input: {
  scope: 'vote_user' | 'vote_ip' | 'cert_verify_ip';
  rawKey: string;
  limit: number;
  windowSeconds: number;
}): Promise<void> {
  const keyHash = hashRateLimitKey(input.rawKey, input.scope);
  const pool = getDatabasePool();

  // Opportunistic purge of expired rate limit entries and expired IP hashes
  await pool.query(
    'DELETE FROM public_action_rate_limits WHERE expires_at <= clock_timestamp()',
  );

  const result = await pool.query<{ attemptCount: number }>(
    `INSERT INTO public_action_rate_limits(scope, key_hash, window_started_at, expires_at, attempt_count)
     VALUES ($1, $2, clock_timestamp(), clock_timestamp() + ($3::integer * interval '1 second'), 1)
     ON CONFLICT (scope, key_hash) DO UPDATE
       SET attempt_count = CASE
             WHEN public_action_rate_limits.expires_at <= clock_timestamp() THEN 1
             ELSE public_action_rate_limits.attempt_count + 1
           END,
           window_started_at = CASE
             WHEN public_action_rate_limits.expires_at <= clock_timestamp() THEN clock_timestamp()
             ELSE public_action_rate_limits.window_started_at
           END,
           expires_at = CASE
             WHEN public_action_rate_limits.expires_at <= clock_timestamp()
               THEN clock_timestamp() + ($3::integer * interval '1 second')
             ELSE public_action_rate_limits.expires_at
           END
     RETURNING attempt_count AS "attemptCount"`,
    [input.scope, keyHash, input.windowSeconds],
  );

  const count = result.rows[0]?.attemptCount ?? 1;
  if (count > input.limit) {
    throw new RateLimitedError();
  }
}

export async function purgeExpiredVoteIpHashes(): Promise<void> {
  await getDatabasePool().query(
    `UPDATE event_public_votes
     SET ip_hmac = NULL, ip_hmac_expires_at = NULL
     WHERE ip_hmac IS NOT NULL
       AND ip_hmac_expires_at IS NOT NULL
       AND ip_hmac_expires_at <= clock_timestamp()`,
  );
}
