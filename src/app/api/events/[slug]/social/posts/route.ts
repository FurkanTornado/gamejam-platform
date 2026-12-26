import { getAuthenticatedPrincipal, requireAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { AppError } from '@/lib/errors/app-error';
import { toJsonErrorResponse } from '@/lib/errors/http-error';
import { createSocialPost, getSocialWall } from '@/lib/social/social-service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'no-store' };

type Context = { params: Promise<{ slug: string }> };

export async function GET(request: Request, { params }: Context) {
  try {
    const principal = await getAuthenticatedPrincipal(request.headers);
    const { slug } = await params;
    const sp = new URL(request.url).searchParams;
    return Response.json(
      await getSocialWall(principal, slug, {
        album: sp.get('album'),
        dateFrom: sp.get('dateFrom'),
        dateTo: sp.get('dateTo'),
        page: sp.get('page'),
        pageSize: sp.get('pageSize'),
      }),
      { headers },
    );
  } catch (error) {
    return toJsonErrorResponse(error);
  }
}

export async function POST(request: Request, { params }: Context) {
  try {
    const principal = await requireAuthenticatedPrincipal(request.headers);
    const { slug } = await params;
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new AppError('VALIDATION_ERROR', 'Geçersiz JSON gövdesi.');
    }
    return Response.json(
      await createSocialPost(principal, slug, body as Record<string, unknown>),
      { status: 201, headers },
    );
  } catch (error) {
    return toJsonErrorResponse(error);
  }
}
