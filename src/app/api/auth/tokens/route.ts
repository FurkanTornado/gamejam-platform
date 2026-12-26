import { NextResponse } from 'next/server';
import { rejectOpaqueWriteOrigin, requireAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { authorizeGlobalAction } from '@/lib/auth/authorization-service';
import {
  consumeOneTimeTokenAndSetPassword,
  issueLocalOneTimeToken,
} from '@/lib/auth/account-service';
import { AppError } from '@/lib/errors/app-error';
import { toJsonErrorResponse } from '@/lib/errors/http-error';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  try {
    rejectOpaqueWriteOrigin(request.headers);
    const body = (await request.json().catch(() => null)) as {
      mode?: unknown;
      targetUserId?: unknown;
      purpose?: unknown;
      ttlMinutes?: unknown;
      token?: unknown;
      newPassword?: unknown;
    } | null;

    if (!body || typeof body.mode !== 'string') {
      throw new AppError('VALIDATION_ERROR', 'Geçerli bir işlem modu (issue veya consume) gereklidir.');
    }

    const purpose = body.purpose;
    if (purpose !== 'account_activation' && purpose !== 'password_reset') {
      throw new AppError('VALIDATION_ERROR', 'Geçersiz token amacı.');
    }

    if (body.mode === 'issue') {
      const principal = await requireAuthenticatedPrincipal(request.headers);
      if (typeof body.targetUserId !== 'string' || !body.targetUserId.trim()) {
        throw new AppError('VALIDATION_ERROR', 'targetUserId gereklidir.');
      }
      await authorizeGlobalAction(
        principal,
        'user:manage_account_status',
        body.targetUserId.trim(),
      );
      const issued = await issueLocalOneTimeToken({
        actorUserId: principal.userId,
        targetUserId: body.targetUserId.trim(),
        purpose,
        ttlMinutes: typeof body.ttlMinutes === 'number' ? body.ttlMinutes : undefined,
      });
      return NextResponse.json(
        { issued },
        { status: 201, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    if (body.mode === 'consume') {
      if (typeof body.token !== 'string' || typeof body.newPassword !== 'string') {
        throw new AppError('VALIDATION_ERROR', 'token ve newPassword alanları gereklidir.');
      }
      const result = await consumeOneTimeTokenAndSetPassword({
        rawToken: body.token,
        purpose,
        newPassword: body.newPassword,
      });
      return NextResponse.json(
        { consumed: result },
        { headers: { 'Cache-Control': 'no-store' } },
      );
    }

    throw new AppError('VALIDATION_ERROR', 'Desteklenmeyen işlem modu.');
  } catch (error) {
    return toJsonErrorResponse(error);
  }
}
