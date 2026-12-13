import { NextResponse } from 'next/server';
import { verifyOwnApplicationEmailToken } from '@/lib/applications/application-service';
import { requireAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { toJsonErrorResponse } from '@/lib/errors/http-error';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

type RouteParams = { params: Promise<{ slug: string }> };

export async function POST(request: Request, { params }: RouteParams) {
  try {
    const principal = await requireAuthenticatedPrincipal(request.headers);
    const { slug } = await params;
    const body = (await request.json()) as { token?: unknown };
    const verification = await verifyOwnApplicationEmailToken(principal, slug, body?.token);
    return NextResponse.json({ verification }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return toJsonErrorResponse(error);
  }
}
