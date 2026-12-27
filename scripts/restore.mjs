import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { assertRealDirectory, copyRestoredDirectories, databaseIsEmpty, isDirectoryEmpty, loadLocalEnv, logBackupContext, parseDatabaseUrl, runPg, storageDirectories, verifyBackup } from './backup-common.mjs';

async function main() {
  loadLocalEnv();
  const backupDirectory = path.resolve(process.argv[2] ?? '');
  if (!process.argv[2]) throw new Error('Kullanım: node scripts/restore.mjs <yedek-klasörü>');
  const manifest = await verifyBackup(backupDirectory);
  const targets = storageDirectories();
  for (const target of Object.values(targets)) {
    await assertRealDirectory(target);
    if (!await isDirectoryEmpty(target)) throw new Error('Tüm özel dosya klasörleri boş olmalı; hiçbir şey değiştirilmedi.');
  }
  const connectionString = process.env.DATABASE_URL;
  const db = parseDatabaseUrl(connectionString);
  logBackupContext('Geri yükleme başlıyor', db.database, targets);
  if (!await databaseIsEmpty(connectionString)) throw new Error('Hedef veritabanı boş olmalı; hiçbir şey değiştirilmedi.');
  runPg('pg_restore', [...db.args, '--no-owner', '--no-privileges', '--exit-on-error', '--single-transaction', path.join(backupDirectory, manifest.database)], db.env);
  await copyRestoredDirectories(backupDirectory, manifest, targets);
  console.info(`Geri yükleme tamamlandı: ${Object.keys(targets).length} özel klasör, ${manifest.files.length} dosya.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error('Geri yükleme başarısız:', error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
