import { requireAuthenticatedPrincipal } from "@/lib/auth/session-service";
import { toJsonErrorResponse } from "@/lib/errors/http-error";
import { createTeamGamePreview } from "@/lib/games/game-service";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ slug: string; versionId: string }> };
export async function POST(request: Request, { params }: Context) {
  try {
    const principal = await requireAuthenticatedPrincipal(request.headers), { slug, versionId } = await params;
    return Response.json(await createTeamGamePreview(principal, slug, versionId), { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return toJsonErrorResponse(error); }
}
