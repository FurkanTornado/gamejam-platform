import { requireAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { toJsonErrorResponse } from '@/lib/errors/http-error';
import { getOwnInvitation, respondToInvitation } from '@/lib/selection/selection-service';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
type Context = { params: Promise<{slug:string}> };
const headers = { 'Cache-Control':'no-store' };
export async function GET(request: Request, {params}: Context) {
  try {
    const principal = await requireAuthenticatedPrincipal(request.headers);
    return Response.json({ invitation: await getOwnInvitation(principal,(await params).slug) },{headers});
  } catch (error) { return toJsonErrorResponse(error); }
}
export async function POST(request: Request, {params}: Context) {
  try {
    const principal = await requireAuthenticatedPrincipal(request.headers);
    return Response.json(await respondToInvitation(principal,(await params).slug,await request.json().catch(() => null)),{headers});
  } catch (error) { return toJsonErrorResponse(error); }
}
