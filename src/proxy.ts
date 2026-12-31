import { NextResponse, type NextRequest } from 'next/server';
import { timingSafeEqual } from 'node:crypto';
import {
  assertDemoReadOnlyConfiguration,
  DEMO_READ_ONLY_MESSAGE,
  isDemoReadOnly,
} from '@/lib/demo/read-only.mjs';
import { AppError } from '@/lib/errors/app-error';
import { isReadOnlyRequestAllowed } from '@/lib/demo/read-only-policy.mjs';
import { isDemoTeacherMode } from '@/lib/demo/teacher-mode.mjs';

export const config = {
  // The upload handler enforces the read-only gate before reading its streaming body.
  // Keeping that one route outside Proxy preserves uploads larger than Proxy's body cap.
  matcher: ['/((?!api/events/[^/]+/game/files$).*)'],
};

function rawPathFromRequestUrl(requestUrl: string): string {
  const withoutOrigin = requestUrl.replace(/^[a-zA-Z][a-zA-Z\d+.-]*:\/\/[^/]*/, '');
  const path = withoutOrigin.split(/[?#]/, 1)[0];
  return path || '/';
}

function readOnlyResponse(): NextResponse {
  return NextResponse.json(
    { error: { code: 'DEMO_READ_ONLY', message: DEMO_READ_ONLY_MESSAGE } },
    { status: 403, headers: { 'Cache-Control': 'no-store' } },
  );
}

export function proxy(request: NextRequest) {
  const path = rawPathFromRequestUrl(request.url);
  try {
    if (isDemoTeacherMode()) {
      const expected = process.env.DEMO_TEACHER_GATEWAY_SECRET ?? '';
      const supplied = request.headers.get('x-gamejam-teacher-gateway') ?? '';
      const expectedBytes = Buffer.from(expected);
      const suppliedBytes = Buffer.from(supplied);
      if (!expected || expectedBytes.length !== suppliedBytes.length || !timingSafeEqual(expectedBytes, suppliedBytes)) {
        return NextResponse.json(
          { error: { code: 'TEACHER_GATEWAY_REQUIRED', message: 'İstek hoca kapısı üzerinden gelmelidir.' } },
          { status: 403, headers: { 'Cache-Control': 'no-store' } },
        );
      }
      let normalizedPath = path.replaceAll('\\', '/').replace(/\/{2,}/g, '/');
      try { normalizedPath = decodeURIComponent(normalizedPath); } catch {}
      normalizedPath = normalizedPath.toLowerCase().replace(/\/+$/, '') || '/';
      const allowedTeacherAuth =
        (request.method === 'POST' && ['/api/auth/demo-sign-in', '/api/auth/sign-out'].includes(normalizedPath)) ||
        (request.method === 'GET' && normalizedPath === '/api/auth/get-session');
      if ((normalizedPath === '/api/me/password') ||
          ((normalizedPath === '/api/auth' || normalizedPath.startsWith('/api/auth/')) && !allowedTeacherAuth)) {
        return NextResponse.json(
          { error: { code: 'TEACHER_ROLE_ONLY', message: 'Hoca demosunda yalnız rol seçimiyle giriş yapılır.' } },
          { status: 404, headers: { 'Cache-Control': 'no-store' } },
        );
      }
    }
    const readOnly = isDemoReadOnly();
    if (!readOnly) return NextResponse.next();
    assertDemoReadOnlyConfiguration();

    return isReadOnlyRequestAllowed(request.method, path)
      ? NextResponse.next()
      : readOnlyResponse();
  } catch (error) {
    const appError = error instanceof AppError
      ? error
      : new AppError(
        'DEMO_READ_ONLY_CONFIG',
        error instanceof Error ? error.message : 'Salt okunur demo ayarları doğrulanamadı.',
      );
    return NextResponse.json(
      { error: { code: appError.code, message: appError.message } },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
