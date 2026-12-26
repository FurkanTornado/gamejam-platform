import { requireAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { toJsonErrorResponse } from '@/lib/errors/http-error';
import { EvaluationConflictError, saveJuryEvaluation } from '@/lib/jury/jury-service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ slug: string; gameId: string }> };
const headers = { 'Cache-Control': 'no-store' };

export async function PUT(request: Request, { params }: Context) {
  try {
    const principal = await requireAuthenticatedPrincipal(request.headers);
    const { slug, gameId } = await params;
    const body = await request.json().catch(() => null);
    return Response.json(await saveJuryEvaluation(principal, slug, gameId, body), { headers });
  } catch (error) {
    if (error instanceof EvaluationConflictError) {
      return Response.json(
        {
          error: {
            code: error.code,
            message: error.message,
            currentRevision: error.currentRevision,
            currentStatus: error.currentStatus,
            currentUpdatedAt: error.currentUpdatedAt,
          },
        },
        { status: 409, headers },
      );
    }
    return toJsonErrorResponse(error);
  }
}
