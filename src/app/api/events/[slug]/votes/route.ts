import { getAuthenticatedPrincipal, requireAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { AppError } from '@/lib/errors/app-error';
import { toJsonErrorResponse } from '@/lib/errors/http-error';
import { RateLimitedError } from '@/lib/voting/rate-limit';
import { castOrMoveVote, getPublicVotingPageData } from '@/lib/voting/voting-service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ slug: string }> };
const headers = { 'Cache-Control': 'no-store' };

export async function GET(request: Request, { params }: Context) {
  try {
    const { slug } = await params;
    const principal = await getAuthenticatedPrincipal(request.headers).catch(() => null);
    const data = await getPublicVotingPageData(slug, principal);
    if (!data) throw new AppError('NOT_FOUND', 'Etkinlik bulunamadı.');
    return Response.json(data, { headers });
  } catch (error) {
    return toJsonErrorResponse(error);
  }
}

export async function POST(request: Request, { params }: Context) {
  try {
    const principal = await requireAuthenticatedPrincipal(request.headers);
    const { slug } = await params;
    const body = await request.json().catch(() => null);
    return Response.json(await castOrMoveVote(principal, slug, body, request.headers), { headers });
  } catch (error) {
    if (error instanceof RateLimitedError) {
      return Response.json(
        { error: { code: 'RATE_LIMITED', message: error.message } },
        { status: 429, headers },
      );
    }
    return toJsonErrorResponse(error);
  }
}
