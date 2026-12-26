import { requireAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { toJsonErrorResponse } from '@/lib/errors/http-error';
import { setPostLike } from '@/lib/social/social-service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'no-store' };

type Context = { params: Promise<{ slug: string; postId: string }> };

export async function POST(request: Request, { params }: Context) {
  try {
    const principal = await requireAuthenticatedPrincipal(request.headers);
    const { slug, postId } = await params;
    return Response.json(await setPostLike(principal, slug, postId, true), { headers });
  } catch (error) {
    return toJsonErrorResponse(error);
  }
}

export async function DELETE(request: Request, { params }: Context) {
  try {
    const principal = await requireAuthenticatedPrincipal(request.headers);
    const { slug, postId } = await params;
    return Response.json(await setPostLike(principal, slug, postId, false), { headers });
  } catch (error) {
    return toJsonErrorResponse(error);
  }
}
