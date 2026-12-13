import { NextResponse } from 'next/server';
import { requireAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { authorizeEventResourceRead } from '@/lib/auth/authorization-service';
import { toJsonErrorResponse } from '@/lib/errors/http-error';

export const dynamic = 'force-dynamic';

type ResourceRouteParams = {
  params: Promise<{ slug: string; resourceId: string }>;
};

export async function GET(request: Request, { params }: ResourceRouteParams) {
  try {
    const principal = await requireAuthenticatedPrincipal(request.headers);
    const { slug, resourceId } = await params;
    const { event, resource, decision } = await authorizeEventResourceRead(
      principal,
      slug,
      resourceId,
    );

    return NextResponse.json(
      {
        event: {
          id: event.id,
          slug: event.slug,
        },
        resource,
        authorization: {
          allowed: decision.allowed,
          reason: decision.reason,
          matchedRoles: decision.matchedRoles,
        },
      },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (error) {
    return toJsonErrorResponse(error);
  }
}
