export const DEMO_READ_ONLY_MESSAGE = 'Bu bir demo sitesidir, değişiklikler kaydedilmez.';

export function parseDemoReadOnlyValue(rawValue) {
  const value = typeof rawValue === 'string' ? rawValue.trim() : '';
  if (!value || value === 'false') return false;
  if (value === 'true') return true;
  throw new Error('DEMO_READ_ONLY yalnızca true veya false olabilir.');
}

function authPathCandidates(rawPath) {
  const candidates = new Set([rawPath]);
  const slashNormalized = rawPath.replaceAll('\\', '/').replace(/\/{2,}/g, '/');
  candidates.add(slashNormalized);
  for (const candidate of [...candidates]) {
    try {
      candidates.add(new URL(candidate, 'http://localhost').pathname);
    } catch {
      // The raw request will still be handled by the strict path check below.
    }
    try {
      const decoded = decodeURIComponent(candidate);
      candidates.add(decoded);
      candidates.add(new URL(decoded, 'http://localhost').pathname);
    } catch {
      // Invalid escapes cannot be the exact allowed path.
    }
  }
  return candidates;
}

export function isReadOnlyRequestAllowed(method, rawPath) {
  if (method === 'OPTIONS') return true;
  if (method === 'GET' || method === 'HEAD') {
    const authPath = [...authPathCandidates(rawPath)].some((candidate) =>
      candidate === '/api/auth' || candidate.startsWith('/api/auth/'),
    );
    return !authPath || rawPath === '/api/auth/get-session';
  }
  return method === 'POST' && (
    rawPath === '/api/auth/demo-sign-in' || rawPath === '/api/auth/sign-out'
  );
}
