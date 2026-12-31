import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { chmod, lstat, mkdir, open, readFile, readdir, rename, rm, unlink } from 'node:fs/promises';
import path from 'node:path';
import { Client } from 'pg';
import { generatedName } from './config.mjs';
import { assertGeneratedDatabaseName } from './config-policy.mjs';
import { istanbulDate } from './schedule.mjs';

const PREPARED_FILE = 'teacher-reset-prepared.json';
const JOURNAL_FILE = 'teacher-reset-journal.json';
const SNAPSHOT_VERSION = 2;
const seedProcesses = new Set();

function id20() { return randomBytes(10).toString('hex'); }
function quoteIdentifier(value) { return `"${value.replaceAll('"', '""')}"`; }
function connectionFor(url, databaseName) {
  const parsed = new URL(url);
  parsed.pathname = `/${databaseName}`;
  return parsed.toString();
}
function assertGeneratedId(value) {
  if (!/^[a-f0-9]{20}$/.test(value)) throw new Error('Sıfırlama kimliği geçersiz.');
}
function safeChild(root, child) {
  const resolved = path.resolve(root, child);
  if (path.dirname(resolved) !== path.resolve(root)) throw new Error('Sıfırlama klasörü ayarlanan kökün dışında.');
  return resolved;
}

async function writePrivateJson(config, fileName, value) {
  const target = safeChild(config.storageRoot, fileName);
  const existing = await lstat(target).catch(() => null);
  if (existing && (!existing.isFile() || existing.isSymbolicLink())) throw new Error(`Sıfırlama durumu dosyası güvenli değil: ${fileName}`);
  const temporary = safeChild(config.storageRoot, `${fileName}.${id20()}.tmp`);
  let handle;
  try {
    handle = await open(temporary, 'wx', 0o600);
    await handle.writeFile(JSON.stringify(value));
    await handle.sync();
    await handle.close();
    handle = undefined;
    await rename(temporary, target);
  } catch (error) {
    await handle?.close().catch(() => undefined);
    await unlink(temporary).catch(() => undefined);
    throw error;
  }
}

async function withAdmin(config, action) {
  const admin = new Client({ connectionString: connectionFor(config.databaseUrl, 'postgres') });
  await admin.connect();
  try { return await action(admin); } finally { await admin.end(); }
}

async function databaseExists(config, name) {
  return withAdmin(config, async (client) => {
    const result = await client.query('SELECT 1 FROM pg_database WHERE datname=$1', [name]);
    return result.rowCount > 0;
  });
}

async function runSeedStep(config, snapshot, script) {
  const stageUrl = connectionFor(config.databaseUrl, snapshot.databaseName);
  const env = {
    ...process.env,
    DATABASE_URL: stageUrl,
    DEMO_TEACHER_MODE: 'true',
    DEMO_READ_ONLY: 'false',
    DEMO_LOGIN_ENABLED: 'true',
    DOCUMENT_SCANNER_ADAPTER: 'synthetic_dev',
    GAME_SCANNER_ADAPTER: 'synthetic_dev',
    SOCIAL_SCANNER_ADAPTER: 'synthetic_dev',
    PRIVATE_DOCUMENT_STORAGE_DIR: snapshot.stageStorage.documents,
    GAME_STORAGE_DIR: snapshot.stageStorage.games,
    SOCIAL_STORAGE_DIR: snapshot.stageStorage.social,
  };
  const child = spawn(process.execPath, [path.join(config.projectRoot, script)], {
    cwd: config.projectRoot,
    env,
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  seedProcesses.add(child);
  child.once('exit', () => seedProcesses.delete(child));
  const code = await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', (exitCode, signal) => resolve(signal ? 1 : exitCode ?? 1));
  });
  if (code !== 0) throw new Error(`${script} başarısız oldu (kod ${code}).`);
}

