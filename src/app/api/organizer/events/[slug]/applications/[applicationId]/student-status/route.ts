import { NextResponse } from 'next/server';
import { reviewApplicationStudentStatus } from '@/lib/applications/application-service';
import { requireAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { toJsonErrorResponse } from '@/lib/errors/http-error';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

type RouteParams = { params: Promise<{ slug: string; applicationId: string }> };

export async function PATCH(request: Request, { params }: RouteParams) {
  try {
    const principal = await requireAuthenticatedPrincipal(request.headers);
    const { slug, applicationId } = await params;
    const application = await reviewApplicationStudentStatus(
      principal,
      slug,
      applicationId,
      await request.json(),
    );
    return NextResponse.json({ application }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return toJsonErrorResponse(error);
  }
}
