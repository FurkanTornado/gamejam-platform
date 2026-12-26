import { createReadStream } from "node:fs";
import { AppError } from "@/lib/errors/app-error";
import { toJsonErrorResponse } from "@/lib/errors/http-error";
import { authorizeGameVersionPath } from "@/lib/games/game-access";
import {
  contentDispositionAttachment,
  findGameFileForPlay,
  findPublishedGameFile,
  getGameIndexPath,
  getPublishedDownload,
  getPublishedMedia,
  getPublishedVersionId,
  getVersionDownload,
  getVersionMediaByRole,
  getVersionMediaFile,
  openStoredGameFile,
} from "@/lib/games/game-service";
import { gameContentType, getZipEntryMeta, nodeReadableToWeb, streamZipEntry } from "@/lib/games/game-zip";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ versionId: string; resource: string[] }> };

function visibleOrigin(request: Request) {
  const requestUrl = new URL(request.url);
  const forwardedHost = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  const host = request.headers.get("host") || forwardedHost || requestUrl.host;
  const forwardedProto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  const protocol = forwardedProto || requestUrl.protocol.slice(0, -1);
  let origin = requestUrl.origin;
  try {
    origin = new URL(`${protocol}://${host}`).origin;
  } catch {
    /* keep the framework request origin */
  }
  return origin;
}

function securityHeaders(request: Request, versionId: string, publicCache = false) {
  const origin = visibleOrigin(request);
  const pathSource = `${origin}/api/game-content/${encodeURIComponent(versionId)}/`;
  return new Headers({
    "Content-Security-Policy": `sandbox allow-scripts allow-pointer-lock; default-src 'none'; script-src ${pathSource} blob: data: 'unsafe-inline' 'wasm-unsafe-eval'; style-src ${pathSource} blob: data: 'unsafe-inline'; img-src ${pathSource} blob: data:; media-src ${pathSource} blob: data:; font-src ${pathSource} blob: data:; connect-src ${pathSource} blob: data:; worker-src ${pathSource} blob: data:; form-action 'none'; base-uri 'none'; object-src 'none'; frame-ancestors 'self'`,
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
    "Cross-Origin-Resource-Policy": "cross-origin",
    "Cache-Control": publicCache ? "public, max-age=3600, immutable" : "private, no-store",
  });
}

