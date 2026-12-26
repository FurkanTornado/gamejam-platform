import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { config } from 'dotenv';
import { Pool } from 'pg';
import { crc32, deflateRawSync } from 'node:zlib';
import { seedSyntheticEvents } from '../scripts/seed.mjs';

config({ path: '.env.local' });

const root = fileURLToPath(new URL('../', import.meta.url));
const nextExecutable = fileURLToPath(new URL('../node_modules/next/dist/bin/next', import.meta.url));
const databaseUrl = process.env.DATABASE_URL;
assert.ok(databaseUrl, 'DATABASE_URL must use the isolated synthetic integration database');
const pool = new Pool({ connectionString: databaseUrl, max: 4 });
const methods = ['POST', 'PUT', 'PATCH', 'DELETE'];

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

async function waitForServer(child, url, logs) {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (child.exitCode !== null) throw new Error(`Next.js server stopped early: ${logs()}`);
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1200) });
      if (response.ok) return;
    } catch {
      // Wait for the local server to become available.
    }
    await delay(250);
  }
  throw new Error(`Next.js server did not start: ${logs()}`);
}

function cookieFrom(response) {
  return (response.headers.getSetCookie?.() ?? []).map((item) => item.split(';')[0]).join('; ');
}

async function request(baseUrl, pathname, { method = 'GET', cookie, origin = baseUrl, body, ip } = {}) {
  const headers = new Headers();
  if (origin) headers.set('origin', origin);
  if (cookie) headers.set('cookie', cookie);
  if (ip) headers.set('x-forwarded-for', ip);
  if (body !== undefined) headers.set('content-type', 'application/json');
  const response = await fetch(`${baseUrl}${pathname}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { response, text: await response.text() };
}

function zipFixture(files) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const [filename, source] of Object.entries(files)) {
    const name = Buffer.from(filename, 'utf8');
    const raw = Buffer.from(source, 'utf8');
    const compressed = deflateRawSync(raw);
    const checksum = crc32(raw);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(name.length, 26);
    localParts.push(local, name, compressed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(8, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, name);
    offset += local.length + name.length + compressed.length;
  }
  const localBytes = Buffer.concat(localParts);
  const centralBytes = Buffer.concat(centralParts);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(centralBytes.length, 12);
  end.writeUInt32LE(localBytes.length, 16);
  return Buffer.concat([localBytes, centralBytes, end]);
}

function localIstanbul(date) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Istanbul',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(date).map((part) => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

async function jsonRequest(baseUrl, pathname, options = {}) {
  const result = await request(baseUrl, pathname, options);
  let json = null;
  try { json = result.text ? JSON.parse(result.text) : null; } catch { /* keep plain response for failure context */ }
  assert.ok(result.response.status >= 200 && result.response.status < 300,
    `${options.method ?? 'GET'} ${pathname} returned ${result.response.status}: ${result.text}`);
  return json;
}

async function routeFiles(directory, prefix = '') {
  const found = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    const absolute = `${directory}/${entry.name}`;
    if (entry.isDirectory()) found.push(...await routeFiles(absolute, relative));
    else if (entry.isFile() && entry.name === 'route.ts') found.push(relative);
  }
  return found;
}

function endpointPath(routeFile, userId) {
  const placeholders = {
    '[slug]': 'yerel-game-jam-yayinlandi',
    '[userId]': userId,
    '[id]': '1',
    '[applicationId]': '1',
    '[commentId]': '1',
    '[documentId]': '00000000-0000-4000-8000-000000000001',
    '[evaluationId]': '1',
    '[fileId]': '00000000-0000-4000-8000-000000000001',
    '[gameId]': '1',
    '[materialId]': '1',
    '[postId]': '1',
    '[reportId]': '1',
    '[resourceId]': '1',
    '[versionId]': '1',
  };
  let pathname = `/api/${routeFile.replace(/\/route\.ts$/, '')}`;
  for (const [placeholder, value] of Object.entries(placeholders)) pathname = pathname.replaceAll(placeholder, encodeURIComponent(value));
  return pathname;
}

async function readApiWriteRoutes() {
  const files = await routeFiles(`${root}/src/app/api`);
  const writes = [];
  for (const routeFile of files) {
    if (routeFile === 'auth/[...all]/route.ts' || routeFile.includes('[...resource]')) continue;
    const source = await (await import('node:fs/promises')).readFile(`${root}/src/app/api/${routeFile}`, 'utf8');
    const exported = [...source.matchAll(/export\s+async\s+function\s+(POST|PUT|PATCH|DELETE)\s*\(/g)].map((match) => match[1]);
    for (const method of new Set(exported)) writes.push({ routeFile, method });
  }
  return writes;
}

test('API write routes reject missing sessions, unrelated roles, and foreign origins', async (t) => {
  await seedSyntheticEvents(pool);
  const runId = Date.now().toString(36);
  const email = `quality-outsider-${runId}@synthetic.invalid`;
  const password = `Synthetic!${runId}pass`;
  const port = await reservePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, [nextExecutable, 'start', '--hostname', '127.0.0.1', '--port', String(port)], {
    cwd: root,
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1', BETTER_AUTH_URL: baseUrl },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  let logs = '';
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => { logs = `${logs}${chunk}`.slice(-20000); });

  t.after(async () => {
    if (child.exitCode === null) {
      child.kill('SIGTERM');
      await Promise.race([
        new Promise((resolve) => child.once('exit', resolve)),
        delay(5000).then(() => child.kill('SIGKILL')),
      ]);
    }
    await pool.query('DELETE FROM audit_logs WHERE actor_user_id = $1 OR resource_id = $1', [testUserId]).catch(() => undefined);
    if (testUserId) await pool.query('DELETE FROM "user" WHERE "id" = $1', [testUserId]).catch(() => undefined);
    await pool.end();
  });

  await waitForServer(child, baseUrl, () => logs);
  const signup = await request(baseUrl, '/api/auth/sign-up/email', {
    method: 'POST',
    body: { name: 'Synthetic Unrelated User', email, password },
  });
  assert.equal(signup.response.status, 200, signup.text);
  const signupBody = JSON.parse(signup.text);
  const testUserId = signupBody.user?.id;
  assert.ok(testUserId);
  await pool.query("UPDATE user_profiles SET account_status = 'active' WHERE user_id = $1", [testUserId]);
  const signin = await request(baseUrl, '/api/auth/sign-in/email', {
    method: 'POST',
    body: { email, password },
  });
  assert.equal(signin.response.status, 200, signin.text);
  const cookie = cookieFrom(signin.response);
  assert.match(cookie, /better-auth\.session_token=/);

  const routes = await readApiWriteRoutes();
  assert.ok(routes.length >= 40, `expected a broad API write scan, found ${routes.length} routes`);
  const eventDate = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);
  const validCreatePayload = {
    slug: `security-probe-${runId}`,
    name: `Synthetic Security Probe ${runId}`,
    year: Number(eventDate.slice(0, 4)),
    eventDate,
    description: 'Synthetic request for organizer authorization coverage.',
  };

  for (const route of routes) {
    const pathname = endpointPath(route.routeFile, testUserId);
    const body = pathname === '/api/organizer/events' && route.method === 'POST' ? validCreatePayload : {};
    const noSession = await request(baseUrl, pathname, { method: route.method, body });
    assert.ok(noSession.response.status >= 400 && noSession.response.status < 500,
      `${route.method} ${pathname} accepted an unauthenticated write: ${noSession.response.status}`);

    const outsider = await request(baseUrl, pathname, { method: route.method, cookie, body });
    assert.ok(outsider.response.status >= 400 && outsider.response.status < 500,
      `${route.method} ${pathname} accepted an unrelated account role: ${outsider.response.status}`);

    const foreignOrigin = await request(baseUrl, pathname, {
      method: route.method,
      cookie,
      origin: 'https://outside.synthetic.invalid',
      body,
    });
    assert.equal(foreignOrigin.response.status, 403,
      `${route.method} ${pathname} accepted a foreign Origin`);
  }

  assert.doesNotMatch(logs, new RegExp(email.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.doesNotMatch(logs, new RegExp(password.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.doesNotMatch(logs, /postgres(?:ql)?:\/\/[^\s"']+|better-auth\.session_token=[A-Za-z0-9._-]+/i);
});

test('event, application, attendance, game, jury, voting, result, certificate, and archive work end to end through APIs', async (t) => {
  const lifecyclePool = new Pool({ connectionString: databaseUrl, max: 8 });
  const runId = Date.now().toString(36);
  const port = await reservePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, [nextExecutable, 'dev', '--hostname', '127.0.0.1', '--port', String(port)], {
    cwd: root,
    env: {
      ...process.env,
      NODE_ENV: 'development',
      GAMEJAM_NEXT_DIST_DIR: '.next-lifecycle',
      NEXT_TELEMETRY_DISABLED: '1',
      BETTER_AUTH_URL: baseUrl,
      DOCUMENT_SCANNER_ADAPTER: 'synthetic_dev',
      GAME_SCANNER_ADAPTER: 'synthetic_dev',
      SOCIAL_SCANNER_ADAPTER: 'synthetic_dev',
    },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  let logs = '';
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => { logs = `${logs}${chunk}`.slice(-12000); });

  t.after(async () => {
    if (child.exitCode === null) {
      child.kill('SIGTERM');
      await Promise.race([
        new Promise((resolve) => child.once('exit', resolve)),
        delay(5000).then(() => child.kill('SIGKILL')),
      ]);
    }
    await lifecyclePool.end();
  });

  await waitForServer(child, baseUrl, () => logs);

  async function makeAccount(label) {
    const email = `lifecycle-${label}-${runId}@synthetic.invalid`;
    const password = `Synthetic!${runId}${label}Pass`;
    const ip = `198.51.100.${10 + ['organizer', 'applicant', 'jury', 'voter'].indexOf(label)}`;
    const signup = await jsonRequest(baseUrl, '/api/auth/sign-up/email', {
      method: 'POST', ip,
      body: { name: `Synthetic ${label}`, email, password },
    });
    const userId = signup.user?.id;
    assert.ok(userId, `${label} account was created through the auth API`);
    await lifecyclePool.query("UPDATE user_profiles SET account_status = 'active' WHERE user_id = $1", [userId]);
    const signin = await request(baseUrl, '/api/auth/sign-in/email', {
      method: 'POST', ip,
      body: { email, password },
    });
    assert.equal(signin.response.status, 200, `${label} sign-in: ${signin.text}`);
    const cookie = cookieFrom(signin.response);
    assert.match(cookie, /better-auth\.session_token=/);
    return { id: userId, email, cookie };
  }

  const organizer = await makeAccount('organizer');
  await lifecyclePool.query("INSERT INTO user_global_roles (user_id, role_code) VALUES ($1, 'system_admin')", [organizer.id]);
  const applicant = await makeAccount('applicant');
  const jury = await makeAccount('jury');
  const voter = await makeAccount('voter');

  const eventDate = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
  const registrationOpenDate = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  const registrationCloseDate = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
  const slug = `lifecycle-${runId}`;
  const eventSettings = {
    categories: [{ name: 'Programlama', capacity: 5 }],
    visibility: { public: true, showSponsors: true, showInstructors: true, showOrganizers: true, showCountdown: true },
  };
  const createEvent = await jsonRequest(baseUrl, '/api/organizer/events', {
    method: 'POST', cookie: organizer.cookie,
    body: {
      slug,
      name: `Synthetic Lifecycle ${runId}`,
      year: Number(eventDate.slice(0, 4)),
      eventDate,
      registrationOpenDate,
      registrationCloseDate,
      description: 'Sentetik, yerel API yaşam döngüsü testi.',
      settings: eventSettings,
    },
  });
  assert.equal(createEvent.event.slug, slug);
  let managed = (await jsonRequest(baseUrl, `/api/organizer/events/${slug}`, { cookie: organizer.cookie })).event;
  managed = (await jsonRequest(baseUrl, `/api/organizer/events/${slug}`, {
    method: 'PATCH', cookie: organizer.cookie,
    body: { ...managed, status: 'published', expectedRevision: managed.revision },
  })).event;
  assert.equal(managed.status, 'published');

  const applicationInput = {
    fullName: 'Synthetic Lifecycle Applicant',
    studentNumber: `SYN-${runId}`,
    phone: '+905551112233',
    universityEmail: `lifecycle-${runId}@baun.edu.tr`,
    faculty: 'Mühendislik Fakültesi',
    department: 'Bilgisayar Mühendisliği',
    classYear: 3,
    gpa: 3.42,
    category: 'Programlama',
    githubUrl: '',
    portfolioUrl: '',
    experienceSummary: 'Kurgusal başvuru ve oyun akışı.',
    toolsUsed: 'Sentetik araçlar',
    motivation: 'Uçtan uca yerel doğrulama.',
    customAnswers: {},
  };
  const application = (await jsonRequest(baseUrl, `/api/events/${slug}/applications/me`, {
    method: 'POST', cookie: applicant.cookie, body: applicationInput,
  })).detail.application;
  assert.ok(application.id);

  const documentForm = new FormData();
  documentForm.set('documentKind', 'student_certificate');
  documentForm.set('file', new Blob(['%PDF-1.4\nSynthetic student status fixture\n%%EOF\n'], { type: 'application/pdf' }), 'synthetic-certificate.pdf');
  const documentResponse = await fetch(`${baseUrl}/api/events/${slug}/applications/me/documents`, {
    method: 'POST',
    headers: { origin: baseUrl, cookie: applicant.cookie },
    body: documentForm,
  });
  const uploadedDocument = await documentResponse.json();
  assert.equal(documentResponse.status, 201, JSON.stringify(uploadedDocument));
  assert.equal(uploadedDocument.document.scanStatus, 'clean');

  const outbox = await lifecyclePool.query(
    `SELECT body_text FROM email_outbox
     WHERE application_id = $1::bigint AND message_type = 'email_verification'
     ORDER BY id DESC LIMIT 1`,
    [application.id],
  );
  const verificationToken = outbox.rows[0]?.body_text.match(/Doğrulama kodu:\s*([a-f0-9]{48})/)?.[1];
  assert.ok(verificationToken, 'synthetic verification token was delivered to the local outbox');
  await jsonRequest(baseUrl, `/api/events/${slug}/applications/me/verify-email`, {
    method: 'POST', cookie: applicant.cookie, body: { token: verificationToken },
  });
  const identity = {
    fullName: applicationInput.fullName,
    studentNumber: applicationInput.studentNumber,
    faculty: applicationInput.faculty,
    department: applicationInput.department,
    classYear: applicationInput.classYear,
  };
  await jsonRequest(baseUrl, `/api/organizer/events/${slug}/applications/${application.id}/student-status`, {
    method: 'PATCH', cookie: organizer.cookie,
    body: { documentId: uploadedDocument.document.id, identity, decision: 'verified', note: 'Sentetik test belgesi doğrulandı.' },
  });

  const deadline = new Date(Date.now() + 86400000).toISOString();
  await jsonRequest(baseUrl, `/api/organizer/events/${slug}/selection`, {
    method: 'POST', cookie: organizer.cookie,
    body: {
      action: 'settings',
      settings: { criteria: [{ key: 'quality', label: 'Sentetik kalite', weight: 100 }], classPriority: 0, rejectionPriority: 0, responseDeadline: deadline },
    },
  });
  await jsonRequest(baseUrl, `/api/organizer/events/${slug}/selection`, {
    method: 'POST', cookie: organizer.cookie,
    body: { action: 'evaluate', id: application.id, scores: { quality: 90 }, note: 'Sentetik değerlendirme.' },
  });
  await jsonRequest(baseUrl, `/api/organizer/events/${slug}/selection`, {
    method: 'POST', cookie: organizer.cookie,
    body: { action: 'decide', id: application.id, decision: 'accepted', reason: '' },
  });
  const invitation = (await jsonRequest(baseUrl, `/api/events/${slug}/participation`, { cookie: applicant.cookie })).invitation;
  assert.ok(invitation?.code);
  await jsonRequest(baseUrl, `/api/events/${slug}/participation`, {
    method: 'POST', cookie: applicant.cookie, body: { code: invitation.code, decision: 'confirm' },
  });

  const startsAt = localIstanbul(new Date(Date.now() + 60 * 60 * 1000));
  const training = await jsonRequest(baseUrl, `/api/events/${slug}/training`, {
    method: 'POST', cookie: organizer.cookie,
    body: { action: 'create', title: 'Synthetic API Training', description: 'Attendance fixture.', startsAtLocal: startsAt, location: 'Synthetic Lab', plannedMinutes: 60, staff: [] },
  });
  await jsonRequest(baseUrl, `/api/events/${slug}/training`, {
    method: 'POST', cookie: organizer.cookie,
    body: { action: 'attendance', trainingId: training.id, userId: applicant.id, status: 'present', reason: '', correctionReason: '' },
  });

  await jsonRequest(baseUrl, `/api/organizer/events/${slug}/teams`, {
    method: 'POST', cookie: organizer.cookie,
    body: { teamCount: 1, minMembers: 1, maxMembers: 6, minProgrammers: 0, minDesigners: 0, roleCategories: { Programlama: 'programmer' } },
  });
  const teamPreview = await jsonRequest(baseUrl, `/api/organizer/events/${slug}/teams/preview`, {
    method: 'POST', cookie: organizer.cookie, body: {},
  });
  await jsonRequest(baseUrl, `/api/organizer/events/${slug}/teams/finalize`, {
    method: 'POST', cookie: organizer.cookie, body: { previewId: teamPreview.previewId, reason: 'Sentetik takım dağıtımı.' },
  });

  const jamStart = localIstanbul(new Date(Date.now() - 5 * 60 * 1000));
  const jamEnd = localIstanbul(new Date(Date.now() + 30 * 60 * 1000));
  await jsonRequest(baseUrl, `/api/organizer/events/${slug}/jam`, {
    method: 'POST', cookie: organizer.cookie,
    body: { theme: 'Sentetik ışık', description: 'API yaşam döngüsü.', rules: 'Kurgusal kurallar.', opensAt: '', startsAt: jamStart, endsAt: jamEnd },
  });
  const zip = zipFixture({
    'index.html': '<!doctype html><html lang="tr"><meta charset="utf-8"><title>Sentetik Oyun</title><script src="game.js"></script><body>Sentetik oyun</body></html>',
    'game.js': 'document.body.dataset.synthetic = "ready";',
  });
  const uploadResponse = await fetch(`${baseUrl}/api/events/${slug}/game/files`, {
    method: 'POST',
    headers: {
      origin: baseUrl,
      cookie: applicant.cookie,
      'x-game-file-kind': 'html5_zip',
      'x-original-name': encodeURIComponent('synthetic-game.zip'),
    },
    body: zip,
  });
  const gameFile = await uploadResponse.json();
  assert.equal(uploadResponse.status, 200, JSON.stringify(gameFile));
  const draft = await jsonRequest(baseUrl, `/api/events/${slug}/game`, {
    method: 'PUT', cookie: applicant.cookie,
    body: {
      title: 'Synthetic Lifecycle Game',
      shortDescription: 'Kurgusal oynanabilir oyun.',
      description: 'Yayımlanan sentetik oyun.',
      genre: 'Bulmaca', engine: 'Canvas', technologies: ['JavaScript'], instructions: 'Oyunu aç.',
      memberTasks: [], videoUrl: '', githubUrl: '', downloadUrl: '', coverFileId: null,
      screenshotFileIds: [], html5FileId: gameFile.id, downloadFileId: null, draftRevision: 0,
    },
  });
  const submitted = await jsonRequest(baseUrl, `/api/events/${slug}/game/submit`, {
    method: 'POST', cookie: applicant.cookie,
    body: { submissionKey: `lifecycle-${runId}`, draftRevision: draft.draftRevision },
  });
  const organizerGames = await jsonRequest(baseUrl, `/api/organizer/events/${slug}/games`, { cookie: organizer.cookie });
  const game = organizerGames.teams.find((team) => team.gameId);
  const version = organizerGames.versions.find((item) => item.id === submitted.id);
  assert.ok(game?.gameId && game?.slug && version?.id, 'submitted game and immutable version are visible to organizer API');

  await jsonRequest(baseUrl, `/api/events/${slug}/members`, {
    method: 'POST', cookie: organizer.cookie, body: { userId: jury.id, roleCode: 'jury' },
  });
  await jsonRequest(baseUrl, `/api/events/${slug}/members`, {
    method: 'POST', cookie: organizer.cookie, body: { userId: voter.id, roleCode: 'participant' },
  });

  await lifecyclePool.query(
    'UPDATE event_jam_settings SET ends_at = clock_timestamp() - interval \'1 minute\' WHERE event_id = (SELECT id FROM events WHERE slug = $1)',
    [slug],
  );
  await jsonRequest(baseUrl, `/api/organizer/events/${slug}/games`, {
    method: 'POST', cookie: organizer.cookie, body: { action: 'publish', gameId: game.gameId, versionId: version.id, reason: 'Sentetik yayın doğrulaması.' },
  });
  await jsonRequest(baseUrl, `/api/organizer/events/${slug}/games`, {
    method: 'POST', cookie: organizer.cookie, body: { action: 'pin-all' },
  });
  await jsonRequest(baseUrl, `/api/events/${slug}/jury/manage`, {
    method: 'PUT', cookie: organizer.cookie,
    body: { criteria: [{ key: 'quality', name: 'Kalite', description: 'Sentetik ölçüt.', minScore: 0, maxScore: 10, weight: 100 }] },
  });
  await jsonRequest(baseUrl, `/api/events/${slug}/jury/assignments`, {
    method: 'POST', cookie: organizer.cookie, body: { juryUserId: jury.id, scope: 'all' },
  });
  await jsonRequest(baseUrl, `/api/events/${slug}/jury/evaluations/${game.gameId}`, {
    method: 'PUT', cookie: jury.cookie,
    body: { scores: { quality: 9 }, teamFeedback: 'Sentetik oyun geri bildirimi.', privateNote: 'Sentetik özel not.', submit: true, expectedRevision: 0 },
  });

  await jsonRequest(baseUrl, `/api/events/${slug}/votes/manage`, {
    method: 'PUT', cookie: organizer.cookie,
    body: { startsAt: new Date(Date.now() - 60000).toISOString(), endsAt: new Date(Date.now() + 5 * 60000).toISOString() },
  });
  await jsonRequest(baseUrl, `/api/events/${slug}/votes`, {
    method: 'POST', cookie: voter.cookie, body: { gameId: game.gameId },
  });
  await lifecyclePool.query(
    'UPDATE event_voting_settings SET ends_at = clock_timestamp() - interval \'1 minute\' WHERE event_id = (SELECT id FROM events WHERE slug = $1)',
    [slug],
  );
  const finalized = await jsonRequest(baseUrl, `/api/events/${slug}/results/manage`, {
    method: 'POST', cookie: organizer.cookie, body: { action: 'finalize' },
  });
  await jsonRequest(baseUrl, `/api/events/${slug}/results/manage`, {
    method: 'POST', cookie: organizer.cookie, body: { action: 'publish', snapshotId: finalized.id },
  });

  const issued = await jsonRequest(baseUrl, `/api/events/${slug}/certificates/manage`, {
    method: 'POST', cookie: organizer.cookie,
    body: { action: 'issue', mode: 'single', userId: applicant.id, certificateType: 'participant' },
  });
  const certificateNumber = issued.certificates?.[0]?.certificateNumber;
  assert.ok(certificateNumber, 'participant certificate was issued through its API');

  managed = (await jsonRequest(baseUrl, `/api/organizer/events/${slug}`, { cookie: organizer.cookie })).event;
  await jsonRequest(baseUrl, `/api/organizer/events/${slug}`, {
    method: 'PATCH', cookie: organizer.cookie,
    body: { ...managed, status: 'archived', expectedRevision: managed.revision },
  });

  const publicResults = await jsonRequest(baseUrl, `/api/events/${slug}/results`);
  assert.equal(publicResults.published, true);
  assert.ok(publicResults.snapshot.results.some((result) => result.slug === game.slug && result.rank === 1));
  const certificate = await jsonRequest(baseUrl, `/api/certificates/${certificateNumber}`);
  assert.equal(certificate.status, 'valid');
  const gamePage = await request(baseUrl, `/api/game-content/${game.slug}.v${version.versionNumber}/public/index.html`);
  assert.equal(gamePage.response.status, 200, gamePage.text);
  assert.match(gamePage.text, /Sentetik oyun/);
  const archivePage = await request(baseUrl, '/archive');
  assert.equal(archivePage.response.status, 200);
  assert.match(archivePage.text, new RegExp(`Synthetic Lifecycle ${runId}`));
});
