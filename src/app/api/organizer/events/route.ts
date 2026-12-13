import { NextResponse } from 'next/server';
import { requireAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { toJsonErrorResponse } from '@/lib/errors/http-error';
import { createOrganizerEvent } from '@/lib/events/event-management';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: Request) {
  try {
    const principal = await requireAuthenticatedPrincipal(request.headers);
    const event = await createOrganizerEvent(principal, await request.json());
    return NextResponse.json({ event }, { status: 201, headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return toJsonErrorResponse(error);
  }
}
