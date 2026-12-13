import { NextResponse } from 'next/server';
import { requireAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { listEventAuditLogsForAuthorizedUser } from '@/lib/auth/account-service';
import { toJsonErrorResponse } from '@/lib/errors/http-error';

export const dynamic = 'force-dynamic';

type EventRouteParams = {
  params: Promise<{ slug: string }>;
};

export async function GET(request: Request, { params }: EventRouteParams) {
  try {
    const principal = await requireAuthenticatedPrincipal(request.headers);
    const { slug } = await params;
    const url = new URL(request.url);
    const rawLimit = url.searchParams.get('limit');
    const parsedLimit = rawLimit ? Number.parseInt(rawLimit, 10) : 50;
    const limit = Number.isFinite(parsedLimit) ? parsedLimit : 50;

    const data = await listEventAuditLogsForAuthorizedUser(principal, slug, limit);
    return NextResponse.json(data, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return toJsonErrorResponse(error);
  }
}
