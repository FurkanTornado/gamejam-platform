import assert from 'node:assert/strict';
import { randomInt, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Pool } from 'pg';

const root = fileURLToPath(new URL('../', import.meta.url));
const nextExecutable = fileURLToPath(new URL('../node_modules/next/dist/bin/next', import.meta.url));
const connectionString = process.env.DATABASE_URL;
assert.ok(connectionString, 'DATABASE_URL must point to the temporary integration database');
process.env.NODE_ENV = 'test';
process.env.BETTER_AUTH_SECRET = process.env.BETTER_AUTH_SECRET || 'synthetic-archive-test-secret-key-0123456789abcdef';

function loadServices() {
  const require = createRequire(import.meta.url);
  const Module = require('node:module');
  const swc = require('next/dist/build/swc');
  const resolve = Module._resolveFilename;
  const previous = Module._extensions['.ts'];
  try {
    Module._resolveFilename = function (specifier, ...args) {
      return resolve.call(this, specifier.startsWith('@/') ? join(root, 'src', specifier.slice(2)) : specifier, ...args);
    };
    Module._extensions['.ts'] = (module, filename) => {
      const { code } = swc.transformSync(readFileSync(filename, 'utf8'), {
        jsc: { parser: { syntax: 'typescript' }, target: 'es2022' },
        module: { type: 'commonjs' },
      });
      module._compile(code, filename);
    };
    return {
      archive: require(join(root, 'src/lib/archive/archive-service.ts')),
      eventRepository: require(join(root, 'src/lib/events/event-repository.ts')),
      eventTheme: require(join(root, 'src/app/components/event-theme.ts')),
      closePool: () => require(join(root, 'src/lib/db/pool.ts')).getDatabasePool().end(),
    };
  } finally {
    Module._resolveFilename = resolve;
    if (previous) Module._extensions['.ts'] = previous;
    else delete Module._extensions['.ts'];
  }
}

async function reservePort() {
  const server = createServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address();
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  return port;
}

async function waitForServer(child, url, getLogs) {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (child.exitCode !== null) throw new Error(`Next server exited early. ${getLogs()}`);
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1500) });
      if (response.ok) return;
    } catch {
      // Wait for Next.js to finish starting.
    }
    await delay(250);
  }
  throw new Error(`Next server did not become ready. ${getLogs()}`);
}

function cookieFrom(response) {
  const setCookies = response.headers.getSetCookie?.() ?? [response.headers.get('set-cookie') ?? ''];
  return setCookies.map((cookie) => cookie.split(';')[0]).filter(Boolean).join('; ');
}

