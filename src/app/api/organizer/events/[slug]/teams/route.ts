import { requireAuthenticatedPrincipal } from "@/lib/auth/session-service";
import { toJsonErrorResponse } from "@/lib/errors/http-error";
import {
  getTeamManagement,
  setParticipantRole,
  updateTeamSettings,
} from "@/lib/teams/formation-service";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ slug: string }> };
const headers = { "Cache-Control": "no-store" };
export async function GET(request: Request, { params }: Context) {
  try {
    const principal = await requireAuthenticatedPrincipal(request.headers),
      { slug } = await params;
    return Response.json(await getTeamManagement(principal, slug), { headers });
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
    if (body?.action === "role")
      return Response.json(
        await setParticipantRole(
          principal,
          slug,
          body.userId,
          body.roleType ?? null,
        ),
        { headers },
      );
    return Response.json(await updateTeamSettings(principal, slug, body), {
      headers,
    });
  } catch (error) {
    return toJsonErrorResponse(error);
  }
}