export async function publishTeacherVoteStarter(config, snapshot) {
  const client = new Client({ connectionString: connectionFor(config.databaseUrl, snapshot.databaseName) });
  await client.connect();
  try {
    await client.query('BEGIN');
    const game = await client.query(
      `SELECT e.id::text AS "eventId", g.id::text AS "gameId", g.pinned_version_id::text AS "versionId",
              g.published_version_id::text AS "publishedVersionId"
       FROM events e JOIN event_games g ON g.event_id=e.id
       WHERE e.slug='demo-yarismasi-suruyor' AND g.slug='demo-yarisma-gece-pusulasi' AND NOT g.is_demo
       FOR UPDATE OF g`,
    );
    const starter = game.rows[0];
    if (!starter?.versionId) throw new Error('Hoca demosu için hazır oy pusulası verisi bulunamadı.');
    if (!starter.publishedVersionId) {
      await client.query(
        `UPDATE event_games SET published_version_id=$3::bigint, published_at=clock_timestamp(), updated_at=clock_timestamp()
         WHERE event_id=$1::bigint AND id=$2::bigint`,
        [starter.eventId, starter.gameId, starter.versionId],
      );
      await client.query(
        `INSERT INTO event_game_publication_history(event_id,game_id,version_id,action,actor_user_id,reason)
         VALUES($1::bigint,$2::bigint,$3::bigint,'published','demo-account-organizer','Hoca demosu oy akışı başlangıç verisi')`,
        [starter.eventId, starter.gameId, starter.versionId],
      );
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    await client.end();
  }
}

async function validateRoot(config) {
  await mkdir(config.storageRoot, { recursive: true, mode: 0o700 });
  const info = await lstat(config.storageRoot);
  if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('DEMO_TEACHER_STORAGE_ROOT gerçek bir klasör olmalıdır.');
  await chmod(config.storageRoot, 0o700);
  const repository = path.resolve(config.projectRoot);
  const relative = path.relative(repository, config.storageRoot);
  if (relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative))) {
    throw new Error('DEMO_TEACHER_STORAGE_ROOT depo klasörünün dışında olmalıdır.');
  }
  const stateInfo = await lstat(config.statePath).catch(() => null);
  if (stateInfo && (!stateInfo.isFile() || stateInfo.isSymbolicLink())) throw new Error('DEMO_TEACHER_STATE_PATH normal bir dosya olmalıdır.');
}

export async function prepareSnapshot(config) {
  await validateRoot(config);
  const seededAt = Date.now();
  const id = id20();
  const databaseName = generatedName('stage', id);
  const stageRoot = safeChild(config.storageRoot, `reset-stage-${id}`);
  const stageStorage = {
    documents: path.join(stageRoot, 'documents'),
    games: path.join(stageRoot, 'games'),
    social: path.join(stageRoot, 'social'),
  };
  const snapshot = { id, databaseName, stageRoot, stageStorage, seededAt };
  try {
    await mkdir(stageRoot, { mode: 0o700 });
    await Promise.all(Object.values(stageStorage).map((folder) => mkdir(folder, { mode: 0o700 })));
    await withAdmin(config, async (client) => {
      await client.query(`CREATE DATABASE ${quoteIdentifier(databaseName)}`);
    });
    await runSeedStep(config, snapshot, 'scripts/migrate.mjs');
    await runSeedStep(config, snapshot, 'scripts/seed.mjs');
    await runSeedStep(config, snapshot, 'scripts/seed-demo.mjs');
    await publishTeacherVoteStarter(config, snapshot);
    const marker = { version: SNAPSHOT_VERSION, id, databaseName, stageRoot, createdAt: seededAt };
    await writePrivateJson(config, PREPARED_FILE, marker);
    return snapshot;
  } catch (error) {
    await dropGeneratedDatabase(config, databaseName).catch(() => undefined);
    await rm(stageRoot, { recursive: true, force: true }).catch(() => undefined);
    throw error;
  }
}

export async function readPreparedSnapshot(config) {
  await validateRoot(config);
  const preparedPath = path.join(config.storageRoot, PREPARED_FILE);
  const preparedInfo = await lstat(preparedPath).catch(() => null);
  if (!preparedInfo) return null;
  if (!preparedInfo.isFile() || preparedInfo.isSymbolicLink()) throw new Error('Hazır sıfırlama kopyası güvenli bir dosya değil.');
  let marker;
  try { marker = JSON.parse(await readFile(preparedPath, 'utf8')); } catch { return null; }
  if (!marker || !/^[a-f0-9]{20}$/.test(marker.id) || marker.databaseName !== generatedName('stage', marker.id)) return null;
  const stageRoot = safeChild(config.storageRoot, `reset-stage-${marker.id}`);
  const stageStorage = { documents: path.join(stageRoot, 'documents'), games: path.join(stageRoot, 'games'), social: path.join(stageRoot, 'social') };
  if (!(await databaseExists(config, marker.databaseName))) return null;
  // Demo tarihleri kurulduğu güne göredir; dünden kalan kopya kullanılmaz.
  if (marker.version !== SNAPSHOT_VERSION || !Number.isFinite(marker.createdAt) || istanbulDate(marker.createdAt) !== istanbulDate()) {
    await dropGeneratedDatabase(config, marker.databaseName);
    await rm(stageRoot, { recursive: true, force: true });
    await rm(preparedPath, { force: true });
    return null;
  }
  for (const folder of [stageRoot, ...Object.values(stageStorage)]) {
    const info = await lstat(folder);
    if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('Hazır kopya klasörlerinden biri güvenli değil.');
  }
  return { id: marker.id, databaseName: marker.databaseName, stageRoot, stageStorage, seededAt: marker.createdAt };
}

