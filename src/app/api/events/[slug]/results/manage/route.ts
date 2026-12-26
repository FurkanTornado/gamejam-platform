import { requireAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { AppError } from '@/lib/errors/app-error';
import { toJsonErrorResponse } from '@/lib/errors/http-error';
import {
  correctEventResults,
  deleteAwardDefinition,
  finalizeEventResults,
  getOrganizerResultsOverview,
  publishEventResults,
  revokeEventResults,
  saveAwardDefinition,
} from '@/lib/jury/jury-service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ slug: string }> };
const headers = { 'Cache-Control': 'no-store' };

export async function GET(request: Request, { params }: Context) {
  try {
    const principal = await requireAuthenticatedPrincipal(request.headers);
    const { slug } = await params;
    return Response.json(await getOrganizerResultsOverview(principal, slug), { headers });
  } catch (error) {
    return toJsonErrorResponse(error);
  }
}

export async function POST(request: Request, { params }: Context) {
  try {
    const principal = await requireAuthenticatedPrincipal(request.headers);
    const { slug } = await params;
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== 'object') {
      throw new AppError('VALIDATION_ERROR', 'İstek gövdesi geçersiz.');
    }
    const action = body.action;
    if (action === 'add_award') {
      return Response.json(await saveAwardDefinition(principal, slug, body), { status: 201, headers });
    }
    if (action === 'delete_award') {
      return Response.json(await deleteAwardDefinition(principal, slug, String(body.awardId ?? '')), { headers });
    }
    if (action === 'finalize') {
      return Response.json(await finalizeEventResults(principal, slug), { status: 201, headers });
    }
    if (action === 'revoke') {
      return Response.json(await revokeEventResults(principal, slug, String(body.snapshotId ?? ''), body), { headers });
    }
    if (action === 'publish') {
      return Response.json(await publishEventResults(principal, slug, String(body.snapshotId ?? ''), body), { headers });
    }
    if (action === 'correct') {
      return Response.json(await correctEventResults(principal, slug, String(body.snapshotId ?? ''), body), { status: 201, headers });
    }
    throw new AppError('VALIDATION_ERROR', 'Geçersiz sonuç işlemi.');
  } catch (error) {
    return toJsonErrorResponse(error);
  }
}
