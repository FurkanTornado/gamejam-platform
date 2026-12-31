export const IDLE_LIMIT_MS = 30 * 60 * 1000;
export const SESSION_LIMIT_MS = 2 * 60 * 60 * 1000;

export function idleResetDue(lastActivityAt, now = Date.now()) {
  return !Number.isFinite(lastActivityAt) || now - lastActivityAt >= IDLE_LIMIT_MS;
}

export function gameSessionExpired(issuedAt, now = Date.now()) {
  return !Number.isFinite(issuedAt) || now - issuedAt >= SESSION_LIMIT_MS;
}

export function nextIstanbulFour(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now);
  const value = (kind) => parts.find((part) => part.type === kind).value;
  const currentDate = `${value('year')}-${value('month')}-${value('day')}`;
  let candidate = new Date(`${currentDate}T04:00:00+03:00`);
  if (candidate <= now) candidate = new Date(candidate.getTime() + 24 * 60 * 60 * 1000);
  return candidate;
}
