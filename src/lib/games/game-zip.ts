import { createReadStream } from "node:fs";
import { Readable } from "node:stream";
import yauzl, { type Entry, type ZipFile } from "yauzl";
import { AppError } from "@/lib/errors/app-error";
import { GAME_FILE_LIMITS } from "./game-files";

export type CheckedZipEntry = { path: string; uncompressedSize: number };

const WEB_EXTENSIONS = new Set([
  ".html", ".htm", ".js", ".mjs", ".css", ".json", ".wasm", ".map", ".webmanifest",
  ".pck", ".data", ".bin", ".unityweb", ".mem", ".symbols",
  ".glb", ".gltf", ".obj", ".mtl", ".atlas", ".fnt", ".glsl", ".vert", ".frag",
  ".csv", ".tsv", ".txt", ".xml", ".md",
  ".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg", ".ico", ".avif", ".bmp", ".tga", ".ktx", ".ktx2", ".dds", ".exr", ".hdr",
  ".mp3", ".ogg", ".oga", ".wav", ".m4a", ".aac", ".flac", ".opus", ".mp4", ".webm", ".ogv",
  ".woff", ".woff2", ".ttf", ".otf", ".eot",
]);

const COMPRESSED_BUILD_EXTENSIONS = new Set([".br", ".gz"]);

function fileExtension(filePath: string): string {
  const base = filePath.slice(filePath.lastIndexOf("/") + 1);
  const dot = base.lastIndexOf(".");
  return dot >= 0 ? base.slice(dot).toLowerCase() : "";
}

function isIgnoredMetadataEntry(safePath: string): boolean {
  const directory = safePath.endsWith("/");
  const parts = (directory ? safePath.slice(0, -1) : safePath).split("/");
  if (parts.some((part) => part.toLowerCase() === "__macosx")) return true;
  if (!directory) {
    const base = parts[parts.length - 1].toLowerCase();
    if (base === ".ds_store" || base === "thumbs.db") return true;
  }
  return false;
}

function openZip(filePath: string): Promise<ZipFile> {
  return new Promise((resolve, reject) =>
    yauzl.open(
      filePath,
      {
        lazyEntries: true,
        autoClose: false,
        decodeStrings: true,
        validateEntrySizes: true,
        strictFileNames: true,
      },
      (error, zip) => {
        if (error || !zip) {
          reject(new AppError("VALIDATION_ERROR", "ZIP arşivi bozuk veya desteklenmiyor."));
        } else {
          resolve(zip);
        }
      },
    ),
  );
}

function safeEntryPath(name: string): string | null {
  if (!name || name.includes("\0") || name.includes("\\") || name.startsWith("/") || /^[a-z]:/i.test(name)) {
    return null;
  }
  const directory = name.endsWith("/");
  const parts = (directory ? name.slice(0, -1) : name).split("/");
  if (parts.some((part) => !part || part === "." || part === ".." || /[\u0000-\u001f\u007f]/.test(part))) {
    return null;
  }
  return parts.join("/") + (directory ? "/" : "");
}

function isSymlink(entry: Entry): boolean {
  const unixMode = (entry.externalFileAttributes >>> 16) & 0xffff;
  return (unixMode & 0xf000) === 0xa000;
}

export async function inspectHtml5Zip(filePath: string): Promise<CheckedZipEntry[]> {
  const zip = await openZip(filePath);
  return new Promise((resolve, reject) => {
    const entries: CheckedZipEntry[] = [];
    const seen = new Set<string>();
    let totalEntries = 0;
    let expanded = 0;
    let done = false;
    let activeStream: Readable | null = null;

    const fail = (message: string, code: "VALIDATION_ERROR" | "PAYLOAD_TOO_LARGE" = "VALIDATION_ERROR") => {
      if (done) return;
      done = true;
      if (activeStream && !activeStream.destroyed) {
        activeStream.destroy();
      }
      activeStream = null;
      zip.close();
      reject(new AppError(code, message));
    };

    zip.on("error", () => fail("ZIP arşivi okunamadı."));
    zip.on("end", () => {
      if (done) return;
      const files = entries.filter((entry) => !entry.path.endsWith("/"));
      const rootIndex = files.some((entry) => entry.path.toLowerCase() === "index.html");
      const roots = new Set(files.map((entry) => entry.path.split("/")[0]));
      const nestedIndex =
        roots.size === 1 &&
        files.some((entry) => entry.path.toLowerCase() === `${[...roots][0].toLowerCase()}/index.html`);
      if (!rootIndex && !nestedIndex) {
        return fail("HTML5 ZIP kökünde veya tek kök klasöründe index.html içermelidir.");
      }
      done = true;
      zip.close();
      resolve(files);
    });

    zip.on("entry", (entry: Entry) => {
      if (done) return;
      if (totalEntries >= GAME_FILE_LIMITS.zipFiles) {
        return fail("ZIP 5.000 dosya sınırını aşıyor.", "PAYLOAD_TOO_LARGE");
      }
      totalEntries += 1;

      const safePath = safeEntryPath(entry.fileName);
      if (!safePath || isSymlink(entry) || entry.isEncrypted()) {
        return fail("ZIP içinde güvenli olmayan yol, sembolik bağlantı veya şifreli dosya var.");
      }

      const folded = safePath.toLocaleLowerCase("en-US");
      if (seen.has(folded)) {
        return fail("ZIP içinde büyük/küçük harf farkıyla yinelenen dosya yolu var.");
      }
      seen.add(folded);

      const ignored = isIgnoredMetadataEntry(safePath);
      if (!ignored && !safePath.endsWith("/")) {
        const ext = fileExtension(safePath);
        if (COMPRESSED_BUILD_EXTENSIONS.has(ext)) {
          return fail("Sıkıştırılmış .br veya .gz dosyaları desteklenmiyor. Unity'de sıkıştırmayı kapatıp yeniden dışa aktarın.");
        }
        if (!WEB_EXTENSIONS.has(ext)) {
          return fail("HTML5 ZIP yalnızca izinli web oyunu dosyalarını içerebilir.");
        }
      }

      if (entry.uncompressedSize > GAME_FILE_LIMITS.expandedZipBytes || expanded + entry.uncompressedSize > GAME_FILE_LIMITS.expandedZipBytes) {
        return fail("ZIP açılmış boyut sınırını aşıyor (en çok 500 MB).", "PAYLOAD_TOO_LARGE");
      }

      zip.openReadStream(entry, (error, stream) => {
        if (done) {
          stream?.destroy();
          return;
        }
        if (error || !stream) return fail("ZIP dosyası açılamadı.");
        activeStream = stream;
        let actual = 0;
        let limitExceeded = false;
        let sizeMismatch = false;
        stream.on("data", (chunk: Buffer) => {
          if (done) return;
          actual += chunk.length;
          expanded += chunk.length;
          if (expanded > GAME_FILE_LIMITS.expandedZipBytes) {
            limitExceeded = true;
            stream.destroy(new Error("expanded size limit"));
          } else if (actual > entry.uncompressedSize) {
            sizeMismatch = true;
            stream.destroy(new Error("entry size mismatch"));
          }
        });
        stream.on("error", () => {
          if (limitExceeded) {
            fail("ZIP açılmış boyut sınırını aşıyor (en çok 500 MB).", "PAYLOAD_TOO_LARGE");
          } else if (sizeMismatch) {
            fail("ZIP dosya boyutu doğrulanamadı.");
          } else {
            fail("ZIP açılmış boyut sınırını aşıyor veya bozuk.");
          }
        });
        stream.on("end", () => {
          if (done) return;
          activeStream = null;
          if (actual !== entry.uncompressedSize) {
            return fail("ZIP dosya boyutu doğrulanamadı.");
          }
          if (!ignored) {
            entries.push({ path: safePath, uncompressedSize: actual });
          }
          zip.readEntry();
        });
      });
    });

    zip.readEntry();
  });
}

