import { createReadStream } from "node:fs";
import { Readable } from "node:stream";
import yauzl, { type Entry, type ZipFile } from "yauzl";
import { AppError } from "@/lib/errors/app-error";
import { GAME_FILE_LIMITS } from "./game-files";

export type CheckedZipEntry = { path: string; uncompressedSize: number };
const WEB_EXTENSIONS = new Set([
  ".html", ".htm", ".js", ".mjs", ".css", ".json", ".wasm", ".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg", ".ico",
  ".mp3", ".ogg", ".wav", ".m4a", ".mp4", ".webm", ".woff", ".woff2", ".ttf", ".otf", ".txt", ".xml", ".map",
]);

function openZip(filePath: string): Promise<ZipFile> {
  return new Promise((resolve, reject) => yauzl.open(filePath, { lazyEntries: true, autoClose: false, decodeStrings: true, validateEntrySizes: true, strictFileNames: true }, (error, zip) => {
    if (error || !zip) reject(new AppError("VALIDATION_ERROR", "ZIP arşivi bozuk veya desteklenmiyor."));
    else resolve(zip);
  }));
}

function safeEntryPath(name: string): string | null {
  if (!name || name.includes("\0") || name.includes("\\") || name.startsWith("/") || /^[a-z]:/i.test(name)) return null;
  const directory = name.endsWith("/");
  const parts = (directory ? name.slice(0, -1) : name).split("/");
  if (parts.some((part) => !part || part === "." || part === ".." || /[\u0000-\u001f\u007f]/.test(part))) return null;
  return parts.join("/") + (directory ? "/" : "");
}

function isSymlink(entry: Entry) {
  const unixMode = (entry.externalFileAttributes >>> 16) & 0xffff;
  return (unixMode & 0xf000) === 0xa000;
}

export async function inspectHtml5Zip(filePath: string): Promise<CheckedZipEntry[]> {
  const zip = await openZip(filePath);
  return new Promise((resolve, reject) => {
    const entries: CheckedZipEntry[] = [];
    const seen = new Set<string>();
    let expanded = 0;
    let done = false;
    const fail = (message: string) => {
      if (done) return;
      done = true;
      zip.close();
      reject(new AppError("VALIDATION_ERROR", message));
    };
    zip.on("error", () => fail("ZIP arşivi okunamadı."));
    zip.on("end", () => {
      if (done) return;
      const files = entries.filter((entry) => !entry.path.endsWith("/"));
      const rootIndex = files.some((entry) => entry.path.toLowerCase() === "index.html");
      const roots = new Set(files.map((entry) => entry.path.split("/")[0]));
      const nestedIndex = roots.size === 1 && files.some((entry) => entry.path.toLowerCase() === `${[...roots][0].toLowerCase()}/index.html`);
      if (!rootIndex && !nestedIndex) return fail("HTML5 ZIP kökünde veya tek kök klasöründe index.html içermelidir.");
      done = true;
      zip.close();
      resolve(files);
    });
    zip.on("entry", (entry: Entry) => {
      if (entries.length >= GAME_FILE_LIMITS.zipFiles) return fail("ZIP 5.000 dosya sınırını aşıyor.");
      const safePath = safeEntryPath(entry.fileName);
      if (!safePath || isSymlink(entry) || entry.isEncrypted()) return fail("ZIP içinde güvenli olmayan yol, sembolik bağlantı veya şifreli dosya var.");
      const folded = safePath.toLocaleLowerCase("en-US");
      if (seen.has(folded)) return fail("ZIP içinde büyük/küçük harf farkıyla yinelenen dosya yolu var.");
      seen.add(folded);
      if (!safePath.endsWith("/")) {
        const ext = safePath.slice(safePath.lastIndexOf(".")).toLowerCase();
        if (!WEB_EXTENSIONS.has(ext)) return fail("HTML5 ZIP yalnızca izinli web oyunu dosyalarını içerebilir.");
      }
      zip.openReadStream(entry, (error, stream) => {
        if (error || !stream) return fail("ZIP dosyası açılamadı.");
        let actual = 0;
        stream.on("data", (chunk: Buffer) => {
          actual += chunk.length;
          expanded += chunk.length;
          if (actual > entry.uncompressedSize || expanded > GAME_FILE_LIMITS.expandedZipBytes) {
            stream.destroy(new Error("expanded size limit"));
          }
        });
        stream.on("error", () => fail("ZIP açılmış boyut sınırını aşıyor veya bozuk."));
        stream.on("end", () => {
          if (actual !== entry.uncompressedSize) return fail("ZIP dosya boyutu doğrulanamadı.");
          entries.push({ path: safePath, uncompressedSize: actual });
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
      if (!settled) reject(new AppError("NOT_FOUND", "Oyun dosyası bulunamadı."));
      zip.close();
    });
    zip.on("entry", (entry: Entry) => {
      if (entry.fileName !== expectedPath) {
        zip.readEntry();
        return;
      }
      if (entry.isEncrypted() || isSymlink(entry) || !safeEntryPath(entry.fileName)) {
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
  const ext = assetPath.slice(assetPath.lastIndexOf(".")).toLowerCase();
  const types: Record<string, string> = {
    ".html": "text/html; charset=utf-8", ".htm": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8", ".json": "application/json", ".wasm": "application/wasm", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
    ".webp": "image/webp", ".gif": "image/gif", ".svg": "image/svg+xml", ".ico": "image/x-icon", ".mp3": "audio/mpeg", ".ogg": "audio/ogg", ".wav": "audio/wav",
    ".m4a": "audio/mp4", ".mp4": "video/mp4", ".webm": "video/webm", ".woff": "font/woff", ".woff2": "font/woff2", ".ttf": "font/ttf", ".otf": "font/otf",
    ".txt": "text/plain; charset=utf-8", ".xml": "application/xml", ".map": "application/json",
  };
  return types[ext] ?? "application/octet-stream";
}

export function nodeReadableToWeb(stream: Readable): ReadableStream<Uint8Array> {
  return Readable.toWeb(stream) as ReadableStream<Uint8Array>;
}
