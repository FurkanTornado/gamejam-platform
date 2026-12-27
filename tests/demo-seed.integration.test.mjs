import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:net';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { config } from 'dotenv';
import { Pool } from 'pg';
import { removeDemoData, seedDemoData } from '../scripts/seed-demo.mjs';

config({ path: '.env.local', override: false, quiet: true });

const root = fileURLToPath(new URL('../', import.meta.url));
const nextExecutable = fileURLToPath(new URL('../node_modules/next/dist/bin/next', import.meta.url));
const databaseUrl = process.env.DATABASE_URL;
const demoPassword = process.env.DEMO_ACCOUNT_PASSWORD || 'SyntheticDemo!2026Pass';

assert.ok(databaseUrl, 'DATABASE_URL must point to the isolated integration database');
assert.ok(demoPassword.length >= 10 && demoPassword.length <= 128, 'DEMO_ACCOUNT_PASSWORD must be 10-128 chars');

async function reservePort() {
  const server = createServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address();
  await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  return port;
}

async function waitForServer(child, url, getLogs) {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (child.exitCode !== null) throw new Error(`Next.js server exited early: ${getLogs()}`);
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1500) });
      if (response.ok) return;
    } catch {
      // Wait until the server accepts requests.
    }
    await delay(250);
  }
  throw new Error(`Next.js server did not become ready: ${getLogs()}`);
}

function cookieFrom(response) {
  return (response.headers.getSetCookie?.() ?? []).map((item) => item.split(';')[0]).join('; ');
}

async function httpRequest(baseUrl, pathname, { method = 'GET', cookie, origin = baseUrl, body } = {}) {
  const headers = new Headers();
  if (origin) headers.set('origin', origin);
  if (cookie) headers.set('cookie', cookie);
  if (body !== undefined) headers.set('content-type', 'application/json');
  const response = await fetch(`${baseUrl}${pathname}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: 'manual',
  });
  const text = await response.text();
  return { response, text };
}

async function tableRowCounts(client) {
  const tables = await client.query(
    `SELECT tablename
     FROM pg_tables
     WHERE schemaname = 'public' AND tablename <> 'schema_migrations'
     ORDER BY tablename`,
  );
  const counts = {};
  for (const { tablename } of tables.rows) {
    const safe = `"${tablename.replaceAll('"', '""')}"`;
    const result = await client.query(`SELECT count(*)::int AS total FROM ${safe}`);
    counts[tablename] = result.rows[0].total;
  }
  return counts;
}