export async function streamZipEntry(filePath: string, expectedPath: string): Promise<{ stream: Readable; size: number }> {
  const zip = await openZip(filePath);
  return new Promise((resolve, reject) => {
    let settled = false;
    zip.on("error", () => {
      if (!settled) {
        settled = true;
        reject(new AppError("NOT_FOUND", "Oyun dosyası bulunamadı."));
      }
      zip.close();
    });
    zip.on("entry", (entry: Entry) => {
      if (settled) return;
      if (entry.fileName !== expectedPath) {
        zip.readEntry();
        return;
      }
      if (entry.isEncrypted() || isSymlink(entry) || !safeEntryPath(entry.fileName) || isIgnoredMetadataEntry(entry.fileName)) {
        settled = true;
        zip.close();
        reject(new AppError("NOT_FOUND", "Oyun dosyası bulunamadı."));
        return;
      }
      zip.openReadStream(entry, (error, stream) => {
        if (error || !stream) {
          settled = true;
          zip.close();
          reject(new AppError("NOT_FOUND", "Oyun dosyası bulunamadı."));
          return;
        }
        settled = true;
        stream.once("close", () => zip.close());
        resolve({ stream, size: entry.uncompressedSize });
      });
    });
    zip.on("end", () => {
      if (settled) return;
      settled = true;
      zip.close();
      reject(new AppError("NOT_FOUND", "Oyun dosyası bulunamadı."));
    });
    zip.readEntry();
  });
}

export function gameContentType(assetPath: string): string {
  const ext = fileExtension(assetPath);
  const types: Record<string, string> = {
    ".html": "text/html; charset=utf-8",
    ".htm": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json",
    ".webmanifest": "application/manifest+json",
    ".wasm": "application/wasm",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".avif": "image/avif",
    ".bmp": "image/bmp",
    ".gif": "image/gif",
    ".svg": "image/svg+xml",
    ".ico": "image/x-icon",
    ".mp3": "audio/mpeg",
    ".ogg": "audio/ogg",
    ".oga": "audio/ogg",
    ".opus": "audio/ogg",
    ".wav": "audio/wav",
    ".m4a": "audio/mp4",
    ".aac": "audio/aac",
    ".flac": "audio/flac",
    ".mp4": "video/mp4",
    ".webm": "video/webm",
    ".ogv": "video/ogg",
    ".woff": "font/woff",
    ".woff2": "font/woff2",
    ".ttf": "font/ttf",
    ".otf": "font/otf",
    ".eot": "application/vnd.ms-fontobject",
    ".glb": "model/gltf-binary",
    ".gltf": "model/gltf+json",
    ".csv": "text/csv; charset=utf-8",
    ".tsv": "text/tab-separated-values; charset=utf-8",
    ".txt": "text/plain; charset=utf-8",
    ".md": "text/plain; charset=utf-8",
    ".xml": "application/xml",
    ".map": "application/json",
    ".pck": "application/octet-stream",
    ".data": "application/octet-stream",
    ".bin": "application/octet-stream",
    ".unityweb": "application/octet-stream",
    ".atlas": "text/plain; charset=utf-8",
    ".fnt": "text/plain; charset=utf-8",
  };
  return types[ext] ?? "application/octet-stream";
}

export function nodeReadableToWeb(stream: Readable): ReadableStream<Uint8Array> {
  return Readable.toWeb(stream) as ReadableStream<Uint8Array>;
}
