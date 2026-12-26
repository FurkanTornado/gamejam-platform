import { requireAuthenticatedPrincipal } from "@/lib/auth/session-service";
import { toJsonErrorResponse } from "@/lib/errors/http-error";
import { getOrganizerGames, pinJuryVersions, publishGameVersion } from "@/lib/games/game-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ slug: string }> };

const headers = { "Cache-Control": "no-store" };

export async function GET(request: Request, { params }: Context) {
  try {
    const principal = await requireAuthenticatedPrincipal(request.headers);
    const { slug } = await params;
    return Response.json(await getOrganizerGames(principal, slug), { headers });
  } catch (error) {
    return toJsonErrorResponse(error);
  }
}

export async function POST(request: Request, { params }: Context) {
  try {
    const principal = await requireAuthenticatedPrincipal(request.headers);
    const { slug } = await params;
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return Response.json({ error: { code: "VALIDATION_ERROR", message: "İşlem geçersiz." } }, { status: 400, headers });
    }
    if (body.action === "pin-all") {
      return Response.json(await pinJuryVersions(principal, slug), { headers });
    }
    if (body.action === "pin") {
      return Response.json(
        await pinJuryVersions(
          principal,
          slug,
          body.reason,
          typeof body.teamId === "string" ? body.teamId : "",
          typeof body.versionId === "string" ? body.versionId : "",
        ),
        { headers },
      );
    }
    if (body.action === "publish" || body.action === "unpublish") {
      return Response.json(
        await publishGameVersion(
          principal,
          slug,
          typeof body.gameId === "string" ? body.gameId : "",
          typeof body.versionId === "string" ? body.versionId : "",
          body.reason,
          body.action === "unpublish",
        ),
        { headers },
      );
    }
    return Response.json({ error: { code: "VALIDATION_ERROR", message: "İşlem geçersiz." } }, { status: 400, headers });
  } catch (error) {
    return toJsonErrorResponse(error);
  }
}
