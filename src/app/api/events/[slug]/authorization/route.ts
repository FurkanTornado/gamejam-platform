import { NextResponse } from 'next/server';
import { requireAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { authorizeEventAction } from '@/lib/auth/authorization-service';
import { toJsonErrorResponse } from '@/lib/errors/http-error';

export const dynamic = 'force-dynamic';

type EventRouteParams = {
  params: Promise<{ slug: string }>;
};

export async function GET(request: Request, { params }: EventRouteParams) {
  try {
    const principal = await requireAuthenticatedPrincipal(request.headers);
    const { slug } = await params;
    const { event, decision } = await authorizeEventAction(
      principal,
      slug,
      'event:view_workspace',
    );

    const activeRolesForEvent = principal.eventMemberships
      .filter((membership) => membership.status === 'active' && membership.eventId === event.id)
      .map((membership) => membership.roleCode);

    return NextResponse.json(
      {
        event: {
          id: event.id,
          slug: event.slug,
          name: event.name,
          status: event.status,
        },
        authorization: {
          allowed: decision.allowed,
          reason: decision.reason,
          matchedRoles: decision.matchedRoles,
          eventRoles: activeRolesForEvent,
          globalRoles: principal.globalRoles,
        },
      },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (error) {
    return toJsonErrorResponse(error);
  }
}
