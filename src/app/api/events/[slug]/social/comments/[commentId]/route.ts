import { requireAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { AppError } from '@/lib/errors/app-error';
import { toJsonErrorResponse } from '@/lib/errors/http-error';
import { deleteOwnSocialComment, moderateSocialTarget } from '@/lib/social/social-service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'no-store' };

type Context = { params: Promise<{ slug: string; commentId: string }> };

export async function DELETE(request: Request, { params }: Context) {
  try {
    const principal = await requireAuthenticatedPrincipal(request.headers);
    const { slug, commentId } = await params;
    return Response.json(await deleteOwnSocialComment(principal, slug, commentId), { headers });
  } catch (error) {
    return toJsonErrorResponse(error);
  }
}

export async function PATCH(request: Request, { params }: Context) {
  try {
    const principal = await requireAuthenticatedPrincipal(request.headers);
    const { slug, commentId } = await params;
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new AppError('VALIDATION_ERROR', 'Geçersiz JSON gövdesi.');
    }
    const payload = body as Record<string, unknown>;
    if (payload.action !== 'hide' && payload.action !== 'restore') {
      throw new AppError('VALIDATION_ERROR', 'İşlem türü geçersiz.');
    }
    return Response.json(
      await moderateSocialTarget(principal, slug, 'comment', commentId, payload.action, payload.reason),
      { headers },
    );
  } catch (error) {
    return toJsonErrorResponse(error);
  }
}
