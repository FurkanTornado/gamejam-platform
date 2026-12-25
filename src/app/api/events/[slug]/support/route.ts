import { requireAuthenticatedPrincipal } from "@/lib/auth/session-service";
import { toJsonErrorResponse } from "@/lib/errors/http-error";
import {
  createSupportRequest,
  getSupportTickets,
  manageSupportRequest,
} from "@/lib/jam/support-service";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ slug: string }> };
const headers = { "Cache-Control": "no-store" };
export async function GET(request: Request, { params }: Context) {
  try {
    const principal = await requireAuthenticatedPrincipal(request.headers),
      { slug } = await params;
    return Response.json(await getSupportTickets(principal, slug), { headers });
  } catch (error) {
    return toJsonErrorResponse(error);
  }
}
export async function POST(request: Request, { params }: Context) {
  try {
    const principal = await requireAuthenticatedPrincipal(request.headers),
      { slug } = await params,
      body = (await request.json().catch(() => null)) as Record<
        string,
        unknown
      > | null;
    if (body?.action === "create")
      return Response.json(await createSupportRequest(principal, slug, body), {
        status: 201,
        headers,
      });
    return Response.json(await manageSupportRequest(principal, slug, body), {
      headers,
    });
  } catch (error) {
    return toJsonErrorResponse(error);
  }
}
