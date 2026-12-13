import { NextResponse } from 'next/server';
import { requireAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { updateOwnProfile } from '@/lib/auth/account-service';
import { AppError } from '@/lib/errors/app-error';
import { toJsonErrorResponse } from '@/lib/errors/http-error';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const principal = await requireAuthenticatedPrincipal(request.headers);
    return NextResponse.json(
      {
        user: {
          id: principal.userId,
          email: principal.email,
          displayName: principal.displayName,
          accountStatus: principal.accountStatus,
          globalRoles: principal.globalRoles,
          eventMemberships: principal.eventMemberships,
        },
      },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (error) {
    return toJsonErrorResponse(error);
  }
}

export async function PATCH(request: Request) {
  try {
    const principal = await requireAuthenticatedPrincipal(request.headers);
    const body = (await request.json().catch(() => null)) as { displayName?: unknown } | null;
    if (!body || typeof body.displayName !== 'string') {
      throw new AppError('VALIDATION_ERROR', 'Geçerli bir displayName alanı gereklidir.');
    }

    const profile = await updateOwnProfile(principal, body.displayName);
    return NextResponse.json(
      { profile },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (error) {
    return toJsonErrorResponse(error);
  }
}
