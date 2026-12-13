import { NextResponse } from 'next/server';
import { requireAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { changeOwnPassword } from '@/lib/auth/account-service';
import { AppError } from '@/lib/errors/app-error';
import { toJsonErrorResponse } from '@/lib/errors/http-error';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  try {
    const principal = await requireAuthenticatedPrincipal(request.headers);
    const body = (await request.json().catch(() => null)) as {
      currentPassword?: unknown;
      newPassword?: unknown;
    } | null;

    if (
      !body ||
      typeof body.currentPassword !== 'string' ||
      typeof body.newPassword !== 'string'
    ) {
      throw new AppError('VALIDATION_ERROR', 'currentPassword ve newPassword alanları gereklidir.');
    }

    await changeOwnPassword(
      request.headers,
      principal,
      body.currentPassword,
      body.newPassword,
    );

    return NextResponse.json(
      { changed: true, revokedOtherSessions: true },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (error) {
    return toJsonErrorResponse(error);
  }
}
