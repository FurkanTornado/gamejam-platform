import { requireAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { toJsonErrorResponse } from '@/lib/errors/http-error';
import {
  getOrganizerVotingOverview,
  invalidatePublicVote,
  reinstateVoterRight,
  saveVotingSettings,
} from '@/lib/voting/voting-service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ slug: string }> };
const headers = { 'Cache-Control': 'no-store' };

export async function GET(request: Request, { params }: Context) {
  try {
    const principal = await requireAuthenticatedPrincipal(request.headers);
    const { slug } = await params;
    return Response.json(await getOrganizerVotingOverview(principal, slug), { headers });
  } catch (error) {
    return toJsonErrorResponse(error);
  }
}

export async function PUT(request: Request, { params }: Context) {
  try {
    const principal = await requireAuthenticatedPrincipal(request.headers);
    const { slug } = await params;
    const body = await request.json().catch(() => null);
    return Response.json(await saveVotingSettings(principal, slug, body), { headers });
  } catch (error) {
    return toJsonErrorResponse(error);
  }
}

export async function POST(request: Request, { params }: Context) {
  try {
    const principal = await requireAuthenticatedPrincipal(request.headers);
    const { slug } = await params;
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const voteId = String(body?.voteId ?? '');
    if (body?.action === 'reinstate') {
      return Response.json(await reinstateVoterRight(principal, slug, voteId, body), { headers });
    }
    return Response.json(await invalidatePublicVote(principal, slug, voteId, body), { headers });
  } catch (error) {
    return toJsonErrorResponse(error);
  }
}