export async function cleanOrphanSnapshots(config, keepId = null) {
  const entries = await readdir(config.storageRoot);
  for (const entry of entries) {
    const match = /^reset-stage-([a-f0-9]{20})$/.exec(entry);
    if (!match || match[1] === keepId) continue;
    await dropGeneratedDatabase(config, generatedName('stage', match[1]));
    await rm(safeChild(config.storageRoot, entry), { recursive: true, force: true });
  }
}

async function dropGeneratedDatabase(config, name) {
  assertGeneratedDatabaseName(name);
  await withAdmin(config, async (client) => {
    await client.query(`DROP DATABASE IF EXISTS ${quoteIdentifier(name)}`);
  });
}

/** A killed Next.js process may leave connections behind; renaming needs none. */
async function closeOwnConnections(config, names) {
  await withAdmin(config, async (client) => client.query(
    `SELECT pg_terminate_backend(pid) FROM pg_stat_activity
     WHERE datname = ANY($1::text[]) AND usename = current_user AND pid <> pg_backend_pid()`,
    [names],
  ));
}

async function writeJournal(config, journal) {
  await writePrivateJson(config, JOURNAL_FILE, journal);
}

async function moveFolders(config, journal) {
  const backupRoot = safeChild(config.storageRoot, `reset-backup-${journal.id}`);
  await mkdir(backupRoot, { mode: 0o700 }).catch((error) => {
    if (error.code !== 'EEXIST') throw error;
  });
  for (const key of ['documents', 'games', 'social']) {
    const active = config.storage[key];
    const staged = journal.stageStorage[key];
    const backup = path.join(backupRoot, key);
    const stagedInfo = await lstat(staged).catch(() => null);
    const activeInfo = await lstat(active).catch(() => null);
    const backupInfo = await lstat(backup).catch(() => null);
    if (stagedInfo && (!stagedInfo.isDirectory() || stagedInfo.isSymbolicLink())) throw new Error(`Sıfırlama kopyasının ${key} klasörü güvenli değil.`);
    if (activeInfo && activeInfo.isSymbolicLink()) throw new Error(`Etkin ${key} klasörü sembolik bağ olamaz.`);
    if (backupInfo && (!backupInfo.isDirectory() || backupInfo.isSymbolicLink())) throw new Error(`Yedek ${key} klasörü güvenli değil.`);
    if (stagedInfo) {
      if (activeInfo && !backupInfo) await rename(active, backup);
      await rename(staged, active);
    } else if (!activeInfo) {
      throw new Error(`Sıfırlama toparlanamadı: ${key} klasörü bulunamadı.`);
    }
  }
}

async function finishJournal(config, journal) {
  assertGeneratedId(journal.id);
  if (journal.stageDatabase !== generatedName('stage', journal.id) || journal.oldDatabase !== generatedName('old', journal.id)) {
    throw new Error('Sıfırlama günlüğünde güvenli olmayan veritabanı adı var.');
  }
  const stageRoot = safeChild(config.storageRoot, `reset-stage-${journal.id}`);
  const stageStorage = {
    documents: path.join(stageRoot, 'documents'),
    games: path.join(stageRoot, 'games'),
    social: path.join(stageRoot, 'social'),
  };
  journal = { ...journal, stageRoot, stageStorage };
  const stageExists = await databaseExists(config, journal.stageDatabase);
  const targetExists = await databaseExists(config, config.databaseName);
  const oldExists = await databaseExists(config, journal.oldDatabase);
  if (stageExists) {
    await closeOwnConnections(config, [journal.stageDatabase, config.databaseName]);
    if (targetExists && !oldExists) {
      await withAdmin(config, async (client) => client.query(
        `ALTER DATABASE ${quoteIdentifier(config.databaseName)} RENAME TO ${quoteIdentifier(journal.oldDatabase)}`,
      ));
    }
    await withAdmin(config, async (client) => client.query(
      `ALTER DATABASE ${quoteIdentifier(journal.stageDatabase)} RENAME TO ${quoteIdentifier(config.databaseName)}`,
    ));
  } else if (!targetExists) {
    throw new Error('Sıfırlama toparlanamadı: hedef veritabanı bulunamadı.');
  }
  await moveFolders(config, journal);
  if (await databaseExists(config, journal.oldDatabase)) await dropGeneratedDatabase(config, journal.oldDatabase);
  const backupRoot = safeChild(config.storageRoot, `reset-backup-${journal.id}`);
  await rm(backupRoot, { recursive: true, force: true });
  await rm(stageRoot, { recursive: true, force: true });
  await rm(path.join(config.storageRoot, PREPARED_FILE), { force: true });
  await rm(path.join(config.storageRoot, JOURNAL_FILE), { force: true });
}

