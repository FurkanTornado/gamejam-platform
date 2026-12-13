import { NextResponse } from 'next/server';
import { requireAuthenticatedPrincipal } from '@/lib/auth/session-service';
import {
  assignEventRole,
  listEventMembersForAuthorizedUser,
  revokeEventRole,
} from '@/lib/auth/account-service';
import { AppError } from '@/lib/errors/app-error';
import { toJsonErrorResponse } from '@/lib/errors/http-error';

export const dynamic = 'force-dynamic';

type EventRouteParams = {
  params: Promise<{ slug: string }>;
};

export async function GET(request: Request, { params }: EventRouteParams) {
  try {
    const principal = await requireAuthenticatedPrincipal(request.headers);
    const { slug } = await params;
    const data = await listEventMembersForAuthorizedUser(principal, slug);
    return NextResponse.json(data, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return toJsonErrorResponse(error);
  }
}

export async function POST(request: Request, { params }: EventRouteParams) {
  try {
    const principal = await requireAuthenticatedPrincipal(request.headers);
    const { slug } = await params;
    const body = (await request.json().catch(() => null)) as {
      userId?: unknown;
      roleCode?: unknown;
    } | null;

    if (!body || typeof body.userId !== 'string' || typeof body.roleCode !== 'string') {
      throw new AppError('VALIDATION_ERROR', 'userId ve roleCode alanları gereklidir.');
    }

    const membership = await assignEventRole(principal, slug, body.userId, body.roleCode);
    return NextResponse.json(
      { membership },
      { status: 201, headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (error) {
    return toJsonErrorResponse(error);
  }
}

export async function DELETE(request: Request, { params }: EventRouteParams) {
  try {
    const principal = await requireAuthenticatedPrincipal(request.headers);
    const { slug } = await params;
    const body = (await request.json().catch(() => null)) as {
      userId?: unknown;
      roleCode?: unknown;
    } | null;

    if (!body || typeof body.userId !== 'string' || typeof body.roleCode !== 'string') {
      throw new AppError('VALIDATION_ERROR', 'userId ve roleCode alanları gereklidir.');
    }

    const result = await revokeEventRole(principal, slug, body.userId, body.roleCode);
    return NextResponse.json(result, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return toJsonErrorResponse(error);
  }
}
