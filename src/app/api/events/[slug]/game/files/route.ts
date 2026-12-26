import { requireAuthenticatedPrincipal } from "@/lib/auth/session-service";
import { toJsonErrorResponse } from "@/lib/errors/http-error";
import { removeDraftFile, uploadTeamGameFile } from "@/lib/games/game-service";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ slug: string }> };
export async function POST(request: Request, { params }: Context) {
  try {
    const principal = await requireAuthenticatedPrincipal(request.headers), { slug } = await params;
    return Response.json(await uploadTeamGameFile(principal, slug, request), { headers: { "Cache-Control": "no-store" } },);
  } catch (error) { return toJsonErrorResponse(error); }
}
export async function DELETE(request: Request, { params }: Context) {
  try {
    const principal = await requireAuthenticatedPrincipal(request.headers), { slug } = await params;
    const fileId = new URL(request.url).searchParams.get("fileId") ?? "";
    return Response.json(await removeDraftFile(principal, slug, fileId), { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return toJsonErrorResponse(error); }
}