test('archive list, immutable theme history, public archive counts, published-result and social privacy, HTML and RSC', async (t) => {
  const services = loadServices();
  assert.equal(services.eventTheme.formatEventDateTr('2002-01-01'), '1 Ocak 2002', 'date-only values keep their calendar day across time zones');
  const pool = new Pool({ connectionString, max: 8 });
  const run = randomUUID().replaceAll('-', '').slice(0, 12);
  const archiveSlug = 'archive-synthetic-' + run;
  const noResultSlug = 'archive-no-results-' + run;
  const publishedSlug = 'published-links-' + run;
  const authorId = 'archive-author-' + run;
  const archiveEventIds = [];
  const childProcesses = [];

  t.after(async () => {
    for (const id of archiveEventIds) {
      await pool.query(
        `UPDATE events SET status = 'draft', settings = jsonb_set(settings, '{visibility,public}', 'false'::jsonb) WHERE id = $1::bigint`,
        [id],
      );
    }
    for (const child of childProcesses) {
      if (child.exitCode === null) child.kill('SIGTERM');
      await Promise.race([new Promise((resolve) => child.once('exit', resolve)), delay(4000).then(() => child.kill('SIGKILL'))]);
    }
    await pool.end();
    await services.closePool();
  });

  async function addEvent(slug, name, year, { status = 'archived', isPublic = true } = {}) {
    const result = await pool.query(
      `INSERT INTO events (slug, name, event_year, description, event_date, status, location, contact_email, rules)
       VALUES ($1, $2, $3, $4, make_date($3, 6, 21), $5, 'Sentetik salon', $6, $7)
       RETURNING id::text AS id`,
      [slug, name, year, 'Tamamlanmış ve ziyaretçi arşivinde gösterilen sentetik etkinlik.', status,
        `PRIVATE_EVENT_EMAIL_${run}@synthetic.invalid`, 'Kurallar'],
    );
    const id = result.rows[0].id;
    archiveEventIds.push(id);
    if (!isPublic) {
      await pool.query(`UPDATE events SET settings = jsonb_set(settings, '{visibility,public}', 'false'::jsonb) WHERE id = $1::bigint`, [id]);
    }
    return id;
  }

  const eventId = await addEvent(archiveSlug, `İzmir Işık Arşivi ${run}`, 2025);
  await addEvent(noResultSlug, `Sonuçsuz Arşiv ${run}`, 2025);
  await addEvent(publishedSlug, `Yayındaki Etkinlik ${run}`, 2026, { status: 'published' });
  const archiveSettings = {
    stages: [{ name: `Sentetik Aşama ${run}`, startDate: '2025-06-01', endDate: '2025-06-02' }],
    categories: [{ name: `Sentetik Kategori ${run}`, capacity: 24 }],
    calendar: [{ label: `Sentetik Takvim ${run}`, date: '2025-06-03', details: 'Sentetik ayrıntı' }],
    sponsors: [{ name: `Sentetik Destekçi ${run}`, logoPath: '', website: '' }],
    instructors: [{ name: `PRIVATE_HIDDEN_INSTRUCTOR_${run}`, role: 'Eğitmen', bio: '' }],
    organizers: [{ name: `Sentetik Organizatör ${run}`, role: 'Organizatör', bio: '' }],
    faqs: [{ question: `Sentetik Soru ${run}`, answer: `Sentetik Yanıt ${run}` }],
    visibility: { public: true, showSponsors: true, showInstructors: false, showOrganizers: true, showCountdown: true },
  };
  await pool.query(`UPDATE events SET rules = $2, settings = $3::jsonb WHERE id = $1::bigint`, [
    eventId, `SYNTHETIC_PUBLIC_RULE_${run}`, JSON.stringify(archiveSettings),
  ]);
  const pageSlugs = [];
  for (let index = 0; index < 13; index += 1) {
    const slug = `archive-page-${run}-${index}`;
    pageSlugs.push(slug);
    await addEvent(slug, `Süzgeç Kayıt ${run} ${String(index).padStart(2, '0')}`, 2025);
  }
  const literalSlug = `archive-literal-${run}`;
  await addEvent(literalSlug, `Karakter %_ Arşivi ${run}`, 2024);
  const hiddenSlug = `archive-hidden-${run}`;
  await addEvent(hiddenSlug, `PRIVATE_LIST_${run}`, 2025, { isPublic: false });
  const draftSlug = `archive-draft-${run}`;
  await addEvent(draftSlug, `PRIVATE_DRAFT_${run}`, 2025, { status: 'draft' });

  const firstPage = await services.archive.listArchiveEvents(services.archive.parseArchiveSearch({ year: '2025', q: 'SÜZGEÇ', page: '1' }));
  assert.equal(firstPage.total, 13);
  assert.equal(firstPage.events.length, 12);
  assert.equal(firstPage.page, 1);
  const secondPage = await services.archive.listArchiveEvents(services.archive.parseArchiveSearch({ year: '2025', q: 'SÜZGEÇ', page: '2' }));
  assert.equal(secondPage.events.length, 1);
  assert.equal(secondPage.page, 2);
  assert.notEqual(firstPage.events[0].id, secondPage.events[0].id);
  const turkishSearch = await services.archive.listArchiveEvents(services.archive.parseArchiveSearch({ q: 'IŞIK' }));
  assert.deepEqual(turkishSearch.events.map((event) => event.slug), [archiveSlug]);
  const literalSearch = await services.archive.listArchiveEvents(services.archive.parseArchiveSearch({ q: '%_' }));
  assert.deepEqual(literalSearch.events.map((event) => event.slug), [literalSlug], 'percent and underscore are literal search characters');
  const malformed = await services.archive.listArchiveEvents(services.archive.parseArchiveSearch({ year: 'twenty', page: '-99999999999999999999' }));
  assert.equal(malformed.page, 1);
  const outOfRange = await services.archive.listArchiveEvents(services.archive.parseArchiveSearch({ q: 'SÜZGEÇ', page: '99999999' }));
  assert.equal(outOfRange.page, 2);
  assert.equal(outOfRange.events.length, 1);
  const hiddenResult = await services.archive.listArchiveEvents(services.archive.parseArchiveSearch({ q: 'PRIVATE_LIST_' + run }));
  assert.equal(hiddenResult.total, 0, 'closed archives are not listed');
  assert.equal(await services.archive.getArchiveDetails(hiddenSlug), null, 'closed archive details return not found');
  assert.equal(await services.archive.getArchiveDetails(draftSlug), null, 'draft event details return not found');

  await pool.query(
    `INSERT INTO "user" (id, name, email, "emailVerified") VALUES ($1, 'Arşiv Yazarı', $2, true)`,
    [authorId, `archive-author-${run}@synthetic.invalid`],
  );
  await pool.query(`INSERT INTO user_profiles (user_id, display_name, account_status) VALUES ($1, 'Arşiv Yazarı', 'active')`, [authorId]);

  const initialTheme = await pool.query(
    `SELECT theme.theme FROM events event JOIN event_theme_versions theme ON theme.id = event.current_theme_version_id WHERE event.id = $1::bigint`,
    [eventId],
  );
  const changedEventId = await addEvent(`archive-theme-change-${run}`, `Yeni Tema ${run}`, 2026, { status: 'published', isPublic: false });
  const changedTheme = {
    accentColor: '#a02020', backgroundColor: '#121212', surfaceColor: '#242424', textColor: '#ffffff',
    fontFamily: 'mono', homeLayout: 'compact', logoPath: '', coverPath: '', backgroundPath: '',
  };
  const newThemeVersion = await pool.query(
    `INSERT INTO event_theme_versions (event_id, version, theme, created_by) VALUES ($1::bigint, 2, $2::jsonb, $3) RETURNING id::text AS id`,
    [changedEventId, JSON.stringify(changedTheme), authorId],
  );
  await pool.query(`UPDATE events SET current_theme_version_id = $2::bigint WHERE id = $1::bigint`, [changedEventId, newThemeVersion.rows[0].id]);
  const oldThemeAfter = await pool.query(
    `SELECT theme.theme FROM events event JOIN event_theme_versions theme ON theme.id = event.current_theme_version_id WHERE event.id = $1::bigint`,
    [eventId],
  );
  assert.deepEqual(oldThemeAfter.rows[0].theme, initialTheme.rows[0].theme, 'changing another event theme leaves archive theme history unchanged');

  const port = await reservePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, [nextExecutable, 'start', '--hostname', '127.0.0.1', '--port', String(port)], {
    cwd: root,
    env: { ...process.env, BETTER_AUTH_URL: baseUrl, BETTER_AUTH_TRUSTED_PROXIES: '127.0.0.1', NEXT_TELEMETRY_DISABLED: '1' },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  childProcesses.push(child);
  let logs = '';
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => { logs = `${logs}${chunk}`.slice(-6000); });
  await waitForServer(child, baseUrl, () => logs);

  async function createSignedInRole(roleCode, label, ip) {
    const email = `${label}.${run}@synthetic.test`;
    const password = `Synthetic-${run}-Pass!`;
    const signUp = await fetch(`${baseUrl}/api/auth/sign-up/email`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: baseUrl, 'x-forwarded-for': ip },
      body: JSON.stringify({ name: `Sentetik ${label}`, email, password }),
    });
    const signupBody = await signUp.json();
    assert.equal(signUp.status, 200, `synthetic ${roleCode} signup succeeds`);
    const userId = signupBody.user.id;
    await pool.query(`UPDATE user_profiles SET account_status = 'active' WHERE user_id = $1`, [userId]);
    await pool.query(
      `INSERT INTO event_memberships (event_id, user_id, role_code) VALUES ($1::bigint, $2, $3)`,
      [eventId, userId, roleCode],
    );
    const login = await fetch(`${baseUrl}/api/auth/sign-in/email`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: baseUrl, 'x-forwarded-for': ip },
      body: JSON.stringify({ email, password }),
    });
    assert.equal(login.status, 200, `synthetic ${roleCode} signin succeeds`);
    const cookie = cookieFrom(login);
    assert.match(cookie, /better-auth\.session_token=/);
    return { userId, email, cookie };
  }

  const participant = await createSignedInRole('participant', 'katilimci', `198.51.100.${randomInt(20, 255)}`);
  const jury = await createSignedInRole('jury', 'juri', `198.51.100.${randomInt(20, 255)}`);
  await pool.query(
    `INSERT INTO event_applications (event_id, applicant_user_id, full_name, student_number, phone, university_email,
      email_mailbox_channel, faculty, department, class_year, gpa, category, application_status)
     VALUES ($1::bigint, $2, $3, $4, $5, $6, 'baun_student_mail', 'Sentetik Fakülte', 'Sentetik Bölüm', 3, 3.2, 'Sentetik', 'accepted')`,
    [eventId, participant.userId, `PRIVATE_FULL_NAME_${run}`, `PRIV${run}`, '+905551234567', `participant${run}@baun.edu.tr`],
  );

  const teamId = (await pool.query(
    `INSERT INTO event_teams (event_id, generation, name, created_by) VALUES ($1::bigint, 1, 'Arşiv Takımı', $2) RETURNING id::text AS id`,
    [eventId, authorId],
  )).rows[0].id;
  await pool.query(
    `INSERT INTO event_team_memberships (event_id, team_id, user_id, role_type) VALUES ($1::bigint, $2::bigint, $3, 'programmer')`,
    [eventId, teamId, participant.userId],
  );
  const gameId = (await pool.query(
    `INSERT INTO event_games (event_id, team_id, slug) VALUES ($1::bigint, $2::bigint, $3) RETURNING id::text AS id`,
    [eventId, teamId, `archive-game-${run}`],
  )).rows[0].id;
  const versionId = (await pool.query(
    `INSERT INTO event_game_versions (event_id, game_id, version_number, submitted_by, submission_key, snapshot)
     VALUES ($1::bigint, $2::bigint, 1, $3, $4, $5::jsonb) RETURNING id::text AS id`,
    [eventId, gameId, participant.userId, 'archive-game-sub-' + run, JSON.stringify({ title: 'Arşiv Oyunu', shortDescription: 'Yayımlanan sentetik oyun.' })],
  )).rows[0].id;
  await pool.query(`UPDATE event_games SET pinned_version_id = $2::bigint, published_version_id = $2::bigint, published_at = clock_timestamp() WHERE id = $1::bigint`, [gameId, versionId]);
  const demoGameId = (await pool.query(
    `INSERT INTO event_games (event_id, slug, is_demo) VALUES ($1::bigint, $2, true) RETURNING id::text AS id`,
    [eventId, `archive-demo-game-${run}`],
  )).rows[0].id;
  const demoVersionId = (await pool.query(
    `INSERT INTO event_game_versions (event_id, game_id, version_number, submitted_by, submission_key, snapshot)
     VALUES ($1::bigint, $2::bigint, 1, $3, $4, $5::jsonb) RETURNING id::text AS id`,
    [eventId, demoGameId, participant.userId, 'archive-demo-sub-' + run, JSON.stringify({ title: `Sentetik Demo Oyunu ${run}`, shortDescription: 'Yayımlanan sentetik demo.' })],
  )).rows[0].id;
  await pool.query(`UPDATE event_games SET pinned_version_id = $2::bigint, published_version_id = $2::bigint, published_at = clock_timestamp() WHERE id = $1::bigint`, [demoGameId, demoVersionId]);
  await pool.query(
    `INSERT INTO training_sessions (event_id, title, starts_at, location, planned_minutes, created_by)
     VALUES ($1::bigint, 'Arşiv Eğitimi', '2025-06-10 10:00:00+03', 'Sentetik salon', 60, $2)`,
    [eventId, authorId],
  );
  await pool.query(
    `INSERT INTO event_jury_evaluations (event_id, game_id, pinned_version_id, jury_user_id, private_note, status)
     VALUES ($1::bigint, $2::bigint, $3::bigint, $4, $5, 'draft')`,
    [eventId, gameId, versionId, jury.userId, `PRIVATE_JURY_NOTE_${run}`],
  );

  const privateResult = [{ gameId, slug: `archive-game-${run}`, title: `PRIVATE_UNPUBLISHED_RESULT_${run}`, score: '999.00', rank: 1 }];
  await pool.query(
    `INSERT INTO event_result_snapshots (event_id, snapshot_number, status, results, awards, rubric_snapshot, finalized_by)
     VALUES ($1::bigint, 1, 'finalized', $2::jsonb, '[]'::jsonb, '[]'::jsonb, $3)`,
    [eventId, JSON.stringify(privateResult), authorId],
  );
  const publicResult = [{
    gameId, slug: `archive-game-${run}`, title: 'Arşiv Oyunu', versionId, versionNumber: 1,
    teamId, teamName: 'Arşiv Takımı', members: [], score: '88.50', criterionAverages: { quality: '8.50' },
    rank: 1, tied: false, evaluationCount: 1,
  }];
  const publicAward = [{
    categoryKey: 'rank_1', categoryLabel: 'Birincilik', kind: 'rank', gameId,
    gameSlug: `archive-game-${run}`, gameTitle: 'Arşiv Oyunu', teamName: 'Arşiv Takımı', reason: 'Sentetik ödül', rank: 1,
  }];
  await pool.query(
    `INSERT INTO event_result_snapshots (event_id, snapshot_number, status, results, awards, rubric_snapshot, finalized_by, publish_at, published_by, published_at)
     VALUES ($1::bigint, 2, 'published', $2::jsonb, $3::jsonb, '[]'::jsonb, $4, clock_timestamp(), $4, clock_timestamp())`,
    [eventId, JSON.stringify(publicResult), JSON.stringify(publicAward), authorId],
  );

  const visiblePhotoUrls = [];
  for (let index = 0; index < 13; index += 1) {
    const postId = (await pool.query(
      `INSERT INTO social_posts (event_id, author_user_id, caption, visibility, moderation_status)
       VALUES ($1::bigint, $2, $3, 'public', 'visible') RETURNING id::text AS id`,
      [eventId, authorId, `Visible synthetic post ${index}`],
    )).rows[0].id;
    const photoId = randomUUID();
    await pool.query(
      `INSERT INTO social_media_files (id, event_id, uploaded_by, purpose, post_id, original_name, storage_relative_path,
        detected_mime_type, byte_size, sha256, scan_status, scan_adapter)
       VALUES ($1::uuid, $2::bigint, $3, 'post_photo', $4::bigint, 'visible.png', $5, 'image/png', 512, $6, 'clean', 'synthetic_dev')`,
      [photoId, eventId, authorId, postId, randomUUID().replaceAll('-', '') + '.img', 'a'.repeat(64)],
    );
    visiblePhotoUrls.push(`/api/events/${archiveSlug}/social/media/${photoId}`);
  }
  const hiddenPostId = (await pool.query(
    `INSERT INTO social_posts (event_id, author_user_id, caption, visibility, moderation_status, hidden_at, hidden_by, hidden_reason)
     VALUES ($1::bigint, $2, $3, 'public', 'hidden', clock_timestamp(), $2, 'Sentetik gizlilik testi') RETURNING id::text AS id`,
    [eventId, authorId, `PRIVATE_HIDDEN_POST_${run}`],
  )).rows[0].id;
  const hiddenPhotoId = randomUUID();
  await pool.query(
    `INSERT INTO social_media_files (id, event_id, uploaded_by, purpose, post_id, original_name, storage_relative_path,
      detected_mime_type, byte_size, sha256, scan_status, scan_adapter)
     VALUES ($1::uuid, $2::bigint, $3, 'post_photo', $4::bigint, 'hidden.png', $5, 'image/png', 512, $6, 'clean', 'synthetic_dev')`,
    [hiddenPhotoId, eventId, authorId, hiddenPostId, randomUUID().replaceAll('-', '') + '.img', 'b'.repeat(64)],
  );
  const hiddenPhotoUrl = `/api/events/${archiveSlug}/social/media/${hiddenPhotoId}`;

  const details = await services.archive.getArchiveDetails(archiveSlug);
  assert.ok(details);
  const dbCounts = await pool.query(
    `SELECT
      (SELECT count(DISTINCT user_id)::int FROM event_memberships WHERE event_id = $1::bigint AND role_code = 'participant' AND status = 'active') AS participants,
      (SELECT count(*)::int FROM event_teams WHERE event_id = $1::bigint AND active) AS teams,
      (SELECT count(*)::int FROM event_games WHERE event_id = $1::bigint AND published_version_id IS NOT NULL) AS games`,
    [eventId],
  );
  assert.deepEqual(details.stats, {
    participantCount: dbCounts.rows[0].participants,
    teamCount: dbCounts.rows[0].teams,
    gameCount: dbCounts.rows[0].games,
  });
  assert.deepEqual(details.teams, ['Arşiv Takımı']);
  assert.deepEqual(details.games.map((game) => game.title), ['Arşiv Oyunu', `Sentetik Demo Oyunu ${run}`]);
  assert.equal(details.stats.gameCount, 2, 'published demo games are included in archive totals');
  assert.equal(details.games.find((game) => game.isDemo)?.slug, `archive-demo-game-${run}`);
  assert.deepEqual(details.training.map((session) => session.title), ['Arşiv Eğitimi']);
  assert.deepEqual(details.jury, ['Sentetik juri']);
  assert.equal(details.photos.length, 12, 'archive photo gallery is capped at twelve');
  assert.ok(details.photos.every((url) => visiblePhotoUrls.includes(url)));
  assert.equal(details.photos.includes(hiddenPhotoUrl), false, 'hidden social photos are excluded');
  assert.equal(JSON.stringify(details).includes(`PRIVATE_UNPUBLISHED_RESULT_${run}`), false, 'unpublished result snapshots stay private');

  const resultResponse = await services.eventRepository.findVisitorEventBySlug(archiveSlug);
  assert.equal(resultResponse.status, 'archived');
  const htmlResponse = await fetch(`${baseUrl}/events/${archiveSlug}`);
  assert.equal(htmlResponse.status, 200);
  const html = await htmlResponse.text();
  const mainHtml = html.slice(html.indexOf('<main'), html.indexOf('</main>'));
  const rscResponse = await fetch(`${baseUrl}/events/${archiveSlug}`, { headers: { RSC: '1' } });
  assert.equal(rscResponse.status, 200);
  const rsc = await rscResponse.text();
  const privateTokens = [
    `PRIVATE_EVENT_EMAIL_${run}`, `PRIVATE_HIDDEN_INSTRUCTOR_${run}`, `PRIVATE_FULL_NAME_${run}`,
    `PRIV${run}`, '+905551234567', participant.email, `participant${run}@baun.edu.tr`, `PRIVATE_JURY_NOTE_${run}`,
    `PRIVATE_UNPUBLISHED_RESULT_${run}`, `PRIVATE_HIDDEN_POST_${run}`, hiddenPhotoId,
  ];
  for (const [role, cookie] of [['visitor', ''], ['participant', participant.cookie], ['jury', jury.cookie]]) {
    const page = role === 'visitor' ? html : await (await fetch(`${baseUrl}/events/${archiveSlug}`, { headers: { cookie } })).text();
    const stream = role === 'visitor' ? rsc : await (await fetch(`${baseUrl}/events/${archiveSlug}`, { headers: { cookie, RSC: '1' } })).text();
    for (const token of privateTokens) {
      assert.equal(page.includes(token), false, `${role} HTML excludes ${token}`);
      assert.equal(stream.includes(token), false, `${role} RSC excludes ${token}`);
    }
    assert.match(page, /Arşiv Oyunu/);
    assert.match(stream, /Arşiv Oyunu/);
  }
  assert.match(html, /Arşiv Takımı/);
  assert.match(html, /Jüri üyeleri/);
  assert.match(html, /Eğitim programı/);
  assert.match(html, new RegExp(`SYNTHETIC_PUBLIC_RULE_${run}`));
  assert.match(html, new RegExp(`Sentetik Aşama ${run}`));
  assert.match(html, new RegExp(`Sentetik Kategori ${run}`));
  assert.match(html, new RegExp(`Sentetik Takvim ${run}`));
  assert.match(html, new RegExp(`Sentetik Soru ${run}`));
  assert.match(html, new RegExp(`Sentetik Yanıt ${run}`));
  assert.match(html, new RegExp(`Sentetik Demo Oyunu ${run}`));
  assert.match(html, /· Demo/);
  assert.match(html, new RegExp(`Sentetik Organizatör ${run}`));
  assert.match(html, new RegExp(`Sentetik Destekçi ${run}`));
  assert.equal(mainHtml.split(`Sentetik Organizatör ${run}`).length - 1, 1, 'archive common organizer section renders once');
  assert.equal(mainHtml.split(`Sentetik Destekçi ${run}`).length - 1, 1, 'archive common sponsor section renders once');
  assert.equal(html.includes(`PRIVATE_EVENT_EMAIL_${run}`), false, 'archive HTML excludes event contact email');
  assert.equal(html.includes(hiddenPhotoId), false);

  function assertActionsAreInsideMain(pageHtml, label) {
    const mainStart = pageHtml.indexOf('<main');
    const mainEnd = pageHtml.indexOf('</main>', mainStart);
    const actions = pageHtml.indexOf('aria-label="Etkinlik bağlantıları"');
    const footer = pageHtml.indexOf('<footer', mainEnd);
    assert.ok(mainStart >= 0 && mainEnd > mainStart, `${label} has a main element`);
    assert.ok(actions > mainStart && actions < mainEnd, `${label} links are at the end of main content`);
    assert.ok(footer > mainEnd, `${label} links are above the footer`);
  }

  assertActionsAreInsideMain(html, 'archive event');
  const noResultsHtml = await (await fetch(`${baseUrl}/events/${noResultSlug}`)).text();
  assert.doesNotMatch(noResultsHtml, /Jüri ve sonuçlar|Sonuçlar henüz yayımlanmadı/, 'archives without published results omit the empty results section');
  assertActionsAreInsideMain(noResultsHtml, 'archive without results');
  const publishedHtml = await (await fetch(`${baseUrl}/events/${publishedSlug}`)).text();
  assertActionsAreInsideMain(publishedHtml, 'published event');
});
