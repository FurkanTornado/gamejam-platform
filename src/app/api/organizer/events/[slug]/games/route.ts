import { requireAuthenticatedPrincipal } from "@/lib/auth/session-service";
import { toJsonErrorResponse } from "@/lib/errors/http-error";
import { getOrganizerGames, pinJuryVersions, publishGameVersion } from "@/lib/games/game-service";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ slug: string }> };
export async function GET(request: Request, { params }: Context) {
  try {
    const principal = await requireAuthenticatedPrincipal(request.headers), { slug } = await params;
    return Response.json(await getOrganizerGames(principal, slug), { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return toJsonErrorResponse(error); }
}
export async function POST(request: Request, { params }: Context) {
  try {
    const principal = await requireAuthenticatedPrincipal(request.headers), { slug } = await params;
    const body = await request.json().catch(() => null);
    if (body?.action === "pin-all") return Response.json(await pinJuryVersions(principal, slug), { headers: { "Cache-Control": "no-store" } });
    if (body?.action === "pin") return Response.json(await pinJuryVersions(principal, slug, body.reason, String(body.teamId ?? ""), String(body.versionId ?? "")), { headers: { "Cache-Control": "no-store" } });
    if (body?.action === "publish" || body?.action === "unpublish") return Response.json(await publishGameVersion(principal, slug, String(body.gameId ?? ""), String(body.versionId ?? ""), body.reason, body.action === "unpublish"), { headers: { "Cache-Control": "no-store" } });
    return Response.json({ error: { code: "VALIDATION_ERROR", message: "İşlem geçersiz." } }, { status: 400, headers: { "Cache-Control": "no-store" } });
  } catch (error) { return toJsonErrorResponse(error); }
}
