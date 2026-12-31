import { createHash } from 'node:crypto';
import { verifyCookiePayload } from './password.mjs';
import { gameSessionExpired } from './schedule.mjs';

export function resolveGateSessionCookie(cookieValue, passwordHash, sessions, now = Date.now()) {
  const payload = verifyCookiePayload(cookieValue, passwordHash);
  if (!payload) return null;
  const sessionKey = createHash('sha256').update(payload.nonce).digest('hex');
  const known = sessions.get(sessionKey);
  if (!known || known.issuedAt !== payload.issuedAt || gameSessionExpired(payload.issuedAt, now)) return null;
  return { sessionKey, ...known };
}
