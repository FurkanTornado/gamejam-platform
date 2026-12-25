import { requireAuthenticatedPrincipal } from "@/lib/auth/session-service";
import { toJsonErrorResponse } from "@/lib/errors/http-error";
import { previewTeams } from "@/lib/teams/formation-service";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ slug: string }> };
export async function POST(request: Request, { params }: Context) {
  try {
    const principal = await requireAuthenticatedPrincipal(request.headers),
      { slug } = await params;
    return Response.json(await previewTeams(principal, slug), {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return toJsonErrorResponse(error);
  }
}
