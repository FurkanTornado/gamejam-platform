import { getAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { AppError } from '@/lib/errors/app-error';
import { toJsonErrorResponse } from '@/lib/errors/http-error';
import { getPublicResultsForEvent } from '@/lib/jury/jury-service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ slug: string }> };
const headers = { 'Cache-Control': 'no-store' };

export async function GET(request: Request, { params }: Context) {
  try {
    const { slug } = await params;
    const principal = await getAuthenticatedPrincipal(request.headers).catch(() => null);
    const data = await getPublicResultsForEvent(slug, principal);
    if (!data) {
      throw new AppError('NOT_FOUND', 'Etkinlik bulunamadı.');
    }
    if (!data.published) {
      return Response.json(
        { event: data.event, published: false, message: 'Bu etkinliğin sonuçları henüz yayımlanmadı.' },
        { status: 404, headers },
      );
    }
    return Response.json(data, { headers });
  } catch (error) {
    return toJsonErrorResponse(error);
  }
}
