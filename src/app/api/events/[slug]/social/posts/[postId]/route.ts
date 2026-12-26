import { requireAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { AppError } from '@/lib/errors/app-error';
import { toJsonErrorResponse } from '@/lib/errors/http-error';
import {
  deleteOwnSocialPost,
  moderateSocialTarget,
  removeOwnTagFromPost,
} from '@/lib/social/social-service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'no-store' };

type Context = { params: Promise<{ slug: string; postId: string }> };

export async function DELETE(request: Request, { params }: Context) {
  try {
    const principal = await requireAuthenticatedPrincipal(request.headers);
    const { slug, postId } = await params;
    return Response.json(await deleteOwnSocialPost(principal, slug, postId), { headers });
  } catch (error) {
    return toJsonErrorResponse(error);
  }
}

export async function PATCH(request: Request, { params }: Context) {
  try {
    const principal = await requireAuthenticatedPrincipal(request.headers);
    const { slug, postId } = await params;
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new AppError('VALIDATION_ERROR', 'Geçersiz JSON gövdesi.');
    }
    const payload = body as Record<string, unknown>;
    switch (payload.action) {
      case 'remove_my_tag':
        return Response.json(await removeOwnTagFromPost(principal, slug, postId), { headers });
      case 'hide':
      case 'restore':
        return Response.json(
          await moderateSocialTarget(principal, slug, 'post', postId, payload.action, payload.reason),
          { headers },
        );
      default:
        throw new AppError('VALIDATION_ERROR', 'İşlem türü geçersiz.');
    }
  } catch (error) {
    return toJsonErrorResponse(error);
  }
}
