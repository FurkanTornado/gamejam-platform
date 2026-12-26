import { requireAuthenticatedPrincipal } from "@/lib/auth/session-service";
import { toJsonErrorResponse } from "@/lib/errors/http-error";
import { changeTeamMember } from "@/lib/teams/formation-service";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ slug: string }> };
export async function POST(request: Request, { params }: Context) {
  try {
    const principal = await requireAuthenticatedPrincipal(request.headers),
      { slug } = await params;
    return Response.json(
      await changeTeamMember(
        principal,
        slug,
        await request.json().catch(() => null),
      ),
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return toJsonErrorResponse(error);
  }
}
