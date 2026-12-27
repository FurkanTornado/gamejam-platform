import { NextResponse } from 'next/server';
import { getBetterAuthNextHandler } from '@/lib/auth/better-auth';
import {
  findDemoAccountByKey,
  getDemoAccountPassword,
  isDemoSignInEnabled,
} from '@/lib/auth/demo-accounts';
import { rejectUntrustedOrigin } from '@/lib/auth/session-service';
import { getDatabasePool } from '@/lib/db/pool';
import { AppError } from '@/lib/errors/app-error';
import { toJsonErrorResponse } from '@/lib/errors/http-error';

export const dynamic = 'force-dynamic';

const MAX_BODY_BYTES = 512;
const FORWARDED_HEADER_NAMES = [
  'x-forwarded-for',
  'x-real-ip',
  'x-forwarded-proto',
  'host',
  'user-agent',
  'origin',
  'accept-language',
] as const;

function resolveAuthOrigin(): string {
  const raw = process.env.BETTER_AUTH_URL?.trim() || 'http://localhost:3000';
  try {
    return new URL(raw).origin;
  } catch {
    throw new AppError('AUTH_UNAVAILABLE', 'BETTER_AUTH_URL geçerli bir URL olmalıdır.');
  }
}

function buildInternalHeaders(source: Headers): Headers {
  const headers = new Headers({ 'content-type': 'application/json' });
  for (const name of FORWARDED_HEADER_NAMES) {
    const value = source.get(name);
    if (value) headers.set(name, value);
  }
  return headers;
}

async function parseDemoKey(request: Request): Promise<string> {
  const contentLength = request.headers.get('content-length');
  if (contentLength && Number(contentLength) > MAX_BODY_BYTES) {
    throw new AppError('VALIDATION_ERROR', 'Geçersiz demo giriş isteği.');
  }

  let raw: string;
  try {
    raw = await request.text();
  } catch {
    throw new AppError('VALIDATION_ERROR', 'İstek gövdesi okunamadı.');
  }

  if (!raw || Buffer.byteLength(raw, 'utf8') > MAX_BODY_BYTES) {
    throw new AppError('VALIDATION_ERROR', 'Geçersiz demo giriş isteği.');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new AppError('VALIDATION_ERROR', 'İstek gövdesi geçerli bir JSON olmalıdır.');
  }

  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new AppError('VALIDATION_ERROR', 'İstek gövdesi geçerli bir JSON nesnesi olmalıdır.');
  }

  const keys = Object.keys(parsed);
  if (keys.length !== 1 || keys[0] !== 'key') {
    throw new AppError('VALIDATION_ERROR', 'Yalnız demo hesabının kısa adı gönderilebilir.');
  }

  const value = (parsed as Record<string, unknown>).key;
  if (typeof value !== 'string' || !value.trim() || value !== value.trim()) {
    throw new AppError('VALIDATION_ERROR', 'Bilinmeyen demo hesabı.');
  }

  return value;
}

function jsonResponse(body: Record<string, unknown>, status: number, sourceHeaders?: Headers): NextResponse {
  const response = NextResponse.json(body, {
    status,
    headers: { 'Cache-Control': 'no-store' },
  });
  if (sourceHeaders) {
    const retryAfter = sourceHeaders.get('retry-after');
    if (retryAfter) response.headers.set('retry-after', retryAfter);
    for (const [name, value] of sourceHeaders.entries()) {
      if (name.toLowerCase().startsWith('x-ratelimit-')) {
        response.headers.set(name, value);
      }
    }
  }
  return response;
}

export async function POST(request: Request) {
  try {
    rejectUntrustedOrigin(request.headers);

    if (!isDemoSignInEnabled()) {
      throw new AppError('NOT_FOUND', 'Demo girişi bu kurulumda kapalıdır.');
    }

    const key = await parseDemoKey(request);
    const account = findDemoAccountByKey(key);
    if (!account) {
      throw new AppError('VALIDATION_ERROR', 'Bilinmeyen demo hesabı.');
    }

    const password = getDemoAccountPassword();
    if (!password) {
      throw new AppError('NOT_FOUND', 'Demo girişi bu kurulumda kapalıdır.');
    }

    const origin = resolveAuthOrigin();
    const internalRequest = new Request(new URL('/api/auth/sign-in/email', origin), {
      method: 'POST',
      headers: buildInternalHeaders(request.headers),
      body: JSON.stringify({
        email: account.email,
        password,
        callbackURL: account.redirectTo,
      }),
    });

    const authResponse = await getBetterAuthNextHandler().POST(internalRequest);

    if (authResponse.ok) {
      const response = jsonResponse(
        { ok: true, key: account.key, redirectTo: account.redirectTo },
        200,
        authResponse.headers,
      );
      const setCookies = authResponse.headers.getSetCookie?.() ?? [];
      for (const cookie of setCookies) {
        response.headers.append('set-cookie', cookie);
      }
      return response;
    }

    if (authResponse.status === 429) {
      return jsonResponse(
        {
          error: {
            code: 'RATE_LIMITED',
            message: 'Çok fazla giriş denemesi yapıldı. Lütfen biraz bekleyip tekrar deneyin.',
          },
        },
        429,
        authResponse.headers,
      );
    }

    if (authResponse.status === 403) {
      return jsonResponse(
        {
          error: {
            code: 'ACCOUNT_INACTIVE',
            message: 'Bu demo hesabı şu anda etkin olmadığı için giriş yapılamadı.',
          },
        },
        403,
        authResponse.headers,
      );
    }

    if (authResponse.status === 401) {
      const exists = await getDatabasePool().query(
        'SELECT 1 FROM "user" WHERE lower("email") = lower($1) LIMIT 1',
        [account.email],
      );
      if ((exists.rowCount ?? 0) === 0) {
        return jsonResponse(
          {
            error: {
              code: 'NOT_FOUND',
              message: 'Bu demo hesabı veritabanında bulunamadı. Önce demo verisini kurun.',
            },
          },
          404,
          authResponse.headers,
        );
      }
      return jsonResponse(
        {
          error: {
            code: 'UNAUTHENTICATED',
            message: 'Demo hesabı ile giriş yapılamadı. Parola ayarını kontrol edin.',
          },
        },
        401,
        authResponse.headers,
      );
    }

    if (authResponse.status === 400) {
      return jsonResponse(
        {
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Demo giriş isteği kabul edilmedi.',
          },
        },
        400,
        authResponse.headers,
      );
    }

    return jsonResponse(
      {
        error: {
          code: 'AUTH_UNAVAILABLE',
          message: 'Demo girişi şu anda kullanılamıyor.',
        },
      },
      503,
      authResponse.headers,
    );
  } catch (error) {
    if (error instanceof AppError) {
      return toJsonErrorResponse(error);
    }
    return jsonResponse(
      {
        error: {
          code: 'AUTH_UNAVAILABLE',
          message: 'Demo girişi şu anda tamamlanamadı.',
        },
      },
      503,
    );
  }
}