test('demo seed populates all three lifecycle events idempotently and supports every demo role', async (t) => {
  const previousPassword = process.env.DEMO_ACCOUNT_PASSWORD;
  process.env.DEMO_ACCOUNT_PASSWORD = demoPassword;

  const pool = new Pool({ connectionString: databaseUrl, max: 6 });
  const runId = Date.now().toString(36);
  const sentinelSlug = `sentinel-non-demo-${runId}`;
  const sentinelUserId = `sentinel-user-${runId}`;
  const sentinelEmail = `sentinel-${runId}@synthetic.invalid`;

  let child = null;
  t.after(async () => {
    if (child && child.exitCode === null) {
      child.kill('SIGTERM');
      await Promise.race([
        new Promise((resolve) => child.once('exit', resolve)),
        delay(5000).then(() => child.kill('SIGKILL')),
      ]);
    }
    if (previousPassword === undefined) delete process.env.DEMO_ACCOUNT_PASSWORD;
    else process.env.DEMO_ACCOUNT_PASSWORD = previousPassword;
    await pool.end();
  });

  // 1. Insert non-demo sentinel records before seeding.
  await pool.query(
    `INSERT INTO events (slug, name, event_year, description, event_date, status)
     VALUES ($1, $2, 2028, 'Sentetik demo dışı koruma kaydı.', '2028-05-10', 'published')`,
    [sentinelSlug, `Sentinel Etkinlik ${runId}`],
  );
  await pool.query(
    `INSERT INTO "user" ("id", "name", "email", "emailVerified")
     VALUES ($1, 'Sentinel User', $2, true)`,
    [sentinelUserId, sentinelEmail],
  );

  // 2. Run seed twice on today's date, then once 45 days ahead (crosses year boundary from Dec 2026 -> Feb 2027).
  const firstClient = await pool.connect();
  try {
    await seedDemoData(firstClient);
    const countsAfterFirst = await tableRowCounts(firstClient);

    await seedDemoData(firstClient);
    const countsAfterSecond = await tableRowCounts(firstClient);
    assert.deepEqual(countsAfterSecond, countsAfterFirst, 'second seed run must not duplicate rows');

    const futureDate = new Date(Date.now() + 45 * 86400000);
    await seedDemoData(firstClient, { now: futureDate });
    const countsAfterFuture = await tableRowCounts(firstClient);
    assert.deepEqual(countsAfterFuture, countsAfterFirst, 're-running seed on another day must not duplicate rows');

    // Verify all 3 events remain in expected states relative to the simulated future date.
    const futureEvents = await firstClient.query(
      `SELECT e.slug, e.status, e.event_year AS year,
              e.registration_open_date::text AS "regOpen",
              e.registration_close_date::text AS "regClose",
              j.starts_at AS "jamStart", j.ends_at AS "jamEnd"
       FROM events e
       JOIN event_jam_settings j ON j.event_id = e.id
       WHERE e.slug = ANY($1::text[])
       ORDER BY e.slug`,
      [['demo-basvuru-acik', 'demo-game-jam-arsiv', 'demo-yarismasi-suruyor']],
    );
    const bySlug = new Map(futureEvents.rows.map((row) => [row.slug, row]));
    const futureDay = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit',
    }).format(futureDate);
    assert.equal(bySlug.get('demo-basvuru-acik').status, 'published');
    assert.ok(bySlug.get('demo-basvuru-acik').regOpen <= futureDay && bySlug.get('demo-basvuru-acik').regClose >= futureDay);
    assert.equal(bySlug.get('demo-yarismasi-suruyor').status, 'published');
    assert.ok(new Date(bySlug.get('demo-yarismasi-suruyor').jamStart) <= futureDate);
    assert.ok(new Date(bySlug.get('demo-yarismasi-suruyor').jamEnd) > futureDate);
    assert.equal(bySlug.get('demo-game-jam-arsiv').status, 'archived');

    // Verify training sessions shift with futureDate (1 completed < futureDate, 1 upcoming > futureDate).
    const futureTrainings = await firstClient.query(
      `SELECT starts_at FROM training_sessions
       WHERE event_id = (SELECT id FROM events WHERE slug = 'demo-yarismasi-suruyor')
       ORDER BY starts_at ASC`,
    );
    assert.equal(futureTrainings.rows.length, 2);
    assert.ok(new Date(futureTrainings.rows[0].starts_at) < futureDate, 'completed training must remain in the past');
    assert.ok(new Date(futureTrainings.rows[1].starts_at) > futureDate, 'upcoming training must remain in the future');

    // 3. Run --kaldir equivalent and verify sentinel data stays untouched while demo events hide as draft.
    const removal = await removeDemoData(firstClient);
    assert.equal(removal.hidden, true);
    const draftCheck = await firstClient.query(
      `SELECT slug, status FROM events WHERE slug = ANY($1::text[])`,
      [['demo-basvuru-acik', 'demo-game-jam-arsiv', 'demo-yarismasi-suruyor', sentinelSlug]],
    );
    const statusMap = new Map(draftCheck.rows.map((row) => [row.slug, row.status]));
    assert.equal(statusMap.get('demo-basvuru-acik'), 'draft');
    assert.equal(statusMap.get('demo-yarismasi-suruyor'), 'draft');
    assert.equal(statusMap.get('demo-game-jam-arsiv'), 'draft');
    assert.equal(statusMap.get(sentinelSlug), 'published', 'non-demo sentinel event must remain untouched');
    const sentinelUser = await firstClient.query('SELECT id FROM "user" WHERE id = $1', [sentinelUserId]);
    assert.equal(sentinelUser.rowCount, 1, 'non-demo sentinel user must remain untouched');

    // 4. Re-seed for today after removal and verify counts match identically.
    await seedDemoData(firstClient);
    const countsAfterReseed = await tableRowCounts(firstClient);
    assert.deepEqual(countsAfterReseed, countsAfterFirst, 're-seed after --kaldir must keep identical row counts');

    // 5. Verify all demo data completeness requirements.
    const nonInvalidEmails = await firstClient.query(
      `SELECT email FROM "user" WHERE (id LIKE 'demo-%' OR id = 'synthetic-game-demo-author') AND email NOT LIKE '%.invalid'`,
    );
    assert.equal(nonInvalidEmails.rowCount, 0, 'all demo user emails must use .invalid');

    const apps = await firstClient.query(
      `SELECT department, class_year, application_status
       FROM event_applications
       WHERE event_id = (SELECT id FROM events WHERE slug = 'demo-basvuru-acik')`,
    );
    assert.ok(apps.rowCount >= 6, 'open application event must have at least 6 applications');
    assert.ok(new Set(apps.rows.map((r) => r.department)).size >= 4);
    assert.ok(new Set(apps.rows.map((r) => r.class_year)).size >= 3);
    assert.ok(new Set(apps.rows.map((r) => r.application_status)).size >= 5);

    const applicantCheck = await firstClient.query(
      `SELECT 1 FROM event_applications
       WHERE event_id = (SELECT id FROM events WHERE slug = 'demo-basvuru-acik')
         AND applicant_user_id = 'demo-account-applicant'`,
    );
    assert.equal(applicantCheck.rowCount, 0, 'demo-account-applicant must not have an application yet');

    // Check private document file actually exists on disk.
    const docRow = await firstClient.query(
      `SELECT id::text, storage_relative_path AS path
       FROM application_documents
       WHERE event_id = (SELECT id FROM events WHERE slug = 'demo-basvuru-acik')
         AND storage_zone = 'private_clean'
       LIMIT 1`,
    );
    assert.equal(docRow.rowCount, 1);
    const docRoot = process.env.PRIVATE_DOCUMENT_STORAGE_DIR?.trim()
      ? path.resolve(process.env.PRIVATE_DOCUMENT_STORAGE_DIR)
      : path.join((await import('node:os')).default.tmpdir(), 'gamejam-platform-private-storage');
    assert.ok((await stat(path.join(docRoot, docRow.rows[0].path))).isFile());

    // Check active event requirements.
    const activeRoles = await firstClient.query(
      `SELECT DISTINCT role_code FROM event_memberships
       WHERE event_id = (SELECT id FROM events WHERE slug = 'demo-yarismasi-suruyor') AND status = 'active'`,
    );
    assert.deepEqual(
      activeRoles.rows.map((r) => r.role_code).sort(),
      ['instructor', 'jury', 'organizer', 'participant'],
    );
    const activeTeams = await firstClient.query(
      `SELECT count(*)::int AS total FROM event_teams
       WHERE event_id = (SELECT id FROM events WHERE slug = 'demo-yarismasi-suruyor') AND active`,
    );
    assert.ok(activeTeams.rows[0].total >= 2);
    const activeGames = await firstClient.query(
      `SELECT id::text, slug, is_demo AS "isDemo", pinned_version_id::text AS "pinnedVersionId"
       FROM event_games
       WHERE event_id = (SELECT id FROM events WHERE slug = 'demo-yarismasi-suruyor')
       ORDER BY slug`,
    );
    assert.equal(activeGames.rows.length, 2);
    assert.ok(activeGames.rows.every((g) => !g.isDemo));
    const submittedGame = activeGames.rows.find((g) => g.pinnedVersionId !== null);
    const draftGame = activeGames.rows.find((g) => g.pinnedVersionId === null);
    assert.ok(submittedGame && draftGame, 'active event must have one submitted/pinned game and one draft game');

    // Check archive event requirements: Yankı Saati is rank 1, Atölye Kırkiki is active winner team.
    const archiveTeams = await firstClient.query(
      `SELECT name, active FROM event_teams
       WHERE event_id = (SELECT id FROM events WHERE slug = 'demo-game-jam-arsiv') AND active
       ORDER BY name`,
    );
    assert.ok(archiveTeams.rows.length >= 3);
    assert.ok(archiveTeams.rows.some((t) => t.name === 'Atölye Kırkiki'));
    assert.ok(archiveTeams.rows.some((t) => t.name === 'Fener Stüdyo'));
    assert.ok(archiveTeams.rows.some((t) => t.name === 'Martı Stüdyo'));

    const winnerTeamMember = await firstClient.query(
      `SELECT t.name
       FROM event_team_memberships tm
       JOIN event_teams t ON t.id = tm.team_id
       WHERE tm.event_id = (SELECT id FROM events WHERE slug = 'demo-game-jam-arsiv')
         AND tm.user_id = 'demo-account-participant'
         AND tm.active`,
    );
    assert.equal(winnerTeamMember.rows[0]?.name, 'Atölye Kırkiki', 'demo-participant must be in Atölye Kırkiki');

    const yankiMeta = await firstClient.query(
      `SELECT g.id::text, g.slug, g.is_demo AS "isDemo", v.id::text AS "versionId",
              v.version_number AS "versionNumber", v.snapshot
       FROM event_games g
       JOIN event_game_versions v ON v.id = g.published_version_id
       WHERE g.slug = 'demo-yanki-saati'`,
    );
    assert.equal(yankiMeta.rowCount, 1);
    assert.equal(yankiMeta.rows[0].isDemo, true);
    assert.equal(yankiMeta.rows[0].snapshot.engine, 'HTML5 Canvas');
    assert.equal(yankiMeta.rows[0].snapshot.screenshotFileIds.length, 3);
    assert.equal(yankiMeta.rows[0].snapshot.videoUrl, '');
    assert.equal(yankiMeta.rows[0].snapshot.githubUrl, '');
    assert.equal(yankiMeta.rows[0].snapshot.downloadUrl, '');
    assert.doesNotMatch(
      JSON.stringify(yankiMeta.rows[0].snapshot),
      /\.invalid|Godot|Windows|sekiz oda/i,
      'Yankı Saati metadata must match the actual single-room HTML5 game with no broken .invalid links',
    );
    const yankiPublicRef = `demo-yanki-saati.v${yankiMeta.rows[0].versionNumber}`;

    const yildizMeta = await firstClient.query(
      `SELECT g.slug, v.version_number AS "versionNumber", v.snapshot->>'html5FileId' AS "html5FileId"
       FROM event_games g
       JOIN event_game_versions v ON v.id = g.published_version_id
       WHERE g.slug = 'demo-yildiz-patikasi'`,
    );
    assert.equal(yildizMeta.rowCount, 1);
    assert.ok(yildizMeta.rows[0].html5FileId, 'Yıldız Patikası must remain playable');

    const archiveSnapshots = await firstClient.query(
      `SELECT id::text, status, results, awards, peoples_choice_summary
       FROM event_result_snapshots
       WHERE event_id = (SELECT id FROM events WHERE slug = 'demo-game-jam-arsiv') AND status = 'published'`,
    );
    assert.equal(archiveSnapshots.rowCount, 1, 'must have exactly one published snapshot');
    const snap = archiveSnapshots.rows[0];
    assert.ok(snap.results.length >= 4);
    const firstPlace = snap.results.filter((r) => r.rank === 1);
    assert.equal(firstPlace.length, 1, 'must have exactly one rank-1 game');
    assert.equal(firstPlace[0].slug, 'demo-yanki-saati');
    assert.equal(firstPlace[0].teamName, 'Atölye Kırkiki');
    const secondPlace = snap.results.find((r) => r.rank === 2);
    assert.equal(secondPlace?.slug, 'demo-kiyidaki-fener');
    assert.equal(secondPlace?.teamName, 'Fener Stüdyo');
    const yildizResult = snap.results.find((r) => r.slug === 'demo-yildiz-patikasi');
    assert.ok(yildizResult && yildizResult.rank > 1, 'Yıldız Patikası must remain an ordinary non-winner demo game');

    const rank1Award = snap.awards.find((a) => a.categoryKey === 'rank-1');
    const rank2Award = snap.awards.find((a) => a.categoryKey === 'rank-2');
    const pcAward = snap.awards.find((a) => a.categoryKey === 'peoples-choice');
    assert.equal(rank1Award?.gameSlug, 'demo-yanki-saati');
    assert.equal(rank1Award?.teamName, 'Atölye Kırkiki');
    assert.equal(rank2Award?.gameSlug, 'demo-kiyidaki-fener');
    assert.equal(pcAward?.gameSlug, 'demo-sisli-raflar');
    assert.equal(snap.peoples_choice_summary[0]?.gameSlug, 'demo-sisli-raflar');
    assert.equal(snap.peoples_choice_summary[0]?.voteCount, 18);

    const archiveCerts = await firstClient.query(
      `SELECT certificate_number, certificate_type, game_title, award_label, result_snapshot_id::text AS "snapshotId"
       FROM event_certificates
       WHERE event_id = (SELECT id FROM events WHERE slug = 'demo-game-jam-arsiv') AND status = 'valid'`,
    );
    const validAwardCerts = archiveCerts.rows.filter((c) => c.certificate_type === 'award');
    assert.equal(validAwardCerts.length, 1, 'must have exactly one valid award certificate');
    assert.equal(validAwardCerts[0].game_title, 'Yankı Saati');
    assert.equal(validAwardCerts[0].award_label, 'Birincilik');
    assert.equal(validAwardCerts[0].snapshotId, snap.id);
    assert.ok(archiveCerts.rows.some((c) => c.certificate_type === 'participant'));
    const awardCertNumber = validAwardCerts[0].certificate_number;
    const participantCertNumber = archiveCerts.rows.find((c) => c.certificate_type === 'participant').certificate_number;

    const sampleSocialMedia = await firstClient.query(
      `SELECT id::text FROM social_media_files
       WHERE event_id = (SELECT id FROM events WHERE slug = 'demo-yarismasi-suruyor') AND scan_status = 'clean'
       LIMIT 1`,
    );
    assert.equal(sampleSocialMedia.rowCount, 1);

    // 6. Start built Next.js server and verify all demo screens, APIs, and interactive flows.
    const port = await reservePort();
    const baseUrl = `http://127.0.0.1:${port}`;
    child = spawn(process.execPath, [nextExecutable, 'start', '--hostname', '127.0.0.1', '--port', String(port)], {
      cwd: root,
      env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1', BETTER_AUTH_URL: baseUrl },
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    let logs = '';
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => { logs = `${logs}${chunk}`.slice(-12000); });
    await waitForServer(child, baseUrl, () => logs);

    // Public routes
    for (const pathname of [
      '/',
      '/archive',
      '/games',
      '/games/demo-yanki-saati',
      '/games/demo-yanki-saati/play',
      '/games/demo-yildiz-patikasi',
      '/games/demo-yildiz-patikasi/play',
      '/events/demo-basvuru-acik',
      '/events/demo-yarismasi-suruyor',
      '/events/demo-yarismasi-suruyor/social',
      '/events/demo-game-jam-arsiv',
      '/events/demo-game-jam-arsiv/results',
      `/certificates/${awardCertNumber}`,
      `/api/certificates/${awardCertNumber}`,
      `/certificates/${participantCertNumber}`,
      `/api/certificates/${participantCertNumber}`,
      `/api/events/demo-yarismasi-suruyor/social/media/${sampleSocialMedia.rows[0].id}`,
    ]) {
      const { response, text } = await httpRequest(baseUrl, pathname);
      assert.equal(response.status, 200, `public GET ${pathname} returned ${response.status}: ${text.slice(0, 300)}`);
    }

    // Verify Yankı Saati cover, 3 distinct PNG screenshots, and sandboxed HTML5 assets
    const mediaHashes = new Set();
    for (const mediaPath of [
      `/api/game-content/${yankiPublicRef}/public/media/cover`,
      `/api/game-content/${yankiPublicRef}/public/media/screenshot/0`,
      `/api/game-content/${yankiPublicRef}/public/media/screenshot/1`,
      `/api/game-content/${yankiPublicRef}/public/media/screenshot/2`,
    ]) {
      const res = await fetch(`${baseUrl}${mediaPath}`);
      assert.equal(res.status, 200, `${mediaPath} returned ${res.status}`);
      assert.equal(res.headers.get('content-type'), 'image/png');
      const buf = Buffer.from(await res.arrayBuffer());
      assert.ok(buf.length > 500 && buf.length < 5 * 1024 * 1024, `${mediaPath} byte size out of range: ${buf.length}`);
      assert.deepEqual(buf.subarray(0, 8), Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
      mediaHashes.add(createHash('sha256').update(buf).digest('hex'));
    }
    assert.equal(mediaHashes.size, 4, 'cover and 3 screenshots must be distinct PNG scenes');

    for (const asset of ['index.html', 'style.css', 'game.js']) {
      const res = await fetch(`${baseUrl}/api/game-content/${yankiPublicRef}/public/${asset}`);
      assert.equal(res.status, 200, `asset ${asset} returned ${res.status}`);
      assert.match(res.headers.get('content-security-policy') || '', /sandbox allow-scripts allow-pointer-lock/);
      const body = await res.text();
      assert.doesNotMatch(body, /localStorage|sessionStorage|document\.cookie|indexedDB|https?:\/\//i);
    }

    // Verify certificate API reports Yankı Saati
    const awardCertRes = await httpRequest(baseUrl, `/api/certificates/${awardCertNumber}`);
    assert.match(awardCertRes.text, /Yankı Saati/);

    async function signIn(email) {
      const { response, text } = await httpRequest(baseUrl, '/api/auth/sign-in/email', {
        method: 'POST',
        body: { email, password: demoPassword },
      });
      assert.equal(response.status, 200, `sign-in failed for ${email}: ${text}`);
      const cookie = cookieFrom(response);
      assert.match(cookie, /better-auth\.session_token=/);
      return cookie;
    }

    const organizerCookie = await signIn('demo-organizer@gamejam.invalid');
    for (const pathname of [
      '/organizer/events',
      '/organizer/reports',
      '/organizer/events/demo-basvuru-acik',
      '/organizer/events/demo-basvuru-acik/applications',
      '/organizer/events/demo-basvuru-acik/selection',
      '/organizer/events/demo-yarismasi-suruyor',
      '/organizer/events/demo-yarismasi-suruyor/teams',
      '/organizer/events/demo-yarismasi-suruyor/jam',
      '/organizer/events/demo-yarismasi-suruyor/training',
      '/organizer/events/demo-yarismasi-suruyor/payouts',
      '/organizer/events/demo-yarismasi-suruyor/games',
      '/organizer/events/demo-yarismasi-suruyor/jury',
      '/organizer/events/demo-yarismasi-suruyor/results',
      '/organizer/events/demo-yarismasi-suruyor/announcements',
      '/organizer/events/demo-yarismasi-suruyor/social',
      '/organizer/events/demo-yarismasi-suruyor/budget',
      '/organizer/events/demo-yarismasi-suruyor/reports',
      '/organizer/events/demo-game-jam-arsiv/results',
      '/organizer/events/demo-game-jam-arsiv/certificates',
      '/api/organizer/events/demo-basvuru-acik',
      '/api/organizer/events/demo-basvuru-acik/applications',
      '/api/organizer/events/demo-yarismasi-suruyor/games',
      '/api/events/demo-yarismasi-suruyor/budget',
      '/api/events/demo-yarismasi-suruyor/announcements?scope=organizer',
      '/api/events/demo-yarismasi-suruyor/jury/manage',
      '/api/events/demo-game-jam-arsiv/results',
      `/api/events/demo-basvuru-acik/documents/${docRow.rows[0].id}`,
    ]) {
      const { response, text } = await httpRequest(baseUrl, pathname, { cookie: organizerCookie });
      assert.equal(response.status, 200, `organizer GET ${pathname} returned ${response.status}: ${text.slice(0, 300)}`);
    }

    const instructorCookie = await signIn('demo-instructor@gamejam.invalid');
    for (const pathname of [
      '/events/demo-yarismasi-suruyor/training',
      '/events/demo-yarismasi-suruyor/payouts',
      '/events/demo-yarismasi-suruyor/announcements',
      '/events/demo-yarismasi-suruyor/social',
      '/api/events/demo-yarismasi-suruyor/training',
      '/api/events/demo-yarismasi-suruyor/payouts',
    ]) {
      const { response, text } = await httpRequest(baseUrl, pathname, { cookie: instructorCookie });
      assert.equal(response.status, 200, `instructor GET ${pathname} returned ${response.status}: ${text.slice(0, 300)}`);
    }

    const juryCookie = await signIn('demo-jury@gamejam.invalid');
    for (const pathname of [
      '/events/demo-yarismasi-suruyor/jury',
      '/events/demo-yarismasi-suruyor/announcements',
      '/events/demo-yarismasi-suruyor/social',
      '/api/events/demo-yarismasi-suruyor/jury',
    ]) {
      const { response, text } = await httpRequest(baseUrl, pathname, { cookie: juryCookie });
      assert.equal(response.status, 200, `jury GET ${pathname} returned ${response.status}: ${text.slice(0, 300)}`);
    }
    const juryEval = await httpRequest(baseUrl, `/api/events/demo-yarismasi-suruyor/jury/evaluations/${submittedGame.id}`, {
      method: 'PUT',
      cookie: juryCookie,
      body: {
        scores: { originality: 88, gameplay: 91, presentation: 85 },
        teamFeedback: 'Demo değerlendirme geri bildirimi.',
        privateNote: 'Demo özel notu.',
        submit: true,
        expectedRevision: 0,
      },
    });
    assert.equal(juryEval.response.status, 200, `jury evaluation failed: ${juryEval.text}`);

    const participantCookie = await signIn('demo-participant@gamejam.invalid');
    for (const pathname of [
      '/events/demo-yarismasi-suruyor/team',
      '/events/demo-yarismasi-suruyor/training',
      '/events/demo-yarismasi-suruyor/announcements',
      '/events/demo-yarismasi-suruyor/social',
      '/events/demo-game-jam-arsiv/certificates',
      `/api/certificates/${awardCertNumber}/pdf`,
      `/api/certificates/${participantCertNumber}/pdf`,
      '/api/events/demo-yarismasi-suruyor/team',
      '/api/events/demo-yarismasi-suruyor/game',
    ]) {
      const { response, text } = await httpRequest(baseUrl, pathname, { cookie: participantCookie });
      assert.equal(response.status, 200, `participant GET ${pathname} returned ${response.status}: ${text.slice(0, 300)}`);
    }
    const addTask = await httpRequest(baseUrl, '/api/events/demo-yarismasi-suruyor/team', {
      method: 'POST',
      cookie: participantCookie,
      body: { action: 'task', title: `Demo kontrol görevi ${runId}`, status: 'todo' },
    });
    assert.equal(addTask.response.status, 200, `participant task creation failed: ${addTask.text}`);

    const participant2Cookie = await signIn('demo-participant-2@gamejam.invalid');
    for (const pathname of [
      '/events/demo-yarismasi-suruyor/team',
      '/api/events/demo-yarismasi-suruyor/game',
      '/events/demo-game-jam-arsiv/certificates',
    ]) {
      const { response, text } = await httpRequest(baseUrl, pathname, { cookie: participant2Cookie });
      assert.equal(response.status, 200, `participant-2 GET ${pathname} returned ${response.status}: ${text.slice(0, 300)}`);
    }

    const participant3Cookie = await signIn('demo-participant-3@gamejam.invalid');
    for (const pathname of [
      '/events/demo-yarismasi-suruyor/team',
      '/events/demo-game-jam-arsiv/certificates',
    ]) {
      const { response, text } = await httpRequest(baseUrl, pathname, { cookie: participant3Cookie });
      assert.equal(response.status, 200, `participant-3 GET ${pathname} returned ${response.status}: ${text.slice(0, 300)}`);
    }

    const applicantCookie = await signIn('demo-applicant@gamejam.invalid');
    const applyPage = await httpRequest(baseUrl, '/events/demo-basvuru-acik/apply', { cookie: applicantCookie });
    assert.equal(applyPage.response.status, 200, applyPage.text.slice(0, 300));
    const applyMe = await httpRequest(baseUrl, '/api/events/demo-basvuru-acik/applications/me', { cookie: applicantCookie });
    assert.equal(applyMe.response.status, 200, applyMe.text);
    assert.equal(JSON.parse(applyMe.text).detail, null);

    const applyPost = await httpRequest(baseUrl, '/api/events/demo-basvuru-acik/applications/me', {
      method: 'POST',
      cookie: applicantCookie,
      body: {
        fullName: 'Demo Aday Testi',
        studentNumber: `SYN-${runId}`,
        phone: '0500 000 00 99',
        universityEmail: `demo-applicant-${runId}@baun.edu.tr`,
        faculty: 'Mühendislik Fakültesi',
        department: 'Bilgisayar Mühendisliği',
        classYear: 2,
        gpa: 3.25,
        category: 'Programlama',
        githubUrl: '',
        portfolioUrl: '',
        experienceSummary: 'Sentetik demo başvuru denemesi.',
        toolsUsed: 'Canvas',
        motivation: 'Başvuru akışının doğrulaması.',
        customAnswers: {},
      },
    });
    assert.equal(applyPost.response.status, 201, `applicant submission failed: ${applyPost.text}`);

    assert.doesNotMatch(logs, new RegExp(demoPassword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    assert.doesNotMatch(logs, /postgres(?:ql)?:\/\/[^\s"']+|better-auth\.session_token=[A-Za-z0-9._-]+/i);
  } finally {
    firstClient.release();
  }
});

test('upgrading from legacy 7e899b2 demo data cleanly supersedes winner without disabling guards', async (t) => {
  const previousPassword = process.env.DEMO_ACCOUNT_PASSWORD;
  process.env.DEMO_ACCOUNT_PASSWORD = demoPassword;
  const pool = new Pool({ connectionString: databaseUrl, max: 4 });
  t.after(async () => {
    if (previousPassword === undefined) delete process.env.DEMO_ACCOUNT_PASSWORD;
    else process.env.DEMO_ACCOUNT_PASSWORD = previousPassword;
    await pool.end();
  });

  const client = await pool.connect();
  let legacyDbName = null;
  try {
    const parsedUrl = new URL(databaseUrl);
    const baseDbName = parsedUrl.pathname.slice(1);
    assert.ok(baseDbName.includes('integration'), 'refusing to create sibling DB outside integration server');
    legacyDbName = `${baseDbName}_legacy_${Date.now()}`;
    await client.query(`CREATE DATABASE "${legacyDbName}"`);

    const legacyUrl = new URL(databaseUrl);
    legacyUrl.pathname = `/${legacyDbName}`;
    const legacyEnv = { ...process.env, DATABASE_URL: legacyUrl.toString(), DEMO_ACCOUNT_PASSWORD: demoPassword };

    // Migrate and seed the sibling DB using the exact 7e899b2 seed-demo.mjs script
    execFileSync(process.execPath, ['scripts/migrate.mjs'], { cwd: root, env: legacyEnv, stdio: 'pipe' });
    execFileSync(process.execPath, ['scripts/seed.mjs'], { cwd: root, env: legacyEnv, stdio: 'pipe' });
    const legacySource = execFileSync('git', ['show', '7e899b2:scripts/seed-demo.mjs'], {
      cwd: root,
      encoding: 'utf8',
    });
    const legacyScript = `${legacySource}\n;const __c = new Client({ connectionString: process.env.DATABASE_URL }); await __c.connect(); try { await seedDemoData(__c); } finally { await __c.end(); }`;
    execFileSync(process.execPath, ['--input-type=module'], {
      cwd: root,
      env: legacyEnv,
      input: legacyScript,
      stdio: 'pipe',
    });

    const legacyPool = new Pool({ connectionString: legacyUrl.toString(), max: 2 });
    const legacyClient = await legacyPool.connect();
    try {
      // Confirm legacy baseline: Yıldız Patikası is rank 1, Kuzey Atölyesi is active
      const beforeSnap = await legacyClient.query(
        `SELECT status, results FROM event_result_snapshots
         WHERE event_id = (SELECT id FROM events WHERE slug = 'demo-game-jam-arsiv')`,
      );
      assert.equal(beforeSnap.rowCount, 1);
      assert.equal(beforeSnap.rows[0].status, 'published');
      assert.equal(beforeSnap.rows[0].results.find((r) => r.rank === 1)?.slug, 'demo-yildiz-patikasi');

      // Run new seedDemoData on the legacy DB
      await seedDemoData(legacyClient);
      const countsAfterUpgrade = await tableRowCounts(legacyClient);

      // Re-run new seedDemoData to confirm zero duplicates after upgrade
      await seedDemoData(legacyClient);
      const countsAfterRerun = await tableRowCounts(legacyClient);
      assert.deepEqual(countsAfterRerun, countsAfterUpgrade, 're-running after legacy upgrade must not duplicate rows');

      // Verify snapshot history: old is superseded, exactly one published snapshot with Yankı Saati rank 1
      const snaps = await legacyClient.query(
        `SELECT snapshot_number AS num, status, results, awards, supersedes_id::text AS "supersedesId"
         FROM event_result_snapshots
         WHERE event_id = (SELECT id FROM events WHERE slug = 'demo-game-jam-arsiv')
         ORDER BY snapshot_number ASC`,
      );
      assert.equal(snaps.rowCount, 2);
      assert.equal(snaps.rows[0].status, 'superseded');
      assert.equal(snaps.rows[1].status, 'published');
      assert.ok(snaps.rows[1].supersedesId);
      assert.equal(snaps.rows[1].results.filter((r) => r.rank === 1).length, 1);
      assert.equal(snaps.rows[1].results.find((r) => r.rank === 1)?.slug, 'demo-yanki-saati');
      assert.equal(snaps.rows[1].results.find((r) => r.rank === 1)?.teamName, 'Atölye Kırkiki');
      assert.equal(snaps.rows[1].awards.find((a) => a.categoryKey === 'peoples-choice')?.gameSlug, 'demo-sisli-raflar');
      assert.equal(snaps.rows[1].awards.find((a) => a.categoryKey === 'rank-2')?.gameSlug, 'demo-kiyidaki-fener');

      // Verify certificates: old W2NN revoked, new YS4T valid with Yankı Saati
      const certs = await legacyClient.query(
        `SELECT certificate_number AS num, status, game_title AS "gameTitle"
         FROM event_certificates
         WHERE event_id = (SELECT id FROM events WHERE slug = 'demo-game-jam-arsiv')
           AND certificate_type = 'award'
         ORDER BY id ASC`,
      );
      assert.equal(certs.rowCount, 2);
      assert.equal(certs.rows[0].status, 'revoked');
      assert.equal(certs.rows[0].gameTitle, 'Yıldız Patikası');
      assert.equal(certs.rows[1].status, 'valid');
      assert.equal(certs.rows[1].gameTitle, 'Yankı Saati');

      // Verify archive team switched cleanly to Atölye Kırkiki
      const archiveTeams = await legacyClient.query(
        `SELECT name, active FROM event_teams
         WHERE event_id = (SELECT id FROM events WHERE slug = 'demo-game-jam-arsiv')
         ORDER BY name`,
      );
      assert.equal(archiveTeams.rows.find((t) => t.name === 'Kuzey Atölyesi')?.active, false);
      assert.equal(archiveTeams.rows.find((t) => t.name === 'Atölye Kırkiki')?.active, true);

      const memberTeam = await legacyClient.query(
        `SELECT t.name FROM event_team_memberships tm
         JOIN event_teams t ON t.id = tm.team_id
         WHERE tm.event_id = (SELECT id FROM events WHERE slug = 'demo-game-jam-arsiv')
           AND tm.user_id = 'demo-account-participant' AND tm.active`,
      );
      assert.equal(memberTeam.rows[0]?.name, 'Atölye Kırkiki');
    } finally {
      legacyClient.release();
      await legacyPool.end();
    }
  } finally {
    if (legacyDbName) {
      await client.query(
        `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
        [legacyDbName],
      );
      await client.query(`DROP DATABASE IF EXISTS "${legacyDbName}"`);
    }
    client.release();
  }
});
