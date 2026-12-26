import { requireAuthenticatedPrincipal } from "@/lib/auth/session-service";
import { toJsonErrorResponse } from "@/lib/errors/http-error";
import { finalizeTeams } from "@/lib/teams/formation-service";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ slug: string }> };
export async function POST(request: Request, { params }: Context) {
  try {
    const principal = await requireAuthenticatedPrincipal(request.headers),
      { slug } = await params,
      body = (await request.json().catch(() => null)) as Record<
        string,
        unknown
      > | null;
    return Response.json(
      await finalizeTeams(principal, slug, body?.previewId, body?.reason),
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return toJsonErrorResponse(error);
  }
}
