import { createReadStream } from "node:fs";
import { requireAuthenticatedPrincipal } from "@/lib/auth/session-service";
import { AppError } from "@/lib/errors/app-error";
import { toJsonErrorResponse } from "@/lib/errors/http-error";
import { getDraftMediaFile, openStoredGameFile } from "@/lib/games/game-service";
import { nodeReadableToWeb } from "@/lib/games/game-zip";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ slug: string; fileId: string }> };

export async function GET(request: Request, { params }: Context) {
  try {
    const principal = await requireAuthenticatedPrincipal(request.headers);
    const { slug, fileId } = await params;
    const file = await getDraftMediaFile(principal, slug, fileId);
    if (!file) throw new AppError("NOT_FOUND", "Oyun görseli bulunamadı.");
    const diskPath = await openStoredGameFile(file.storagePath);
    return new Response(nodeReadableToWeb(createReadStream(diskPath)), {
      status: 200,
      headers: {
        "Content-Type": file.mime,
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "no-referrer",
        "Cache-Control": "private, no-store",
        "Content-Disposition": "inline",
      },
    });
  } catch (error) {
    return toJsonErrorResponse(error);
  }
}
