import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { chmod, lstat, mkdir, readdir, readFile, realpath, rm, cp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from 'dotenv';

const root = fileURLToPath(new URL('../', import.meta.url));

export function loadLocalEnv() {
  config({ path: '.env.local', override: false, quiet: true });
}

export function logBackupContext(label, databaseName, directories) {
  console.info(`${label} — veritabanı: ${databaseName}`);
  console.info(
    `Özel klasörler: documents=${directories.documents}, games=${directories.games}, social=${directories.social}`,
  );
}

export function storageDirectories() {
  return {
    documents: process.env.PRIVATE_DOCUMENT_STORAGE_DIR?.trim()
      ? path.resolve(process.env.PRIVATE_DOCUMENT_STORAGE_DIR)
      : path.join(os.tmpdir(), 'gamejam-platform-private-storage'),
    games: process.env.GAME_STORAGE_DIR?.trim()
      ? path.resolve(process.env.GAME_STORAGE_DIR)
      : path.join(root, '.local-private-storage/games'),
    social: process.env.SOCIAL_STORAGE_DIR?.trim()
      ? path.resolve(process.env.SOCIAL_STORAGE_DIR)
      : path.join(root, '.local-private-storage/social'),
  };
}

export function parseDatabaseUrl(value = process.env.DATABASE_URL) {
  if (!value) throw new Error('DATABASE_URL ayarlanmalı.');
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error('DATABASE_URL geçerli bir PostgreSQL adresi olmalı.');
  }
  if (!['postgres:', 'postgresql:'].includes(url.protocol)) throw new Error('DATABASE_URL PostgreSQL adresi olmalı.');
  const database = decodeURIComponent(url.pathname.replace(/^\//, ''));
  if (!database) throw new Error('DATABASE_URL veritabanı adını içermeli.');
  return {
    database,
    args: ['--host', url.hostname || 'localhost', '--port', url.port || '5432', '--username', decodeURIComponent(url.username), '--dbname', database],
    env: {
      PGPASSWORD: decodeURIComponent(url.password),
      ...(url.searchParams.has('sslmode') ? { PGSSLMODE: url.searchParams.get('sslmode') } : {}),
    },
  };
}

export function runPg(program, args, env, stdio = 'inherit') {
  const candidates = [
    `/opt/homebrew/opt/postgresql@18/bin/${program}`,
    `/usr/local/opt/postgresql@18/bin/${program}`,
  ];
  let selected = program;
  for (const candidate of candidates) {
    try {
      execFileSync(candidate, ['--version'], { stdio: 'ignore' });
      selected = candidate;
      break;
    } catch {
      // Use the system PATH if the Homebrew PostgreSQL 18 path is unavailable.
    }
  }
  execFileSync(selected, args, { cwd: root, env: { ...process.env, ...env }, stdio });
}

export async function assertSafeBackupTarget(target) {
  const absolute = path.resolve(target);
  const rootReal = await realpath(root);
  const relative = path.relative(rootReal, absolute);
  if (relative === '' || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) return absolute;
  try {
    execFileSync('git', ['check-ignore', '--no-index', '--quiet', '--', relative], { cwd: rootReal, stdio: 'ignore' });
  } catch {
    throw new Error('Yedek hedefi depo içinde ve Git tarafından yok sayılmıyor. .local-backups/ gibi yok sayılan bir hedef seçin.');
  }
  return absolute;
}

export function assertNoStorageOverlap(target, directories) {
  for (const directory of Object.values(directories)) {
    const source = path.resolve(directory);
    const sourceToTarget = path.relative(source, target);
    const targetToSource = path.relative(target, source);
    const targetInsideSource = sourceToTarget === '' || (!sourceToTarget.startsWith('..') && !path.isAbsolute(sourceToTarget));
    const sourceInsideTarget = targetToSource === '' || (!targetToSource.startsWith('..') && !path.isAbsolute(targetToSource));
    if (targetInsideSource || sourceInsideTarget) throw new Error('Yedek hedefi özel dosya klasörleriyle çakışamaz.');
  }
}

export async function assertRealDirectory(directory, create = false) {
  if (create) await mkdir(directory, { recursive: true, mode: 0o700 });
  const info = await lstat(directory).catch((error) => error.code === 'ENOENT' ? null : Promise.reject(error));
  if (!info) return false;
  if (!info.isDirectory() || info.isSymbolicLink()) throw new Error(`Güvenli klasör değil: ${directory}`);
  if (create) await chmod(directory, 0o700);
  return true;
}

export async function isDirectoryEmpty(directory) {
  if (!(await assertRealDirectory(directory))) return true;
  return (await readdir(directory)).length === 0;
}

async function listTree(directory, relative = '') {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const child = path.join(directory, entry.name);
    const childRelative = relative ? `${relative}/${entry.name}` : entry.name;
    if (entry.isSymbolicLink()) throw new Error(`Yedek kaynağında sembolik bağlantı desteklenmiyor: ${childRelative}`);
    if (entry.isDirectory()) {
      files.push(...await listTree(child, childRelative));
    } else if (entry.isFile()) {
      const bytes = await readFile(child);
      files.push({ path: childRelative, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });
    } else {
      throw new Error(`Yedek kaynağında normal dosya olmayan kayıt var: ${childRelative}`);
    }
  }
  return files;
}

export async function snapshotStorage(sourceDirectories, destination) {
  const manifestFiles = [];
  for (const [name, source] of Object.entries(sourceDirectories)) {
    await assertRealDirectory(source, true);
    const sourceReal = await realpath(source);
    const target = path.join(destination, name);
    await mkdir(target, { mode: 0o700 });
    for (const entry of await readdir(sourceReal, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) throw new Error(`${name} klasöründe sembolik bağlantı desteklenmiyor.`);
      await cp(path.join(sourceReal, entry.name), path.join(target, entry.name), { recursive: true, errorOnExist: true, force: false });
    }
    manifestFiles.push(...(await listTree(target)).map((file) => ({ directory: name, ...file })));
  }
  return manifestFiles;
}

export async function hardenPermissions(directory) {
  await chmod(directory, 0o700);
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const child = path.join(directory, entry.name);
    if (entry.isSymbolicLink()) throw new Error(`Yedekte sembolik bağlantı desteklenmiyor: ${entry.name}`);
    if (entry.isDirectory()) await hardenPermissions(child);
    else if (entry.isFile()) await chmod(child, 0o600);
  }
}

