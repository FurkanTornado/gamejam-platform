import { requireAuthenticatedPrincipal } from "@/lib/auth/session-service";
import { toJsonErrorResponse } from "@/lib/errors/http-error";
import {
  addTeamDevlog,
  getTeamWorkspace,
  updateTeamProfile,
  updateTeamRepository,
  writeTeamTask,
} from "@/lib/teams/workspace-service";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ slug: string }> };
const headers = { "Cache-Control": "no-store" };
export async function GET(request: Request, { params }: Context) {
  try {
    const principal = await requireAuthenticatedPrincipal(request.headers),
      { slug } = await params;
    return Response.json(
      await getTeamWorkspace(
        principal,
        slug,
        new URL(request.url).searchParams.get("teamId") ?? undefined,
      ),
      { headers },
    );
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
    if (body?.action === "profile")
      return Response.json(
        await updateTeamProfile(principal, slug, body.teamId, body),
        { headers },
      );
    if (body?.action === "task")
      return Response.json(await writeTeamTask(principal, slug, body), {
        headers,
      });
    if (body?.action === "devlog")
      return Response.json(await addTeamDevlog(principal, slug, body.body), {
        headers,
      });
    if (body?.action === "repository")
      return Response.json(
        await updateTeamRepository(principal, slug, body.url),
        { headers },
      );
    return Response.json(
      { error: { code: "VALIDATION_ERROR", message: "İşlem geçersiz." } },
      { status: 400, headers },
    );
  } catch (error) {
    return toJsonErrorResponse(error);
  }
}
