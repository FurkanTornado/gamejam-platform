import { NextResponse } from 'next/server';
import { requireAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { listOwnTeacherDemoInboxMessages } from '@/lib/applications/outbox-service';
import { toJsonErrorResponse } from '@/lib/errors/http-error';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const principal = await requireAuthenticatedPrincipal(request.headers);
    const messages = await listOwnTeacherDemoInboxMessages(principal);
    return NextResponse.json({ messages }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return toJsonErrorResponse(error);
  }
}
