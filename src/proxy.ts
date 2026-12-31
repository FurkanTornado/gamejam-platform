import { NextResponse, type NextRequest } from 'next/server';
import {
  assertDemoReadOnlyConfiguration,
  DEMO_READ_ONLY_MESSAGE,
  isDemoReadOnly,
} from '@/lib/demo/read-only.mjs';
import { AppError } from '@/lib/errors/app-error';
import { isReadOnlyRequestAllowed } from '@/lib/demo/read-only-policy.mjs';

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
