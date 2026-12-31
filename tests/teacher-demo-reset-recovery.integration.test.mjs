import assert from 'node:assert/strict';
import { mkdir, readdir, readFile, writeFile, access } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { Client } from 'pg';
import { cleanOrphanSnapshots, installSnapshot, prepareSnapshot, readPreparedSnapshot, recoverInterruptedReset, startSnapshotPreparation } from '../scripts/teacher-demo/reset.mjs';

const databaseUrl = process.env.DEMO_TEACHER_RECOVERY_DATABASE_URL;
const readOnlyDatabaseUrl = process.env.DEMO_TEACHER_RECOVERY_RO_DATABASE_URL;
const storageRoot = process.env.DEMO_TEACHER_RECOVERY_STORAGE_ROOT;
const shouldRun = Boolean(databaseUrl && readOnlyDatabaseUrl && storageRoot);

function configFor(connectionString) {
  const parsed = new URL(connectionString);
  const databaseName = decodeURIComponent(parsed.pathname.slice(1));
  return {
    databaseUrl: connectionString,
    databaseName,
    storageRoot,
    storage: {
      documents: path.join(storageRoot, 'documents'),
      games: path.join(storageRoot, 'games'),
      social: path.join(storageRoot, 'social'),
    },
    statePath: path.join(storageRoot, 'teacher-state.json'),
    projectRoot: process.cwd(),
  };
}

function quoteIdentifier(value) { return `"${value.replaceAll('"', '""')}"`; }

test('teacher reset recovers an interrupted database/folder rename and a failed preparation leaves the active copy untouched', {
  skip: !shouldRun ? 'temporary teacher DB, read-only DB role and teacher storage root are required.' : false,
}, async () => {
  const config = configFor(databaseUrl);
  const id = `${Date.now().toString(16).padStart(20, '0').slice(-20)}`;
  const stageDatabase = `gamejam_teacher_stage_${id}`;
  const oldDatabase = `gamejam_teacher_old_${id}`;
  const stageRoot = path.join(storageRoot, `reset-stage-${id}`);
  const adminUrl = new URL(databaseUrl);
  adminUrl.pathname = '/postgres';
  const source = new Client({ connectionString: databaseUrl });
  await source.connect();
  const before = await source.query("SELECT description FROM events WHERE slug='demo-basvuru-acik'");
  assert.equal(before.rowCount, 1);
  await source.end();

  const admin = new Client({ connectionString: adminUrl.toString() });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${quoteIdentifier(stageDatabase)} WITH TEMPLATE ${quoteIdentifier(config.databaseName)}`);
  await admin.end();

  const changed = new Client({ connectionString: databaseUrl });
  await changed.connect();
  await changed.query("UPDATE events SET description='SYNTHETIC-INTERRUPTED-OLD' WHERE slug='demo-basvuru-acik'");
  await changed.end();

  await mkdir(stageRoot, { mode: 0o700 });
  for (const [name, directory] of Object.entries(config.storage)) await mkdir(path.join(stageRoot, name), { mode: 0o700 });
  await writeFile(path.join(stageRoot, 'games', 'after-recovery.synthetic'), 'new clean copy');
  const journal = {
    id,
    stageDatabase,
    oldDatabase,
    stageRoot,
    stageStorage: Object.fromEntries(Object.entries(config.storage).map(([name]) => [name, path.join(stageRoot, name)])),
  };
  const renameClient = new Client({ connectionString: adminUrl.toString() });
  await renameClient.connect();
  await renameClient.query(`ALTER DATABASE ${quoteIdentifier(config.databaseName)} RENAME TO ${quoteIdentifier(oldDatabase)}`);
  await renameClient.end();
  await writeFile(path.join(storageRoot, 'teacher-reset-journal.json'), JSON.stringify(journal), { mode: 0o600 });

  assert.equal(await recoverInterruptedReset(config), true);
  const restored = new Client({ connectionString: databaseUrl });
  await restored.connect();
  const row = await restored.query("SELECT description FROM events WHERE slug='demo-basvuru-acik'");
  await restored.end();
  assert.equal(row.rows[0]?.description, before.rows[0]?.description);
  await access(path.join(config.storage.games, 'after-recovery.synthetic'));

  const verificationClient = new Client({ connectionString: databaseUrl });
  await verificationClient.connect();
  const active = await verificationClient.query('SELECT 1 FROM pg_database WHERE datname=$1', [config.databaseName]);
  const old = await verificationClient.query('SELECT 1 FROM pg_database WHERE datname=$1', [oldDatabase]);
  const stage = await verificationClient.query('SELECT 1 FROM pg_database WHERE datname=$1', [stageDatabase]);
  await verificationClient.end();
  assert.equal(active.rowCount, 1);
  assert.equal(old.rowCount, 0);
  assert.equal(stage.rowCount, 0);
  const entries = await readdir(storageRoot);
  assert.equal(entries.includes(`reset-stage-${id}`), false);
  assert.equal(entries.includes(`reset-backup-${id}`), false);
  assert.equal(entries.includes('teacher-reset-journal.json'), false);
  await cleanOrphanSnapshots(config);

  const readOnlyConfig = configFor(readOnlyDatabaseUrl);
  await assert.rejects(prepareSnapshot(readOnlyConfig), /permission denied|must be member|not have|CREATE DATABASE/i);
  const afterFailure = new Client({ connectionString: databaseUrl });
  await afterFailure.connect();
  const unchanged = await afterFailure.query("SELECT description FROM events WHERE slug='demo-basvuru-acik'");
  await afterFailure.end();
  assert.equal(unchanged.rows[0]?.description, before.rows[0]?.description);
  const cleanSnapshot = await prepareSnapshot(config);
  await installSnapshot(config, cleanSnapshot);

  const yesterdays = await prepareSnapshot(config);
  const preparedPath = path.join(storageRoot, 'teacher-reset-prepared.json');
  const marker = JSON.parse(await readFile(preparedPath, 'utf8'));
  await writeFile(preparedPath, JSON.stringify({ ...marker, createdAt: marker.createdAt - 24 * 60 * 60 * 1000 }));
  assert.equal(await readPreparedSnapshot(config), null, 'a copy seeded on another day has stale demo dates');
  await assert.rejects(installSnapshot(config, yesterdays), /bulunamadı/, 'a dropped copy must not count as a finished reset');
  const todays = await startSnapshotPreparation(config);
  assert.notEqual(todays.id, yesterdays.id);
  await installSnapshot(config, todays);
});