export async function verifyBackup(backupDirectory) {
  const info = await lstat(backupDirectory);
  if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('Yedek hedefi güvenli bir klasör olmalı.');
  const manifestPath = path.join(backupDirectory, 'manifest.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  if (manifest.version !== 1 || !Array.isArray(manifest.files) || !manifest.directories || manifest.database !== 'database.dump') {
    throw new Error('Yedek manifesti tanınmıyor.');
  }
  const directoryNames = Object.keys(manifest.directories).sort();
  if (directoryNames.join(',') !== 'documents,games,social' || directoryNames.some((name) => manifest.directories[name] !== name)) {
    throw new Error('Yedekteki özel klasör listesi geçersiz.');
  }
  const expected = new Set(['manifest.json', manifest.database]);
  const actual = await listTree(backupDirectory);
  const actualPaths = new Set(actual.map((file) => file.path));
  for (const name of Object.keys(manifest.directories)) {
    const directoryInfo = await lstat(path.join(backupDirectory, name)).catch((error) => error.code === 'ENOENT' ? null : Promise.reject(error));
    if (!directoryInfo?.isDirectory() || directoryInfo.isSymbolicLink()) throw new Error(`Yedekte klasör eksik veya güvenli değil: ${name}`);
    expected.add(name);
    for (const file of manifest.files.filter((item) => item.directory === name)) expected.add(`${name}/${file.path}`);
  }
  for (const file of actual) {
    if (file.path.endsWith('/manifest.json') || file.path === 'manifest.json') continue;
    if (!expected.has(file.path)) throw new Error(`Yedekte manifestte olmayan dosya var: ${file.path}`);
  }
  if (!actualPaths.has(manifest.database)) throw new Error('Veritabanı dökümü eksik.');
  for (const file of manifest.files) {
    if (!directoryNames.includes(file.directory) || typeof file.path !== 'string' || !file.path || path.posix.isAbsolute(file.path)
      || file.path.split('/').some((part) => !part || part === '.' || part === '..')) {
      throw new Error('Yedekteki dosya yolu geçersiz.');
    }
    const backupPath = path.join(backupDirectory, file.directory, file.path);
    const containedPath = path.resolve(backupPath);
    const allowedRoot = path.resolve(backupDirectory, file.directory);
    const relative = path.relative(allowedRoot, containedPath);
    if (relative.startsWith(`..${path.sep}`) || relative === '..' || path.isAbsolute(relative)) throw new Error('Yedekte depo dışı dosya yolu var.');
    const bytes = await readFile(backupPath);
    if (bytes.length !== file.bytes || createHash('sha256').update(bytes).digest('hex') !== file.sha256) {
      throw new Error(`Yedek dosyası özeti uyuşmuyor: ${file.directory}/${file.path}`);
    }
  }
  const dump = await readFile(path.join(backupDirectory, manifest.database));
  if (createHash('sha256').update(dump).digest('hex') !== manifest.databaseSha256) {
    throw new Error('Veritabanı dökümü özeti uyuşmuyor.');
  }
  return manifest;
}

