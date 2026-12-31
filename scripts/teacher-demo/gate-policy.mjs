import { createHash } from 'node:crypto';
import { verifyCookiePayload } from './password.mjs';
import { doorSessionExpired } from './schedule.mjs';

export function resolveGateSessionCookie(cookieValue, passwordHash, sessions, now = Date.now()) {
  const payload = verifyCookiePayload(cookieValue, passwordHash);
  if (!payload) return null;
  const sessionKey = createHash('sha256').update(payload.nonce).digest('hex');
  const known = sessions.get(sessionKey);
  if (!known || known.issuedAt !== payload.issuedAt || doorSessionExpired(payload.issuedAt, now)) return null;
  return { sessionKey, ...known };
}

export function isLocalOrigin(origin) {
  return ['localhost', '127.0.0.1'].includes(new URL(origin).hostname);
}

/**
 * Returns the browser-visible origin of a request, or null when the Host header
 * is neither the configured public address nor (for a local setup) this computer.
 */
export function resolveRequestOrigin(hostHeader, publicOrigin, port) {
  const host = String(hostHeader ?? '').trim().toLowerCase();
  const expected = new URL(publicOrigin);
  if (host === expected.host) return expected.origin;
  if (!isLocalOrigin(publicOrigin)) return null;
  const local = /^(localhost|127\.0\.0\.1)(?::(\d{1,5}))?$/.exec(host);
  if (!local || Number(local[2] ?? 80) !== port) return null;
  return `http://${local[1]}:${port}`;
}

/**
 * Games run in a sandboxed frame without cookies (ADR-004), so their files cannot
 * carry the door cookie. They pass while a teacher is signed in; the application
 * still allows only published versions or short-lived signed preview addresses.
 */
export function isSandboxedGameRequest(method, pathName) {
  return ['GET', 'HEAD', 'OPTIONS'].includes(method)
    && /^\/api\/game-content\/[A-Za-z0-9._~-]+\/[^\\]+$/.test(pathName)
    && !/\/\/|\.\.|%(?:2e|2f|5c|25|00)/i.test(pathName);
}
