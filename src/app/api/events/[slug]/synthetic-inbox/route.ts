import { NextResponse } from 'next/server';
import { getOwnApplicationForEvent } from '@/lib/applications/application-service';
import {
  listEventSyntheticMailboxMessagesForOrganizer,
  listOwnSyntheticMailboxMessages,
} from '@/lib/applications/outbox-service';
import { requireAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { toJsonErrorResponse } from '@/lib/errors/http-error';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

type RouteParams = { params: Promise<{ slug: string }> };

export async function GET(request: Request, { params }: RouteParams) {
  try {
    const principal = await requireAuthenticatedPrincipal(request.headers);
    const { slug } = await params;
    const url = new URL(request.url);
    const scope = url.searchParams.get('scope');

    if (scope === 'organizer') {
      const messages = await listEventSyntheticMailboxMessagesForOrganizer(principal, slug);
      return NextResponse.json({ messages }, { headers: { 'Cache-Control': 'no-store' } });
    }

    const detail = await getOwnApplicationForEvent(principal, slug);
    if (!detail) {
      return NextResponse.json({ messages: [] }, { headers: { 'Cache-Control': 'no-store' } });
    }
    const messages = await listOwnSyntheticMailboxMessages(detail.application.universityEmail);
    return NextResponse.json({ messages }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return toJsonErrorResponse(error);
  }
}
