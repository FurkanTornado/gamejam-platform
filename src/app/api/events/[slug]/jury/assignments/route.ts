import { requireAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { toJsonErrorResponse } from '@/lib/errors/http-error';
import { assignJuryMember, revokeJuryAssignment } from '@/lib/jury/jury-service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ slug: string }> };
const headers = { 'Cache-Control': 'no-store' };

export async function POST(request: Request, { params }: Context) {
  try {
    const principal = await requireAuthenticatedPrincipal(request.headers);
    const { slug } = await params;
    const body = await request.json().catch(() => null);
    return Response.json(await assignJuryMember(principal, slug, body), { status: 201, headers });
  } catch (error) {
    return toJsonErrorResponse(error);
  }
}

export async function DELETE(request: Request, { params }: Context) {
  try {
    const principal = await requireAuthenticatedPrincipal(request.headers);
    const { slug } = await params;
    const url = new URL(request.url);
    const body = await request.json().catch(() => ({}));
    const assignmentId = url.searchParams.get('id') ?? (body as { id?: string }).id ?? '';
    return Response.json(await revokeJuryAssignment(principal, slug, assignmentId, body), { headers });
  } catch (error) {
    return toJsonErrorResponse(error);
  }
}