function escapeAttribute(value: string) {
  return value.replace(/[&"<>]/g, (char) => ({ "&": "&amp;", '"': "&quot;", "<": "&lt;", ">": "&gt;" })[char]!);
}

function standaloneGameShell(request: Request, versionId: string) {
  const headers = securityHeaders(request, versionId);
  const origin = visibleOrigin(request);
  const pathSource = `${origin}/api/game-content/${encodeURIComponent(versionId)}/`;
  const url = new URL(request.url);
  const source = escapeAttribute(`${url.pathname}${url.search}`);
  headers.set(
    "Content-Security-Policy",
    `default-src 'none'; style-src 'unsafe-inline'; frame-src ${pathSource}; form-action 'none'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'`,
  );
  headers.set("Content-Type", "text/html; charset=utf-8");
  return new Response(
    `<!doctype html><html lang="tr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Yalıtılmış oyun</title><style>html,body{margin:0;width:100%;height:100%;overflow:hidden}iframe{display:block;width:100%;height:100%;border:0}</style></head><body><iframe title="Yalıtılmış HTML5 oyunu" src="${source}" sandbox="allow-scripts allow-pointer-lock" allow="fullscreen; gamepad" referrerpolicy="no-referrer"></iframe></body></html>`,
    { status: 200, headers },
  );
}

function errorResponse(request: Request, versionId: string, error: unknown) {
  const response = toJsonErrorResponse(error);
  const headers = securityHeaders(request, versionId);
  response.headers.forEach((value, key) => headers.set(key, value));
  return new Response(response.body, { status: response.status, headers });
}

async function handle(request: Request, context: Context, head = false) {
  const { versionId, resource } = await context.params;
  const headers = securityHeaders(request, versionId);
  try {
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
    const [mode, ...parts] = resource;
    if (!mode || !parts.length || (mode !== "public" && !mode.startsWith("p_"))) {
      throw new AppError("NOT_FOUND", "Oyun dosyası bulunamadı.");
    }
    const resolvedVersionId = mode === "public" ? await getPublishedVersionId(versionId) : versionId;
    if (!resolvedVersionId) throw new AppError("NOT_FOUND", "Oyun dosyası bulunamadı.");
    await authorizeGameVersionPath(resolvedVersionId, mode === "public" ? null : mode.slice(2));
    headers.set("Cache-Control", "no-store");

    if (parts[0] === "download" && (parts.length === 1 || parts.length === 2)) {
      const file =
        mode === "public"
          ? await getPublishedDownload(versionId)
          : parts.length === 2
            ? await getVersionDownload(resolvedVersionId, parts[1])
            : null;
      if (!file) throw new AppError("NOT_FOUND", "Oyun dosyası bulunamadı.");
      const diskPath = await openStoredGameFile(file.storagePath);
      headers.set("Content-Type", "application/zip");
      headers.set("Content-Length", file.size);
      headers.set("Content-Disposition", contentDispositionAttachment(file.name));
      return new Response(head ? null : nodeReadableToWeb(createReadStream(diskPath)), { status: 200, headers });
    }

    if (parts[0] === "media") {
      let file: { storagePath: string; mime: string } | null = null;
      if (parts.length === 2 && parts[1] === "cover") {
        file =
          mode === "public"
            ? await getPublishedMedia(versionId, "cover")
            : await getVersionMediaByRole(resolvedVersionId, "cover");
      } else if (parts.length === 3 && parts[1] === "screenshot") {
        if (!/^(?:0|[1-9]\d?)$/.test(parts[2])) throw new AppError("NOT_FOUND", "Oyun görseli bulunamadı.");
        const index = Number(parts[2]);
        file =
          mode === "public"
            ? await getPublishedMedia(versionId, "screenshot", index)
            : await getVersionMediaByRole(resolvedVersionId, "screenshot", index);
      } else if (parts.length === 2 && mode !== "public") {
        file = await getVersionMediaFile(resolvedVersionId, parts[1]);
      }
      if (!file) throw new AppError("NOT_FOUND", "Oyun görseli bulunamadı.");
      const diskPath = await openStoredGameFile(file.storagePath);
      headers.set("Content-Type", file.mime);
      return new Response(head ? null : nodeReadableToWeb(createReadStream(diskPath)), { status: 200, headers });
    }

    const assetPath = parts.join("/");
    const file =
      mode === "public"
        ? await findPublishedGameFile(versionId, assetPath)
        : await findGameFileForPlay(resolvedVersionId, assetPath);
    if (!file && assetPath.toLowerCase() === "index.html") {
      const indexPath = await getGameIndexPath(resolvedVersionId);
      if (indexPath) {
        const location = `/api/game-content/${encodeURIComponent(versionId)}/${mode}/${indexPath.split("/").map(encodeURIComponent).join("/")}`;
        headers.set("Location", location);
        return new Response(null, { status: 307, headers });
      }
    }
    if (!file) throw new AppError("NOT_FOUND", "Oyun dosyası bulunamadı.");
    if (request.headers.get("sec-fetch-dest") === "document" && /\.html?$/i.test(assetPath)) {
      return standaloneGameShell(request, versionId);
    }
    const diskPath = await openStoredGameFile(file.storagePath);
    headers.set("Content-Type", gameContentType(assetPath));
    if (head) {
      const meta = await getZipEntryMeta(diskPath, assetPath);
      headers.set("Content-Length", meta.size.toString());
      return new Response(null, { status: 200, headers });
    }
    const entry = await streamZipEntry(diskPath, assetPath);
    const onAbort = () => {
      if (!entry.stream.destroyed) entry.stream.destroy();
    };
    request.signal.addEventListener("abort", onAbort, { once: true });
    entry.stream.once("close", () => request.signal.removeEventListener("abort", onAbort));
    headers.set("Content-Length", entry.size.toString());
    return new Response(nodeReadableToWeb(entry.stream), { status: 200, headers });
  } catch (error) {
    return errorResponse(request, versionId, error);
  }
}

export async function GET(request: Request, context: Context) {
  return handle(request, context);
}

export async function HEAD(request: Request, context: Context) {
  return handle(request, context, true);
}

export async function OPTIONS(request: Request, context: Context) {
  return handle(request, context, true);
}
