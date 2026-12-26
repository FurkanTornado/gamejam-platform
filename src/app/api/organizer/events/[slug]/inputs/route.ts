import { requireAuthenticatedPrincipal } from "@/lib/auth/session-service";
import { toJsonErrorResponse } from "@/lib/errors/http-error";
import {
  getCreativeInputs,
  updateCreativeInputSettings,
} from "@/lib/teams/input-service";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ slug: string }> };
const headers = { "Cache-Control": "no-store" };
export async function GET(request: Request, { params }: Context) {
  try {
    const principal = await requireAuthenticatedPrincipal(request.headers),
      { slug } = await params;
    return Response.json(await getCreativeInputs(principal, slug), { headers });
  } catch (error) {
    return toJsonErrorResponse(error);
  }
}
export async function POST(request: Request, { params }: Context) {
  try {
    const principal = await requireAuthenticatedPrincipal(request.headers),
      { slug } = await params;
    return Response.json(
      await updateCreativeInputSettings(
        principal,
        slug,
        await request.json().catch(() => null),
      ),
      { headers },
    );
  } catch (error) {
    return toJsonErrorResponse(error);
  }
}
