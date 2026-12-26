import { requireAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { toJsonErrorResponse } from '@/lib/errors/http-error';
import { listMyCertificatesForEvent } from '@/lib/certificates/certificate-service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ slug: string }> };
const headers = { 'Cache-Control': 'no-store' };

export async function GET(request: Request, { params }: Context) {
  try {
    const principal = await requireAuthenticatedPrincipal(request.headers);
    const { slug } = await params;
    return Response.json(await listMyCertificatesForEvent(principal, slug), { headers });
  } catch (error) {
    return toJsonErrorResponse(error);
  }
}
