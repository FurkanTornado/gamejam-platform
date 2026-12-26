import { requireAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { toJsonErrorResponse } from '@/lib/errors/http-error';
import { reopenJuryEvaluation } from '@/lib/jury/jury-service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ slug: string; evaluationId: string }> };
const headers = { 'Cache-Control': 'no-store' };

export async function POST(request: Request, { params }: Context) {
  try {
    const principal = await requireAuthenticatedPrincipal(request.headers);
    const { slug, evaluationId } = await params;
    const body = await request.json().catch(() => null);
    return Response.json(await reopenJuryEvaluation(principal, slug, evaluationId, body), { headers });
  } catch (error) {
    return toJsonErrorResponse(error);
  }
}
