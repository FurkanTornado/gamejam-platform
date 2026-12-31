import { lstat, mkdir, open, rename, unlink, writeFile } from 'node:fs/promises';
import { constants as fsConstants } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AppError } from '@/lib/errors/app-error';
import { DEMO_READ_ONLY_MESSAGE, isDemoReadOnly } from '@/lib/demo/read-only.mjs';

const SAFE_NAME_PATTERN = /^[a-f0-9]{32}\.pdf$/;
const SAFE_CLEAN_REL_PATH_PATTERN = /^clean\/[a-f0-9]{32}\.pdf$/;
const SAFE_ANY_REL_PATH_PATTERN = /^(quarantine|clean)\/[a-f0-9]{32}\.pdf$/;

function isPathInside(parentPath: string, candidatePath: string): boolean {
  const relative = path.relative(parentPath, candidatePath);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

/**
 * Resolves the private local document storage directory.
 * Always rejects paths inside public/, .git/, src/, or the repository root itself.
 */
export function resolvePrivateStorageRoot(): string {
  const configured = process.env.PRIVATE_DOCUMENT_STORAGE_DIR?.trim();
  const rootPath = configured
    ? path.resolve(configured)
    : path.resolve(os.tmpdir(), 'gamejam-platform-private-storage');

  const cwd = path.resolve(process.cwd());
  const forbiddenRoots = [
    path.resolve(cwd, 'public'),
    path.resolve(cwd, '.git'),
    path.resolve(cwd, 'src'),
    path.resolve(cwd, 'project_context'),
  ];

  if (rootPath === cwd) {
    throw new AppError(
      'INTERNAL',
      'Özel belge depolama dizini doğrudan depo kökü olarak yapılandırılamaz.',
    );
  }

  for (const forbidden of forbiddenRoots) {
    if (isPathInside(forbidden, rootPath)) {
      throw new AppError(
        'INTERNAL',
        'Özel belge depolama dizini public/, .git/ veya kaynak dizinleri içinde olamaz.',
      );
    }
  }

  return rootPath;
}

function resolveScopedPath(storageRoot: string, relativePath: string): string {
  if (!SAFE_ANY_REL_PATH_PATTERN.test(relativePath)) {
    throw new AppError('VALIDATION_ERROR', 'Geçersiz özel belge depolama yolu.');
  }
  const fullPath = path.resolve(storageRoot, relativePath);
  if (!isPathInside(storageRoot, fullPath)) {
    throw new AppError('FORBIDDEN', 'Özel belge depolama sınırı dışına erişim engellendi.');
  }
  return fullPath;
}

async function ensurePrivateDirectory(dirPath: string): Promise<void> {
  await mkdir(dirPath, { recursive: true, mode: 0o700 });
  const stat = await lstat(dirPath);
  if (stat.isSymbolicLink() || !stat.isDirectory()) {
    throw new AppError('INTERNAL', 'Özel belge dizini geçerli bir yerel klasör olmalıdır.');
  }
}

export async function writeQuarantineDocumentFile(
  safeStorageName: string,
  content: Buffer,
): Promise<{ storageRelativePath: string }> {
  if (isDemoReadOnly()) throw new AppError('DEMO_READ_ONLY', DEMO_READ_ONLY_MESSAGE);
  if (!SAFE_NAME_PATTERN.test(safeStorageName)) {
    throw new AppError('VALIDATION_ERROR', 'Geçersiz güvenli belge adı.');
  }

  const storageRoot = resolvePrivateStorageRoot();
  await ensurePrivateDirectory(storageRoot);
  const quarantineDir = path.join(storageRoot, 'quarantine');
  await ensurePrivateDirectory(quarantineDir);

  const storageRelativePath = `quarantine/${safeStorageName}`;
  const targetPath = resolveScopedPath(storageRoot, storageRelativePath);
  await writeFile(targetPath, content, { mode: 0o600, flag: 'wx' });

  return { storageRelativePath };
}

export async function promoteQuarantineDocumentToClean(
  safeStorageName: string,
): Promise<{ storageRelativePath: string }> {
  if (isDemoReadOnly()) throw new AppError('DEMO_READ_ONLY', DEMO_READ_ONLY_MESSAGE);
  if (!SAFE_NAME_PATTERN.test(safeStorageName)) {
    throw new AppError('VALIDATION_ERROR', 'Geçersiz güvenli belge adı.');
  }

  const storageRoot = resolvePrivateStorageRoot();
  const cleanDir = path.join(storageRoot, 'clean');
  await ensurePrivateDirectory(cleanDir);

  const sourcePath = resolveScopedPath(storageRoot, `quarantine/${safeStorageName}`);
  const nextRelativePath = `clean/${safeStorageName}`;
  const destinationPath = resolveScopedPath(storageRoot, nextRelativePath);

  const sourceStat = await lstat(sourcePath);
  if (sourceStat.isSymbolicLink() || !sourceStat.isFile()) {
    throw new AppError('INTERNAL', 'Karantina belgesi geçerli bir normal dosya değil.');
  }

  await rename(sourcePath, destinationPath);
  return { storageRelativePath: nextRelativePath };
}

export async function restoreCleanDocumentToQuarantine(safeStorageName: string): Promise<void> {
  if (isDemoReadOnly()) throw new AppError('DEMO_READ_ONLY', DEMO_READ_ONLY_MESSAGE);
  if (!SAFE_NAME_PATTERN.test(safeStorageName)) {
    throw new AppError('VALIDATION_ERROR', 'Geçersiz güvenli belge adı.');
  }
  const root = resolvePrivateStorageRoot();
  await rename(
    resolveScopedPath(root, `clean/${safeStorageName}`),
    resolveScopedPath(root, `quarantine/${safeStorageName}`),
  );
}

export async function readCleanPrivateDocumentFile(storageRelativePath: string): Promise<Buffer> {
  if (!SAFE_CLEAN_REL_PATH_PATTERN.test(storageRelativePath)) {
    throw new AppError('FORBIDDEN', 'Yalnızca temiz tarama alanındaki özel belgeler okunabilir.');
  }

  const storageRoot = resolvePrivateStorageRoot();
  const targetPath = resolveScopedPath(storageRoot, storageRelativePath);

  const noFollowFlag = typeof fsConstants.O_NOFOLLOW === 'number' ? fsConstants.O_NOFOLLOW : 0;
  const handle = await open(targetPath, fsConstants.O_RDONLY | noFollowFlag);
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) {
      throw new AppError('FORBIDDEN', 'İstenen özel belge okunabilir bir dosya değildir.');
    }
    return await handle.readFile();
  } finally {
    await handle.close();
  }
}

export async function removePrivateDocumentFile(storageRelativePath: string): Promise<void> {
  if (isDemoReadOnly()) throw new AppError('DEMO_READ_ONLY', DEMO_READ_ONLY_MESSAGE);
  if (!SAFE_ANY_REL_PATH_PATTERN.test(storageRelativePath)) {
    return;
  }

  const storageRoot = resolvePrivateStorageRoot();
  const targetPath = resolveScopedPath(storageRoot, storageRelativePath);
  try {
    const stat = await lstat(targetPath);
    if (stat.isFile() && !stat.isSymbolicLink()) {
      await unlink(targetPath);
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') {
      throw error;
    }
  }
}