export async function recoverInterruptedReset(config) {
  await validateRoot(config);
  const journalPath = path.join(config.storageRoot, JOURNAL_FILE);
  const journalInfo = await lstat(journalPath).catch(() => null);
  if (!journalInfo) return false;
  if (!journalInfo.isFile() || journalInfo.isSymbolicLink()) throw new Error('Sıfırlama günlüğü güvenli bir dosya değil.');
  let journal;
  try { journal = JSON.parse(await readFile(journalPath, 'utf8')); } catch { return false; }
  if (!journal || typeof journal.id !== 'string') throw new Error('Sıfırlama günlüğü okunamadı; site güvenli biçimde açılmadı.');
  await finishJournal(config, journal);
  return true;
}

export async function installSnapshot(config, snapshot) {
  // Kopya yoksa ad değişimi atlanır ve eski veri kalırdı; başlamadan dur.
  if (!(await databaseExists(config, snapshot.databaseName))) throw new Error('Temiz kopyanın veritabanı bulunamadı.');
  const journal = {
    id: snapshot.id,
    stageDatabase: snapshot.databaseName,
    oldDatabase: generatedName('old', snapshot.id),
    stageRoot: snapshot.stageRoot,
    stageStorage: snapshot.stageStorage,
  };
  await writeJournal(config, journal);
  await finishJournal(config, journal);
}

export async function initialDatabaseExists(config) {
  return withAdmin(config, async (client) => {
    const role = await client.query(
      `SELECT r.oid, r.rolsuper, r.rolcreaterole, r.rolcreatedb, r.rolbypassrls,
              (SELECT count(*)::integer FROM pg_auth_members m WHERE m.member = r.oid) AS memberships
       FROM pg_roles r WHERE r.rolname = current_user`,
    );
    const account = role.rows[0];
    if (!account || account.rolsuper || account.rolcreaterole || account.rolbypassrls || !account.rolcreatedb || account.memberships !== 0) {
      throw new Error('Hoca veritabanı kullanıcısı süper kullanıcı/rol yöneticisi olmamalı; yalnız CREATEDB ve kendi veritabanı sahipliği yeterlidir.');
    }
    const database = await client.query(
      `SELECT d.datdba = $2::oid AS owner FROM pg_database d WHERE d.datname = $1`,
      [config.databaseName, account.oid],
    );
    if (database.rows[0] && !database.rows[0].owner) {
      throw new Error('Hoca veritabanı DATABASE_URL kullanıcısına ait olmalıdır.');
    }
    return database.rowCount > 0;
  });
}

export async function prepareAndInstallInitial(config) {
  const snapshot = await prepareSnapshot(config);
  await installSnapshot(config, snapshot);
}

export async function resetDatabaseAndFiles(config, pauseNext, resumeNext, snapshot) {
  const startedAt = Date.now();
  await pauseNext();
  try {
    await installSnapshot(config, snapshot);
    await resumeNext();
    return Date.now() - startedAt;
  } catch (error) {
    await recoverInterruptedReset(config).catch(() => undefined);
    await resumeNext().catch(() => undefined);
    throw error;
  }
}

export async function startSnapshotPreparation(config) {
  return await readPreparedSnapshot(config).catch(() => null) ?? await prepareSnapshot(config);
}

export async function stopSeedProcesses() {
  const children = [...seedProcesses];
  await Promise.all(children.map((child) => new Promise((resolve) => {
    if (child.exitCode !== null) { resolve(); return; }
    const timer = setTimeout(() => child.kill('SIGKILL'), 5000);
    child.once('exit', () => { clearTimeout(timer); resolve(); });
    child.kill('SIGTERM');
  })));
}