export async function copyRestoredDirectories(backupDirectory, manifest, targets) {
  const staging = await import('node:fs/promises').then(({ mkdtemp }) => mkdtemp(path.join(os.tmpdir(), 'gamejam-restore-')));
  try {
    for (const [name, target] of Object.entries(targets)) {
      await mkdir(path.join(staging, name), { mode: 0o700 });
      const source = path.join(backupDirectory, name);
      for (const entry of await readdir(source, { withFileTypes: true })) {
        await cp(path.join(source, entry.name), path.join(staging, name, entry.name), { recursive: true, errorOnExist: true, force: false });
      }
      await assertRealDirectory(target, true);
      if (!await isDirectoryEmpty(target)) throw new Error(`${name} hedef klasörü boş olmalı: ${target}`);
    }
    for (const [name, target] of Object.entries(targets)) {
      const staged = path.join(staging, name);
      for (const entry of await readdir(staged, { withFileTypes: true })) {
        await cp(path.join(staged, entry.name), path.join(target, entry.name), { recursive: true, errorOnExist: true, force: false });
      }
      await hardenPermissions(target);
    }
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

export async function databaseIsEmpty(connectionString) {
  const { Client } = await import('pg');
  const client = new Client({ connectionString });
  await client.connect();
  try {
    const result = await client.query(
      `SELECT 1
       WHERE EXISTS (
         SELECT 1 FROM pg_namespace n
         WHERE n.nspname NOT IN ('pg_catalog', 'information_schema', 'public')
           AND n.nspname NOT LIKE 'pg_toast%'
           AND n.nspname NOT LIKE 'pg_temp_%'
       ) OR EXISTS (
         SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'm', 'S', 'f')
       ) OR EXISTS (
         SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
         WHERE n.nspname = 'public'
       ) OR EXISTS (
         SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
         WHERE n.nspname = 'public' AND t.typtype IN ('c', 'd', 'e', 'r') AND t.typname NOT LIKE '\\_%'
       )`,
    );
    return result.rowCount === 0;
  } finally {
    await client.end();
  }
}

export async function cleanupFailedBackup(directory) {
  await rm(directory, { recursive: true, force: true });
}
