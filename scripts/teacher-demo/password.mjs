import { createHash, createHmac, randomBytes, scrypt as nodeScrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(nodeScrypt);
const N = 1 << 15;
const R = 8;
const P = 1;
const KEY_BYTES = 64;

export async function makePasswordHash(password) {
  const salt = randomBytes(24);
  const key = await scrypt(password, salt, KEY_BYTES, { N, r: R, p: P, maxmem: 128 * 1024 * 1024 });
  return `scrypt$${N}$${R}$${P}$${salt.toString('base64url')}$${Buffer.from(key).toString('base64url')}`;
}

function parseHash(encoded) {
  const parts = String(encoded ?? '').split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return null;
  const [, nText, rText, pText, saltText, keyText] = parts;
  const n = Number(nText), r = Number(rText), p = Number(pText);
  if (n !== N || r !== R || p !== P) return null;
  const salt = Buffer.from(saltText, 'base64url');
  const key = Buffer.from(keyText, 'base64url');
  if (salt.length < 16 || key.length !== KEY_BYTES) return null;
  return { n, r, p, salt, key };
}

export function isPasswordHashValid(encoded) {
  return Boolean(parseHash(encoded));
}

export async function verifyPassword(password, encoded) {
  const parsed = parseHash(encoded);
  if (!parsed) throw new Error('DEMO_TEACHER_PASSWORD_HASH scrypt özeti geçersiz.');
  const actual = Buffer.from(await scrypt(password, parsed.salt, parsed.key.length, {
    N: parsed.n, r: parsed.r, p: parsed.p, maxmem: 128 * 1024 * 1024,
  }));
  return timingSafeEqual(actual, parsed.key);
}

export function cookieKey(encodedHash) {
  return createHash('sha256').update(encodedHash, 'utf8').digest();
}

export function signCookiePayload(payload, encodedHash) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = createHmac('sha256', cookieKey(encodedHash)).update(body).digest('base64url');
  return `${body}.${signature}`;
}

export function verifyCookiePayload(value, encodedHash) {
  if (typeof value !== 'string' || value.length > 1024) return null;
  const dot = value.indexOf('.');
  if (dot < 1) return null;
  const body = value.slice(0, dot);
  const supplied = Buffer.from(value.slice(dot + 1), 'base64url');
  const expected = createHmac('sha256', cookieKey(encodedHash)).update(body).digest();
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (!payload || typeof payload.nonce !== 'string' || typeof payload.issuedAt !== 'number') return null;
    return payload;
  } catch {
    return null;
  }
}

export function makeCookiePayload(now = Date.now()) {
  return { nonce: randomBytes(32).toString('base64url'), issuedAt: now };
}
