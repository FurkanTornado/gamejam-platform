import { NextResponse } from 'next/server';
import { requireAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { toJsonErrorResponse } from '@/lib/errors/http-error';
import { copyOrganizerEvent } from '@/lib/events/event-management';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

type RouteParams = { params: Promise<{ slug: string }> };

export async function POST(request: Request, { params }: RouteParams) {
  try {
    const principal = await requireAuthenticatedPrincipal(request.headers);
    const { slug } = await params;
    const event = await copyOrganizerEvent(principal, slug, await request.json());
    return NextResponse.json({ event }, { status: 201, headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return toJsonErrorResponse(error);
  }
}
