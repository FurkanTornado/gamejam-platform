import { rejectUntrustedOrigin, requireAuthenticatedPrincipal } from "@/lib/auth/session-service";
import { toJsonErrorResponse } from "@/lib/errors/http-error";
import { removeDraftFile, uploadTeamGameFile } from "@/lib/games/game-service";
import { assertDemoReadOnlyConfiguration, isDemoReadOnly, DEMO_READ_ONLY_MESSAGE } from "@/lib/demo/read-only.mjs";
import { AppError } from "@/lib/errors/app-error";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ slug: string }> };
function readOnlyResponse() {
  return Response.json(
    { error: { code: 'DEMO_READ_ONLY', message: DEMO_READ_ONLY_MESSAGE } },
    { status: 403, headers: { 'Cache-Control': 'no-store' } },
  );
}
function guardReadOnlyRequest() {
  try {
    const readOnly = isDemoReadOnly();
    if (!readOnly) return null;
    assertDemoReadOnlyConfiguration();
    return readOnlyResponse();
  } catch (error) {
    const appError = error instanceof AppError
      ? error
      : new AppError('DEMO_READ_ONLY_CONFIG', error instanceof Error ? error.message : 'DEMO_READ_ONLY ayarı geçersiz.');
    return Response.json(
      { error: { code: appError.code, message: appError.message } },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
export async function POST(request: Request, { params }: Context) {
  const blocked = guardReadOnlyRequest();
  if (blocked) return blocked;
  try {
    const principal = await requireAuthenticatedPrincipal(request.headers), { slug } = await params;
    return Response.json(await uploadTeamGameFile(principal, slug, request), { headers: { "Cache-Control": "no-store" } },);
  } catch (error) { return toJsonErrorResponse(error); }
}
export async function DELETE(request: Request, { params }: Context) {
  const blocked = guardReadOnlyRequest();
  if (blocked) return blocked;
  try {
    const principal = await requireAuthenticatedPrincipal(request.headers), { slug } = await params;
    const fileId = new URL(request.url).searchParams.get("fileId") ?? "";
    return Response.json(await removeDraftFile(principal, slug, fileId), { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return toJsonErrorResponse(error); }
}
function unsupportedWriteResponse(request: Request) {
  const blocked = guardReadOnlyRequest();
  if (blocked) return blocked;
  try {
    rejectUntrustedOrigin(request.headers);
    return new Response(null, { status: 405 });
  } catch (error) {
    return toJsonErrorResponse(error);
  }
}
export async function PUT(request: Request) {
  return unsupportedWriteResponse(request);
}
export async function PATCH(request: Request) {
  return unsupportedWriteResponse(request);
}
