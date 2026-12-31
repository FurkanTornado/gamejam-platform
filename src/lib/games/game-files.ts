import { createHash, randomBytes } from "node:crypto";
import { chmod, lstat, mkdir, open, readFile, realpath, rename, unlink } from "node:fs/promises";
import path from "node:path";
import { AppError } from "@/lib/errors/app-error";
import { DEMO_READ_ONLY_MESSAGE, isDemoReadOnly } from "@/lib/demo/read-only.mjs";

export const GAME_FILE_LIMITS = Object.freeze({
  zipBytes: 200 * 1024 * 1024,
  imageBytes: 5 * 1024 * 1024,
  expandedZipBytes: 500 * 1024 * 1024,
  zipFiles: 5000,
});
export type GameFileKind = "html5_zip" | "download_zip" | "cover" | "screenshot";

function inside(parent: string, child: string) {
  const relative = path.relative(parent, child);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

export function resolveGameStorageRoot(): string {
  const configured = process.env.GAME_STORAGE_DIR?.trim();
  const cwd = path.resolve(process.cwd());
  const root = configured ? path.resolve(configured) : path.resolve(cwd, ".local-private-storage/games");
  if (root === cwd) throw new AppError("INTERNAL", "Oyun dosyası deposu depo kökü olamaz.");
  for (const protectedPath of ["public", ".git", "src", "project_context"].map((part) => path.resolve(cwd, part))) {
    if (inside(protectedPath, root)) throw new AppError("INTERNAL", "Oyun dosyası deposu korunan bir klasörün içinde olamaz.");
  }
  return root;
}

async function ensureRoot() {
  const root = resolveGameStorageRoot();
  const readOnly = isDemoReadOnly();
  if (!readOnly) await mkdir(root, { recursive: true, mode: 0o700 });
  const info = await lstat(root).catch(() => null);
  if (!info) throw new AppError("NOT_FOUND", "Oyun dosyası deposu bulunamadı.");
  if (!info.isDirectory() || info.isSymbolicLink()) throw new AppError("INTERNAL", "Oyun dosyası deposu güvenli bir klasör olmalıdır.");
  if (!readOnly) await chmod(root, 0o700);
  const real = await realpath(root);
  const cwdReal = await realpath(process.cwd());
  for (const part of ["public", ".git", "src", "project_context"]) {
    const forbidden = path.resolve(cwdReal, part);
    if (inside(forbidden, real)) throw new AppError("INTERNAL", "Oyun dosyası deposu korunan bir klasörün içinde olamaz.");
  }
  return real;
}

export type WrittenUpload = { temporaryPath: string; size: number; sha256: string };

export async function writeUploadStream(request: Request, kind: GameFileKind): Promise<WrittenUpload> {
  if (isDemoReadOnly()) throw new AppError("DEMO_READ_ONLY", DEMO_READ_ONLY_MESSAGE);
  if (!request.body) throw new AppError("VALIDATION_ERROR", "Dosya içeriği boş.");
  const max = kind === "cover" || kind === "screenshot" ? GAME_FILE_LIMITS.imageBytes : GAME_FILE_LIMITS.zipBytes;
  const root = await ensureRoot();
  const temporaryPath = path.join(root, `${randomBytes(16).toString("hex")}.part`);
  const handle = await open(temporaryPath, "wx", 0o600);
  const reader = request.body.getReader();
  const hash = createHash("sha256");
  let size = 0;
  try {
    while (true) {
      if (request.signal.aborted) throw new AppError("CONFLICT", "Yükleme iptal edildi.");
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > max) throw new AppError("PAYLOAD_TOO_LARGE", `Dosya ${Math.floor(max / 1024 / 1024)} MB sınırını aşıyor.`);
      hash.update(value);
      await handle.writeFile(value);
    }
    if (size === 0) throw new AppError("VALIDATION_ERROR", "Dosya içeriği boş.");
    await handle.sync();
    return { temporaryPath, size, sha256: hash.digest("hex") };
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    await unlink(temporaryPath).catch(() => undefined);
    throw error;
  } finally {
    await handle.close();
  }
}

export async function validateUploadedSignature(filePath: string, kind: GameFileKind): Promise<string> {
  if (kind === "html5_zip" || kind === "download_zip") {
    const handle = await open(filePath, "r");
    const buffer = Buffer.alloc(4);
    const { bytesRead } = await handle.read(buffer, 0, 4, 0);
    await handle.close();
    const head = buffer.subarray(0, bytesRead);
    if (head.length < 4 || head[0] !== 0x50 || head[1] !== 0x4b || ![0x03, 0x05, 0x07].includes(head[2]) || ![0x04, 0x06, 0x08].includes(head[3]))
      throw new AppError("VALIDATION_ERROR", "Dosya geçerli bir ZIP imzası taşımıyor.");
    return "application/zip";
  }
  const bytes = await readFile(filePath);
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) return "image/png";
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 12 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  throw new AppError("VALIDATION_ERROR", "Yalnız PNG, JPEG veya WebP görseli kabul edilir.");
}

export async function promoteUpload(temporaryPath: string, extension: "zip" | "img"): Promise<{ storagePath: string; absolutePath: string }> {
  if (isDemoReadOnly()) throw new AppError("DEMO_READ_ONLY", DEMO_READ_ONLY_MESSAGE);
  const root = await ensureRoot();
  const name = `${randomBytes(16).toString("hex")}.${extension}`;
  const absolutePath = path.join(root, name);
  await rename(temporaryPath, absolutePath);
  await chmod(absolutePath, 0o600);
  return { storagePath: name, absolutePath };
}

export async function resolveStoredGameFile(storagePath: string): Promise<string> {
  if (!/^[a-f0-9]{32}\.(?:zip|img)$/.test(storagePath)) throw new AppError("NOT_FOUND", "Oyun dosyası bulunamadı.");
  const fullPath = path.resolve(await ensureRoot(), storagePath);
  const info = await lstat(fullPath).catch(() => null);
  if (!info?.isFile() || info.isSymbolicLink()) throw new AppError("NOT_FOUND", "Oyun dosyası bulunamadı.");
  return fullPath;
}

export async function removeStoredGameFile(storagePath: string): Promise<void> {
  if (isDemoReadOnly()) throw new AppError("DEMO_READ_ONLY", DEMO_READ_ONLY_MESSAGE);
  if (!/^[a-f0-9]{32}\.(?:zip|img)$/.test(storagePath)) return;
  const root = await ensureRoot();
  await unlink(path.join(root, storagePath)).catch(() => undefined);
}
