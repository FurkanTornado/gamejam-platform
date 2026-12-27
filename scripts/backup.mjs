import { createHash } from 'node:crypto';
import { chmod, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { assertNoStorageOverlap, assertSafeBackupTarget, cleanupFailedBackup, hardenPermissions, loadLocalEnv, logBackupContext, parseDatabaseUrl, runPg, snapshotStorage, storageDirectories } from './backup-common.mjs';

async function main() {
  loadLocalEnv();
  const suppliedTarget = process.argv[2];
  const timestamp = new Date().toISOString().replaceAll(':', '-').replaceAll('.', '-');
  const target = await assertSafeBackupTarget(suppliedTarget ?? path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '.local-backups', `gamejam-${timestamp}`));
  const directories = storageDirectories();
  assertNoStorageOverlap(target, directories);
  const db = parseDatabaseUrl();
  logBackupContext('Yedekleme başlıyor', db.database, directories);
  await mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
  await mkdir(target, { mode: 0o700 });
  await chmod(target, 0o700);
  try {
    const databaseFile = 'database.dump';
    runPg('pg_dump', [...db.args, '--format=custom', '--no-owner', '--no-privileges', '--file', path.join(target, databaseFile)], db.env);
    const databaseBytes = await (await import('node:fs/promises')).readFile(path.join(target, databaseFile));
    const files = await snapshotStorage(directories, target);
    const manifest = {
      version: 1,
      createdAt: new Date().toISOString(),
      database: databaseFile,
      databaseSha256: createHash('sha256').update(databaseBytes).digest('hex'),
      directories: Object.fromEntries(Object.keys(directories).map((name) => [name, name])),
      files,
    };
    await writeFile(path.join(target, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
    await hardenPermissions(target);
    console.info(`Yedek tamamlandı: ${target} (${files.length} dosya).`);
  } catch (error) {
    await cleanupFailedBackup(target);
    throw error;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error('Yedekleme başarısız:', error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
