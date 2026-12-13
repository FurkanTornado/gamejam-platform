import { NextResponse } from 'next/server';
import { requireAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { setAccountStatusByAdmin } from '@/lib/auth/account-service';
import { AppError } from '@/lib/errors/app-error';
import { toJsonErrorResponse } from '@/lib/errors/http-error';

export const dynamic = 'force-dynamic';

type UserRouteParams = {
  params: Promise<{ userId: string }>;
};

export async function PATCH(request: Request, { params }: UserRouteParams) {
  try {
    const principal = await requireAuthenticatedPrincipal(request.headers);
    const { userId } = await params;
    const body = (await request.json().catch(() => null)) as {
      accountStatus?: unknown;
    } | null;

    if (!body || (body.accountStatus !== 'active' && body.accountStatus !== 'inactive')) {
      throw new AppError(
        'VALIDATION_ERROR',
        'accountStatus alanı active veya inactive olmalıdır.',
      );
    }

    const result = await setAccountStatusByAdmin(principal, userId, body.accountStatus);
    return NextResponse.json(result, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return toJsonErrorResponse(error);
  }
}
