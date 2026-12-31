import { NextResponse } from 'next/server';
import { AppError, type AppErrorCode } from '@/lib/errors/app-error';

const STATUS_BY_CODE: Record<AppErrorCode, number> = {
  UNAUTHENTICATED: 401,
  ACCOUNT_INACTIVE: 403,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  VALIDATION_ERROR: 400,
  INVALID_TOKEN: 400,
  CONFLICT: 409,
  PAYLOAD_TOO_LARGE: 413,
  RATE_LIMITED: 429,
  DEMO_READ_ONLY: 403,
  DEMO_READ_ONLY_CONFIG: 503,
  DEMO_READ_ONLY_DATABASE: 503,
  EVENTS_UNAVAILABLE: 503,
  AUTH_UNAVAILABLE: 503,
  INTERNAL: 500,
};

export function toJsonErrorResponse(error: unknown): NextResponse {
  if (error instanceof AppError) {
    return NextResponse.json(
      {
        error: {
          code: error.code,
          message: error.message,
        },
      },
      {
        status: STATUS_BY_CODE[error.code] ?? 500,
        headers: {
          'Cache-Control': 'no-store',
        },
      },
    );
  }

  return NextResponse.json(
    {
      error: {
        code: 'INTERNAL',
        message: 'İşlem tamamlanamadı.',
      },
    },
    {
      status: 500,
      headers: {
        'Cache-Control': 'no-store',
      },
    },
  );
}
