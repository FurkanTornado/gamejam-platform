import { NextResponse } from 'next/server';
import { listEventApplicationsForOrganizer } from '@/lib/applications/application-service';
import { requireAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { toJsonErrorResponse } from '@/lib/errors/http-error';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

type RouteParams = { params: Promise<{ slug: string }> };

export async function GET(request: Request, { params }: RouteParams) {
  try {
    const principal = await requireAuthenticatedPrincipal(request.headers);
    const { slug } = await params;
    const applications = await listEventApplicationsForOrganizer(principal, slug);
    return NextResponse.json({ applications }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return toJsonErrorResponse(error);
  }
}
