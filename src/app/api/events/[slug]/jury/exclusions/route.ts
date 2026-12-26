import { requireAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { toJsonErrorResponse } from '@/lib/errors/http-error';
import { excludeJuryFromGame, revokeJuryExclusion } from '@/lib/jury/jury-service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ slug: string }> };
const headers = { 'Cache-Control': 'no-store' };

export async function POST(request: Request, { params }: Context) {
  try {
    const principal = await requireAuthenticatedPrincipal(request.headers);
    const { slug } = await params;
    const body = await request.json().catch(() => null);
    return Response.json(await excludeJuryFromGame(principal, slug, body), { status: 201, headers });
  } catch (error) {
    return toJsonErrorResponse(error);
  }
}

export async function DELETE(request: Request, { params }: Context) {
  try {
    const principal = await requireAuthenticatedPrincipal(request.headers);
    const { slug } = await params;
    const url = new URL(request.url);
    const exclusionId = url.searchParams.get('id') ?? '';
    return Response.json(await revokeJuryExclusion(principal, slug, exclusionId), { headers });
  } catch (error) {
    return toJsonErrorResponse(error);
  }
}
