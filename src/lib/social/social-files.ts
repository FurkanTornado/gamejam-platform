import { createHash, randomBytes } from 'node:crypto';
import { chmod, lstat, mkdir, open, readFile, realpath, rename, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { AppError } from '@/lib/errors/app-error';
import { DEMO_READ_ONLY_MESSAGE, isDemoReadOnly } from '@/lib/demo/read-only.mjs';
import { detectImageMime, validateAndStripImageMetadata, type StrippedImageResult } from './image-metadata';
import { scanSocialFile, type SocialScanResult } from './social-scanner';

export const SOCIAL_FILE_LIMITS = Object.freeze({
  imageBytes: 5 * 1024 * 1024,
  maxPhotosPerPost: 6,
  /** Uploaded but not yet used files a person may keep per event and purpose. */
  maxUnsharedPerUser: 12,
});

const PROTECTED_DIRS = ['public', '.git', 'src', 'project_context'] as const;

function inside(parent: string, child: string): boolean {
  const relative = path.relative(parent, child);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

export function resolveSocialStorageRoot(): string {
  const configured = process.env.SOCIAL_STORAGE_DIR?.trim();
  const cwd = path.resolve(process.cwd());
  const root = configured
    ? path.resolve(configured)
    : path.resolve(cwd, '.local-private-storage/social');
  if (root === cwd) {
    throw new AppError('INTERNAL', 'Sosyal dosya deposu depo kökü olamaz.');
  }
  for (const part of PROTECTED_DIRS) {
    if (inside(path.resolve(cwd, part), root)) {
      throw new AppError('INTERNAL', 'Sosyal dosya deposu korunan bir klasörün içinde olamaz.');
    }
  }
  return root;
}

async function ensureRoot(): Promise<string> {
  const root = resolveSocialStorageRoot();
  const readOnly = isDemoReadOnly();
  if (!readOnly) await mkdir(root, { recursive: true, mode: 0o700 });
  const info = await lstat(root).catch(() => null);
  if (!info) throw new AppError('NOT_FOUND', 'Sosyal dosya deposu bulunamadı.');
  if (!info.isDirectory() || info.isSymbolicLink()) {
    throw new AppError('INTERNAL', 'Sosyal dosya deposu güvenli bir klasör olmalıdır.');
  }
  if (!readOnly) await chmod(root, 0o700);
  const real = await realpath(root);
  const cwdReal = await realpath(process.cwd());
  for (const part of PROTECTED_DIRS) {
    if (inside(path.resolve(cwdReal, part), real)) {
      throw new AppError('INTERNAL', 'Sosyal dosya deposu korunan bir klasörün içinde olamaz.');
    }
  }
  return real;
}

export type SocialUploadWriteResult = {
  temporaryPath: string;
  size: number;
};

/**
 * Streams an uploaded image to quarantine (.part file) without holding any DB connection.
 * Enforces 5 MB ceiling and cleans up on abort, error, or size overflow.
 */
export async function writeSocialUploadStream(request: Request): Promise<SocialUploadWriteResult> {
  if (isDemoReadOnly()) throw new AppError('DEMO_READ_ONLY', DEMO_READ_ONLY_MESSAGE);
  if (!request.body) {
    throw new AppError('VALIDATION_ERROR', 'Dosya içeriği boş.');
  }
  const declaredLen = request.headers.get('content-length');
  if (declaredLen && /^\d+$/.test(declaredLen)) {
    if (Number(declaredLen) > SOCIAL_FILE_LIMITS.imageBytes) {
      throw new AppError('PAYLOAD_TOO_LARGE', 'Görsel 5 MB sınırını aşıyor.');
    }
  }

  const root = await ensureRoot();
  const temporaryPath = path.join(root, `${randomBytes(16).toString('hex')}.part`);
  const handle = await open(temporaryPath, 'wx', 0o600);
  const reader = request.body.getReader();
  let size = 0;

  try {
    while (true) {
      if (request.signal.aborted) {
        throw new AppError('CONFLICT', 'Yükleme iptal edildi.');
      }
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > SOCIAL_FILE_LIMITS.imageBytes) {
        throw new AppError('PAYLOAD_TOO_LARGE', 'Görsel 5 MB sınırını aşıyor.');
      }
      await handle.writeFile(value);
    }
    if (size === 0) {
      throw new AppError('VALIDATION_ERROR', 'Dosya içeriği boş.');
    }
    await handle.sync();
    return { temporaryPath, size };
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    await unlink(temporaryPath).catch(() => undefined);
    throw error;
  } finally {
    await handle.close();
  }
}

export type ProcessedSocialImage = {
  storagePath: string;
  mime: StrippedImageResult['mime'];
  size: number;
  sha256: string;
  width: number | null;
  height: number | null;
  scan: SocialScanResult;
};

/**
 * Validates signature, scans raw quarantined bytes (fail-closed!), strips metadata
 * while preserving upright orientation, and promotes clean files as <32-hex>.img.
 * Rejected, errored, or invalid files are deleted immediately and never remain on disk.
 */
export async function processAndStoreSocialUpload(
  temporaryPath: string,
): Promise<ProcessedSocialImage> {
  if (isDemoReadOnly()) throw new AppError('DEMO_READ_ONLY', DEMO_READ_ONLY_MESSAGE);
  try {
    const rawBytes = await readFile(temporaryPath);
    const detected = detectImageMime(rawBytes);
    if (!detected) {
      throw new AppError('VALIDATION_ERROR', 'Yalnız PNG, JPEG veya WebP görseli kabul edilir.');
    }

    // Scan BEFORE stripping so markers inside raw metadata chunks are also detected.
    const scan = await scanSocialFile(temporaryPath);
    if (scan.verdict !== 'clean') {
      throw new AppError(
        scan.verdict === 'rejected' ? 'VALIDATION_ERROR' : 'FORBIDDEN',
        scan.detail,
      );
    }

    const stripped = validateAndStripImageMetadata(rawBytes);
    if (stripped.bytes.length === 0 || stripped.bytes.length > SOCIAL_FILE_LIMITS.imageBytes) {
      throw new AppError('VALIDATION_ERROR', 'Görsel işlenirken boyut sınırı aşıldı.');
    }

    const root = await ensureRoot();
    const name = `${randomBytes(16).toString('hex')}.img`;
    const finalPath = path.join(root, name);
    await writeFile(temporaryPath, stripped.bytes, { mode: 0o600 });
    await rename(temporaryPath, finalPath);
    await chmod(finalPath, 0o600);

    const sha256 = createHash('sha256').update(stripped.bytes).digest('hex');
    return {
      storagePath: name,
      mime: stripped.mime,
      size: stripped.bytes.length,
      sha256,
      width: stripped.width,
      height: stripped.height,
      scan,
    };
  } catch (error) {
    await unlink(temporaryPath).catch(() => undefined);
    throw error;
  }
}

export async function resolveStoredSocialFile(storagePath: string): Promise<string> {
  if (!/^[a-f0-9]{32}\.img$/.test(storagePath)) {
    throw new AppError('NOT_FOUND', 'Görsel bulunamadı.');
  }
  const fullPath = path.resolve(await ensureRoot(), storagePath);
  const info = await lstat(fullPath).catch(() => null);
  if (!info?.isFile() || info.isSymbolicLink()) {
    throw new AppError('NOT_FOUND', 'Görsel bulunamadı.');
  }
  return fullPath;
}

export async function removeStoredSocialFile(storagePath: string): Promise<void> {
  if (isDemoReadOnly()) throw new AppError('DEMO_READ_ONLY', DEMO_READ_ONLY_MESSAGE);
  if (!/^[a-f0-9]{32}\.img$/.test(storagePath)) return;
  const root = await ensureRoot().catch(() => null);
  if (!root) return;
  await unlink(path.join(root, storagePath)).catch(() => undefined);
}

export function sanitizeDisplayFilename(value: string | null): string {
  const cleaned = Array.from((value ?? '').replace(/[\u0000-\u001f\u007f-\u009f"\\/;]/g, '_').trim())
    .slice(0, 180)
    .join('');
  return cleaned || 'gorsel.img';
}
