import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, readdir, rm, truncate, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { crc32 } from 'node:zlib';
import { makePasswordHash, signCookiePayload, verifyCookiePayload, verifyPassword } from '../scripts/teacher-demo/password.mjs';
import { isSandboxedGameRequest, resolveGateSessionCookie, resolveRequestOrigin } from '../scripts/teacher-demo/gate-policy.mjs';
import { assertGeneratedDatabaseName, isGeneratedDatabaseName } from '../scripts/teacher-demo/config-policy.mjs';
import { doorSessionExpired, gameOnlyLimitReached, GAME_ONLY_LIMIT_MS, idleResetDue, istanbulDate, nextIstanbulFour, IDLE_LIMIT_MS, SESSION_LIMIT_MS } from '../scripts/teacher-demo/schedule.mjs';
import { createUploadLimit, readStorageLimitBytes, uploadBytes } from '../scripts/teacher-demo/upload-limit.mjs';
import { resolveSyntheticScanAdapter } from '../src/lib/demo/synthetic-scan-policy.mjs';

function minimalHtml5Zip() {
  const name = Buffer.from('index.html');
  const data = Buffer.from('<!doctype html><title>Sentetik Hoca Oyunu</title><p>Demo</p>');
  const checksum = crc32(data);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(0, 6);
  local.writeUInt16LE(0, 8);
  local.writeUInt32LE(checksum, 14);
  local.writeUInt32LE(data.length, 18);
  local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(name.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt16LE(0, 8);
  central.writeUInt16LE(0, 10);
  central.writeUInt32LE(checksum, 16);
  central.writeUInt32LE(data.length, 20);
  central.writeUInt32LE(data.length, 24);
  central.writeUInt16LE(name.length, 28);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.length + name.length, 12);
  end.writeUInt32LE(local.length + name.length + data.length, 16);
  return Buffer.concat([local, name, data, central, name, end]);
}

test('teacher gate scrypt and signed-cookie policy', async () => {
  const password = 'SyntheticTeacherPassword!2026';
  const hash = await makePasswordHash(password);
  assert.match(hash, /^scrypt\$32768\$8\$1\$/);
  assert.equal(await verifyPassword(password, hash), true);
  assert.equal(await verifyPassword(`${password}wrong`, hash), false);
  const cookie = signCookiePayload({ nonce: 'synthetic-cookie-nonce', issuedAt: Date.now() }, hash);
  assert.ok(verifyCookiePayload(cookie, hash));
  assert.equal(verifyCookiePayload(cookie, await makePasswordHash(password)), null);
  const sessions = new Map();
  assert.equal(resolveGateSessionCookie(null, hash, sessions), null);
  const payload = { nonce: 'session-map-check', issuedAt: Date.now() };
  const mappedCookie = signCookiePayload(payload, hash);
  assert.equal(resolveGateSessionCookie(mappedCookie, hash, sessions), null);
  sessions.set((await import('node:crypto')).createHash('sha256').update(payload.nonce).digest('hex'), { issuedAt: payload.issuedAt });
  assert.ok(resolveGateSessionCookie(mappedCookie, hash, sessions));
});

test('reset deletion accepts only generated database names', () => {
  const safe = 'gamejam_teacher_old_0123456789abcdef0123';
  assert.equal(isGeneratedDatabaseName(safe), true);
  assert.equal(assertGeneratedDatabaseName(safe), safe);
  for (const unsafe of ['gamejam_teacher_platform', 'postgres', 'gamejam_teacher_old_../x', 'gamejam_teacher_old_0123']) {
    assert.equal(isGeneratedDatabaseName(unsafe), false);
    assert.throws(() => assertGeneratedDatabaseName(unsafe), /silinemez/);
  }
});

test('the door answers only its configured public address and local names only in a local setup', () => {
  const site = 'https://hoca.example.test';
  assert.equal(resolveRequestOrigin('hoca.example.test', site, 3100), site);
  assert.equal(resolveRequestOrigin('HOCA.example.test', site, 3100), site);
  for (const host of ['other.example.test', 'hoca.example.test.attacker.invalid', 'localhost:3100', '127.0.0.1:3100', '', undefined]) {
    assert.equal(resolveRequestOrigin(host, site, 3100), null, String(host));
  }
  const local = 'http://127.0.0.1:3100';
  assert.equal(resolveRequestOrigin('localhost:3100', local, 3100), 'http://localhost:3100');
  assert.equal(resolveRequestOrigin('localhost:3101', local, 3100), null);
  assert.equal(resolveRequestOrigin('hoca.example.test', local, 3100), null);
});

test('only plain game file addresses may pass the door without its cookie', () => {
  assert.equal(isSandboxedGameRequest('GET', '/api/game-content/demo-yanki-saati.v1/public/game.js'), true);
  assert.equal(isSandboxedGameRequest('HEAD', '/api/game-content/12/public/ses%20dosyasi.ogg'), true);
  for (const [method, target] of [
    ['POST', '/api/game-content/12/public/game.js'],
    ['GET', '/api/me'],
    ['GET', '/api/game-content'],
    ['GET', '/api/game-content/../me'],
    ['GET', '/api/game-content/12/%2e%2e/%2e%2e/me'],
    ['GET', '/api/game-content/12/..%2f..%2fme'],
    ['GET', '/api/game-content/12/x\\..\\..\\me'],
    ['GET', '//api/game-content/12/public/game.js'],
    ['GET', '/api/game-content/12//me'],
  ]) assert.equal(isSandboxedGameRequest(method, target), false, `${method} ${target}`);
});

test('idle and Istanbul 04:00 reset timing, session lifetime and game-only limit', () => {
  const now = Date.parse('2026-12-31T01:00:00.000Z');
  assert.equal(idleResetDue(now - IDLE_LIMIT_MS + 1, now), false);
  assert.equal(idleResetDue(now - IDLE_LIMIT_MS, now), true);
  assert.equal(doorSessionExpired(now - SESSION_LIMIT_MS + 1, now), false);
  assert.equal(doorSessionExpired(now - SESSION_LIMIT_MS, now), true);
  assert.equal(gameOnlyLimitReached(now - GAME_ONLY_LIMIT_MS + 1, now), false);
  assert.equal(gameOnlyLimitReached(now - GAME_ONLY_LIMIT_MS, now), true);
  assert.equal(istanbulDate(Date.parse('2026-12-31T20:59:00.000Z')), '2026-12-31');
  assert.equal(istanbulDate(Date.parse('2026-12-31T21:00:00.000Z')), '2027-01-01');
  assert.equal(nextIstanbulFour(new Date('2026-12-31T00:59:00.000Z')).toISOString(), '2026-12-31T01:00:00.000Z');
  assert.equal(nextIstanbulFour(new Date('2026-12-31T01:00:01.000Z')).toISOString(), '2027-01-01T01:00:00.000Z');
});

test('upload limit counts stored files and uploads in progress, but not small JSON requests', async () => {
  assert.equal(readStorageLimitBytes(undefined), 1024 ** 3);
  for (const value of ['0', '-1', '1.5', 'abc']) assert.throws(() => readStorageLimitBytes(value));
  const json = (length) => ({ 'content-type': 'application/json', 'content-length': String(length) });
  assert.equal(uploadBytes('GET', {}, 99), 0);
  assert.equal(uploadBytes('PUT', json(500), 99), 0);
  assert.equal(uploadBytes('POST', json(5_000_000), 99), 5_000_000);
  assert.equal(uploadBytes('POST', { 'transfer-encoding': 'chunked' }, 99), 99);

  const directory = await mkdtemp(path.join(os.tmpdir(), 'gamejam-upload-limit-'));
  try {
    await writeFile(path.join(directory, 'existing'), new Uint8Array(60));
    const accept = createUploadLimit({ directories: [directory, path.join(directory, 'missing')], limitBytes: 100, maxRequestBytes: 50 });
    const upload = (length) => ({ method: 'POST', headers: { 'content-type': 'application/zip', 'content-length': String(length) } });
    const first = new EventEmitter();
    assert.equal(await accept(upload(30), first), true);
    const second = new EventEmitter();
    assert.equal(await accept(upload(30), second), false);
    second.emit('close'); first.emit('close');
    assert.equal(await accept(upload(40), new EventEmitter()), true);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('synthetic_dev remains blocked in production outside teacher mode', () => {
  const previous = {
    node: process.env.NODE_ENV,
    app: process.env.APP_ENV,
    teacher: process.env.DEMO_TEACHER_MODE,
    readOnly: process.env.DEMO_READ_ONLY,
  };
  try {
    process.env.NODE_ENV = 'production';
    process.env.APP_ENV = 'production';
    process.env.DEMO_TEACHER_MODE = 'false';
    process.env.DEMO_READ_ONLY = 'false';
    assert.equal(resolveSyntheticScanAdapter('synthetic_dev'), null);
    process.env.DEMO_TEACHER_MODE = 'true';
    process.env.DEMO_READ_ONLY = 'false';
    assert.equal(resolveSyntheticScanAdapter('synthetic_dev'), 'teacher_demo_synthetic');
    process.env.DEMO_READ_ONLY = 'true';
    assert.throws(() => resolveSyntheticScanAdapter('synthetic_dev'), /aynı anda açılamaz/);
  } finally {
    if (previous.node === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = previous.node;
    if (previous.app === undefined) delete process.env.APP_ENV; else process.env.APP_ENV = previous.app;
    if (previous.teacher === undefined) delete process.env.DEMO_TEACHER_MODE; else process.env.DEMO_TEACHER_MODE = previous.teacher;
    if (previous.readOnly === undefined) delete process.env.DEMO_READ_ONLY; else process.env.DEMO_READ_ONLY = previous.readOnly;
  }
});

const baseUrl = process.env.DEMO_TEACHER_TEST_URL;
const upstreamUrl = process.env.DEMO_TEACHER_TEST_UPSTREAM_URL;
const doorPassword = process.env.DEMO_TEACHER_TEST_PASSWORD;
const shouldRunGateway = Boolean(baseUrl && upstreamUrl && doorPassword);

async function listFiles(directory) {
  const result = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) result.push(...await listFiles(fullPath));
    else result.push(fullPath);
  }
  return result;
}

function routeFromSource(filePath, appRoot) {
  const relative = path.relative(appRoot, filePath).replaceAll(path.sep, '/');
  const suffix = relative === 'page.tsx' ? 'page.tsx' : relative.endsWith('/page.tsx') ? '/page.tsx' : relative.endsWith('/route.ts') ? '/route.ts' : '';
  if (!suffix) return null;
  const routeParts = relative.slice(0, -suffix.length).split('/').filter((part) => part && !/^\(.+\)$/.test(part));
  const sample = (part) => {
    if (/^\[\.\.\./.test(part)) return 'demo';
    if (part === '[slug]') return 'demo-yarismasi-suruyor';
    if (/applicationId|userId|documentId|resourceId|fileId|versionId|gameId|commentId|postId|reportId|awardId|certificate/i.test(part)) return '1';
    return part.startsWith('[') ? 'demo' : part;
  };
  return `/${routeParts.map(sample).join('/')}`;
}

test('teacher gate blocks direct routes, changes all demo roles, resets data and rate limits spoofed IP attempts', {
  skip: !shouldRunGateway ? 'DEMO_TEACHER_TEST_URL, DEMO_TEACHER_TEST_UPSTREAM_URL and DEMO_TEACHER_TEST_PASSWORD are required.' : false,
}, async (t) => {
  const origin = new URL(baseUrl).origin;
  const jar = new Map();
  const cookieHeader = () => [...jar].map(([name, value]) => `${name}=${value}`).join('; ');
  const absorbCookies = (response) => {
    const cookies = response.headers.getSetCookie?.() ?? [response.headers.get('set-cookie')].filter(Boolean);
    for (const cookie of cookies) {
      const pair = cookie.split(';', 1)[0];
      const separator = pair.indexOf('=');
      if (separator < 1) continue;
      const name = pair.slice(0, separator);
      const value = pair.slice(separator + 1);
      if (!value || /max-age=0/i.test(cookie) || /expires=thu, 01 jan 1970/i.test(cookie)) jar.delete(name);
      else jar.set(name, value);
    }
  };
  const call = async (pathName, options = {}) => {
    const headers = new Headers(options.headers ?? {});
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(options.method ?? 'GET') && !headers.has('Origin')) headers.set('Origin', origin);
    if (options.cookie !== false && jar.size) headers.set('Cookie', cookieHeader());
    const response = await fetch(new URL(pathName, baseUrl), { ...options, headers, redirect: options.redirect ?? 'manual' });
    absorbCookies(response);
    return response;
  };
  const json = async (response) => response.json();
  const selectRole = async (key) => {
    const signedOut = await call('/api/auth/sign-out', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(signedOut.status, 200);
    const response = await call('/api/auth/demo-sign-in', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key }),
    });
    assert.equal(response.status, 200, `could not select ${key}`);
  };

  await t.test('password door and upstream isolation', async () => {
    assert.equal((await fetch(new URL('/healthz', baseUrl))).status, 200);
    assert.equal((await fetch(new URL('/api/me', baseUrl), { redirect: 'manual' })).status, 401);
    assert.equal((await fetch(new URL('/winner', baseUrl), { redirect: 'manual' })).status, 303);
    assert.equal((await fetch(new URL('/', upstreamUrl), { redirect: 'manual' })).status, 403);
    assert.equal((await fetch(new URL('/api/events/demo-yarismasi-suruyor/game/files', upstreamUrl), { redirect: 'manual' })).status, 403);
    assert.equal((await fetch(new URL('/api/events/demo-yarismasi-suruyor/game/files', upstreamUrl), { method: 'POST', body: '{}' })).status, 403);
    assert.equal((await fetch(new URL('/api/events/demo-yarismasi-suruyor/game/files', upstreamUrl), { method: 'OPTIONS', redirect: 'manual' })).status, 403);
    const wrong = await call('/__teacher/unlock', {
      method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'password=incorrect-synthetic-password', cookie: false,
    });
    const wrongText = await wrong.text();
    assert.equal(wrong.status, 401);
    assert.match(wrongText, /Parola yanlış veya giriş denemesi sınırına ulaşıldı/);
    const response = await call('/__teacher/unlock', {
      method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `password=${encodeURIComponent(doorPassword)}`, cookie: false,
    });
    assert.equal(response.status, 303);
    const gateCookie = response.headers.getSetCookie().find((value) => /gamejam_hoca=/.test(value));
    assert.ok(gateCookie);
    assert.match(gateCookie, /HttpOnly/i);
    assert.match(gateCookie, /Secure/i);
    assert.match(gateCookie, /SameSite=Lax/i);
    assert.doesNotMatch(gateCookie, /Domain=/i);
    assert.equal((await call('/hoca')).status, 200);
  });

  await t.test('all page and API paths discovered from source stay closed without the door cookie', async () => {
    const appRoot = fileURLToPath(new URL('../src/app/', import.meta.url));
    const sourceFiles = await listFiles(appRoot);
    const pagePaths = sourceFiles.filter((file) => file.endsWith('/page.tsx')).map((file) => routeFromSource(file, appRoot));
    const apiPaths = sourceFiles.filter((file) => file.includes(`${path.sep}api${path.sep}`) && file.endsWith('/route.ts')).map((file) => routeFromSource(file, appRoot));
    assert.ok(pagePaths.length > 10);
    assert.ok(apiPaths.length > 10);
    for (const route of pagePaths) {
      const response = await fetch(new URL(route, baseUrl), { redirect: 'manual' });
      assert.equal(response.status, route === '/' ? 200 : 303, `page route escaped the door: ${route}`);
    }
    for (const route of apiPaths) {
      for (const method of ['GET', 'POST']) {
        const response = await fetch(new URL(route, baseUrl), {
          method, redirect: 'manual', headers: method === 'POST' ? { 'Content-Type': 'application/json' } : undefined,
          body: method === 'POST' ? '{}' : undefined,
        });
        if (method === 'GET' && route.startsWith('/api/game-content/')) {
          assert.ok(response.status >= 400, `unknown game file must stay closed: ${route}`);
          continue;
        }
        assert.equal(response.status, 401, `${method} API route escaped the door: ${route}`);
      }
    }
  });

  const roles = [
    ['organizer', 'demo-organizer@gamejam.invalid', '/organizer/events'],
    ['instructor', 'demo-instructor@gamejam.invalid', '/events/demo-yarismasi-suruyor/training'],
    ['jury', 'demo-jury@gamejam.invalid', '/events/demo-yarismasi-suruyor/jury'],
    ['participant', 'demo-participant@gamejam.invalid', '/events/demo-yarismasi-suruyor/team'],
    ['participant-2', 'demo-participant-2@gamejam.invalid', '/events/demo-yarismasi-suruyor/team'],
    ['participant-3', 'demo-participant-3@gamejam.invalid', '/events/demo-yarismasi-suruyor/team'],
    ['applicant', 'demo-applicant@gamejam.invalid', '/events/demo-basvuru-acik/apply'],
  ];
  await t.test('every role opens its own page and previous application sessions end', async () => {
    for (const [key, email, startPage] of roles) {
      if (jar.has('gamejam_hoca') || jar.has('__Host-gamejam_hoca')) {
        const signedOut = await call('/api/auth/sign-out', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: '{}' });
        assert.equal(signedOut.status, 200);
        assert.equal((await call('/api/me')).status, 401);
      }
      const signedIn = await call('/api/auth/demo-sign-in', {
        method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ key }),
      });
      assert.equal(signedIn.status, 200, `role ${key} could not enter`);
      const principalResponse = await call('/api/me');
      assert.equal(principalResponse.status, 200);
      assert.equal((await json(principalResponse)).user.email, email);
      assert.equal((await call(startPage)).status, 200, `role ${key} start page failed`);
    }
    const inbox = await call('/api/me/demo-inbox');
    assert.equal(inbox.status, 200);
    const messages = (await json(inbox)).messages;
    assert.ok(Array.isArray(messages));
    assert.ok(messages.every((message) => !Object.hasOwn(message, 'recipientEmail')));
  });

  await t.test('a sandboxed game loads its files without cookies, unpublished versions stay closed', async () => {
    const file = '/api/game-content/demo-yanki-saati.v1/public/game.js';
    const asset = await fetch(new URL(file, baseUrl), { headers: { Origin: 'null' } });
    assert.equal(asset.status, 200);
    assert.equal(asset.headers.get('access-control-allow-origin'), '*');
    for (const closed of ['/api/game-content/999999/public/index.html', '/api/game-content/1/preview/index.html']) {
      assert.ok((await fetch(new URL(closed, baseUrl), { redirect: 'manual' })).status >= 400, closed);
    }
    assert.equal((await fetch(new URL('/api/me', baseUrl), { redirect: 'manual' })).status, 401);
  });

  await t.test('email/password entry and forged origins stay closed', async () => {
    const blocked = await call('/api/auth/%73ign-in/email', {
      method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: '{}',
    });
    assert.equal(blocked.status, 404);
    const forged = await call('/__teacher/reset', {
      method: 'POST', headers: { Origin: 'http://attacker.invalid', 'X-Forwarded-For': '203.0.113.45' }, body: '{}',
    });
    assert.equal(forged.status, 403);
  });

  await t.test('candidate applies, verifies mail, uploads a document; organizer reviews, scores and accepts; candidate confirms', async () => {
    const { Client } = await import('pg');
    const client = new Client({ connectionString: process.env.DEMO_TEACHER_TEST_DATABASE_URL });
    await client.connect();
    const event = await client.query("SELECT settings FROM events WHERE slug='demo-basvuru-acik'");
    const selection = await client.query("SELECT s.criteria, s.class_priority AS \"classPriority\", s.rejection_priority AS \"rejectionPriority\" FROM event_selection_settings s JOIN events e ON e.id=s.event_id WHERE e.slug='demo-basvuru-acik'");
    await client.end();
    assert.equal(event.rowCount, 1);
    assert.equal(selection.rowCount, 1);
    const applicantSettings = event.rows[0].settings;
    const configResponse = await call('/api/events/demo-basvuru-acik/application-config');
    assert.equal(configResponse.status, 200);
    const config = (await json(configResponse)).config;
    const faculty = config.facultiesDepartments[0];
    const run = Date.now().toString(36);
    const applicationInput = {
      fullName: 'Sentetik Hoca Akış Adayı',
      studentNumber: `HF${run}`,
      phone: '0500 000 11 22',
      universityEmail: `hoca-akis-${run}@ogr.balikesir.edu.tr`,
      faculty: faculty.faculty,
      department: faculty.departments[0],
      classYear: 2,
      gpa: 3.4,
      category: applicantSettings.categories[0].name,
      customAnswers: {},
    };
    const fieldConfig = config.fieldConfig;
    for (const [key, value] of Object.entries({
      githubUrl: 'https://example.invalid/repo',
      portfolioUrl: 'https://example.invalid/portfolio',
      experienceSummary: 'Sentetik başvuru denemesi.',
      toolsUsed: 'Sentetik araç bilgisi.',
      motivation: 'Hoca demosu için başvuru akışı.',
    })) if (fieldConfig[key]?.enabled) applicationInput[key] = value;
    for (const field of fieldConfig.customFields) applicationInput.customAnswers[field.key] = 'Sentetik demo yanıtı';

    const submitted = await call('/api/events/demo-basvuru-acik/applications/me', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(applicationInput),
    });
    const submittedPayload = await json(submitted);
    assert.equal(submitted.status, 201, submittedPayload?.error?.message ?? 'application submission failed');
    const ownApplication = submittedPayload.detail.application;
    const form = new FormData();
    form.set('documentKind', 'student_certificate');
    form.set('file', new Blob([Buffer.from('%PDF-1.7\nSYNTHETIC TEACHER DEMO\n%%EOF\n')], { type: 'application/pdf' }), 'sentetik-ogrenci-belgesi.pdf');
    const uploaded = await call('/api/events/demo-basvuru-acik/applications/me/documents', { method: 'POST', body: form });
    assert.equal(uploaded.status, 201);
    const document = (await json(uploaded)).document;
    assert.equal(document.scanStatus, 'clean');

    const inboxBeforeVerify = await call('/api/me/demo-inbox');
    assert.equal(inboxBeforeVerify.status, 200);
    const inboxPayload = await json(inboxBeforeVerify);
    const verificationMessage = inboxPayload.messages.find((message) => message.messageType === 'email_verification');
    assert.ok(verificationMessage, `the candidate sees their own verification message; types=${inboxPayload.messages.map((message) => message.messageType).join(',')}`);
    const verificationToken = /verifyToken=([a-f0-9]{48})/.exec(verificationMessage.bodyText)?.[1];
    assert.ok(verificationToken);
    const verified = await call('/api/events/demo-basvuru-acik/applications/me/verify-email', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: verificationToken }),
    });
    assert.equal(verified.status, 200);

    const signOutApplicant = await call('/api/auth/sign-out', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(signOutApplicant.status, 200);
    const organizerSignIn = await call('/api/auth/demo-sign-in', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key: 'organizer' }),
    });
    assert.equal(organizerSignIn.status, 200);
    const identity = {
      fullName: ownApplication.fullName,
      studentNumber: ownApplication.studentNumber,
      faculty: ownApplication.faculty,
      department: ownApplication.department,
      classYear: ownApplication.classYear,
    };
    const reviewed = await call(`/api/organizer/events/demo-basvuru-acik/applications/${ownApplication.id}/student-status`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ decision: 'verified', documentId: document.id, identity }),
    });
    assert.equal(reviewed.status, 200);

    const selectionView = await call('/api/organizer/events/demo-basvuru-acik/selection');
    assert.equal(selectionView.status, 200);
    const responseDeadline = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
    const settingsUpdated = await call('/api/organizer/events/demo-basvuru-acik/selection', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'settings', settings: {
        criteria: selection.rows[0].criteria,
        classPriority: Number(selection.rows[0].classPriority),
        rejectionPriority: Number(selection.rows[0].rejectionPriority),
        responseDeadline,
      } }),
    });
    const settingsPayload = await json(settingsUpdated);
    assert.equal(settingsUpdated.status, 200, settingsPayload?.error?.message ?? 'selection settings update failed');
    const scores = Object.fromEntries(selection.rows[0].criteria.map((criterion) => [criterion.key, 100]));
    const evaluation = await call('/api/organizer/events/demo-basvuru-acik/selection', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'evaluate', id: ownApplication.id, scores, note: 'Sentetik değerlendirme' }),
    });
    assert.equal(evaluation.status, 200);
    const accepted = await call('/api/organizer/events/demo-basvuru-acik/selection', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'decide', id: ownApplication.id, decision: 'accepted', reason: 'Sentetik hoca demo kabulü' }),
    });
    assert.equal(accepted.status, 200);

    const signOutOrganizer = await call('/api/auth/sign-out', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(signOutOrganizer.status, 200);
    const applicantSignIn = await call('/api/auth/demo-sign-in', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key: 'applicant' }),
    });
    assert.equal(applicantSignIn.status, 200);
    const invitationResponse = await call('/api/events/demo-basvuru-acik/participation');
    assert.equal(invitationResponse.status, 200);
    const invitation = (await json(invitationResponse)).invitation;
    assert.ok(invitation?.code);
    const confirmed = await call('/api/events/demo-basvuru-acik/participation', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: invitation.code, decision: 'confirm' }),
    });
    assert.equal(confirmed.status, 200);
  });

  await t.test('instructor records attendance and organizer completes a payout', async () => {
    await selectRole('instructor');
    const dashboard = await call('/api/events/demo-yarismasi-suruyor/training');
    assert.equal(dashboard.status, 200);
    const attendance = await call('/api/events/demo-yarismasi-suruyor/training', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'attendance', trainingId: '1', userId: 'demo-account-participant-2', status: 'present', correctionReason: 'Sentetik hoca demosu yoklama düzeltmesi' }),
    });
    assert.equal(attendance.status, 200);
    const { Client } = await import('pg');
    const client = new Client({ connectionString: process.env.DEMO_TEACHER_TEST_DATABASE_URL });
    await client.connect();
    const payout = await client.query("SELECT p.id::text AS id FROM instructor_payouts p JOIN events e ON e.id=p.event_id WHERE e.slug='demo-yarismasi-suruyor' AND p.status='approved' ORDER BY p.id LIMIT 1");
    await client.end();
    assert.equal(payout.rowCount, 1);
    await selectRole('organizer');
    const paid = await call('/api/events/demo-yarismasi-suruyor/payouts', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'paid', payoutId: payout.rows[0].id, explanation: 'Sentetik hoca demosu ödeme kaydı' }),
    });
    assert.equal(paid.status, 200);
  });

  await t.test('participant uploads and submits a game, another-team vote, jury score, organizer publication and certificate work', async () => {
    const now = Date.now();
    await selectRole('organizer');
    const votingSettings = await call('/api/events/demo-yarismasi-suruyor/votes/manage', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ startsAt: new Date(now - 60_000).toISOString(), endsAt: new Date(now + 60 * 60_000).toISOString() }),
    });
    assert.equal(votingSettings.status, 200);

    await selectRole('participant-2');
    const publicVotes = await call('/api/events/demo-yarismasi-suruyor/votes');
    assert.equal(publicVotes.status, 200);
    const votingData = await json(publicVotes);
    const otherTeamGame = votingData.games.find((game) => !game.isOwnTeam);
    assert.ok(otherTeamGame, 'another team has an already published hoca demo game');
    const voted = await call('/api/events/demo-yarismasi-suruyor/votes', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ gameId: otherTeamGame.gameId }),
    });
    assert.equal(voted.status, 200);

    const gameStateResponse = await call('/api/events/demo-yarismasi-suruyor/game');
    assert.equal(gameStateResponse.status, 200);
    const gameState = await json(gameStateResponse);
    const saveDraft = async (draft) => call('/api/events/demo-yarismasi-suruyor/game', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(draft),
    });
    const initialDraft = {
      ...gameState.draft,
      title: 'Sentetik Hoca Akış Oyunu',
      shortDescription: 'Yükleme ve yayın adımı için sentetik oyun.',
      description: 'Sadece hoca demosunda kullanılan kısa sentetik akış.',
      genre: 'Bulmaca',
      engine: 'HTML5',
      technologies: ['HTML', 'JavaScript'],
      instructions: 'Demo oyununu aç.',
      memberTasks: [],
      videoUrl: '', githubUrl: '', downloadUrl: '',
      coverFileId: null, screenshotFileIds: [], html5FileId: null, downloadFileId: null,
      draftRevision: gameState.draftRevision,
    };
    const firstSave = await saveDraft(initialDraft);
    assert.equal(firstSave.status, 200);
    const firstSaveBody = await json(firstSave);
    const uploaded = await call('/api/events/demo-yarismasi-suruyor/game/files', {
      method: 'POST',
      headers: { 'Content-Type': 'application/zip', 'x-game-file-kind': 'html5_zip', 'x-original-name': 'sentetik-hoca-oyunu.zip' },
      body: minimalHtml5Zip(),
    });
    assert.equal(uploaded.status, 200);
    const gameFile = await json(uploaded);
    assert.equal(gameFile.scanStatus, 'clean');
    const secondSave = await saveDraft({ ...initialDraft, html5FileId: gameFile.id, draftRevision: firstSaveBody.draftRevision });
    assert.equal(secondSave.status, 200);
    const savedDraft = await json(secondSave);
    const submitted = await call('/api/events/demo-yarismasi-suruyor/game/submit', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ submissionKey: `teacher-flow-${Date.now()}`, draftRevision: savedDraft.draftRevision }),
    });
    assert.equal(submitted.status, 200);
    const submittedVersion = await json(submitted);

    await selectRole('organizer');
    const ended = await call('/api/teacher/demo/events/demo-yarismasi-suruyor/finish-jam', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
    });
    assert.equal(ended.status, 200);
    const organizerGames = await call('/api/organizer/events/demo-yarismasi-suruyor/games');
    assert.equal(organizerGames.status, 200);
    const games = await json(organizerGames);
    const target = games.teams.find((team) => team.latestVersionId === submittedVersion.id);
    assert.ok(target?.gameId && target?.teamId);
    const pin = await call('/api/organizer/events/demo-yarismasi-suruyor/games', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'pin', teamId: target.teamId, versionId: submittedVersion.id, reason: 'Sentetik hoca demo jüri akışı' }),
    });
    assert.equal(pin.status, 200);
    const publication = await call('/api/organizer/events/demo-yarismasi-suruyor/games', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'publish', gameId: target.gameId, versionId: submittedVersion.id }),
    });
    assert.equal(publication.status, 200);

    const { Client } = await import('pg');
    const client = new Client({ connectionString: process.env.DEMO_TEACHER_TEST_DATABASE_URL });
    await client.connect();
    const rubric = await client.query("SELECT r.criteria FROM event_jury_rubrics r JOIN events e ON e.id=r.event_id WHERE e.slug='demo-yarismasi-suruyor'");
    const starter = await client.query("SELECT g.id::text AS \"gameId\" FROM event_games g JOIN events e ON e.id=g.event_id WHERE e.slug='demo-yarismasi-suruyor' AND g.slug='demo-yarisma-gece-pusulasi'");
    await client.end();
    assert.equal(rubric.rowCount, 1);
    assert.equal(starter.rowCount, 1);
    await selectRole('jury');
    const scores = Object.fromEntries(rubric.rows[0].criteria.map((criterion) => [criterion.key, Math.round((criterion.minScore + criterion.maxScore) / 2)]));
    for (const gameId of [target.gameId, starter.rows[0].gameId]) {
      const evaluation = await call(`/api/events/demo-yarismasi-suruyor/jury/evaluations/${gameId}`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ expectedRevision: 0, scores, submit: true, teamFeedback: 'Sentetik jüri değerlendirmesi', privateNote: '' }),
      });
      assert.equal(evaluation.status, 200);
    }

    await selectRole('organizer');
    const voteClose = await call('/api/events/demo-yarismasi-suruyor/votes/manage', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ startsAt: new Date(now - 60_000).toISOString(), endsAt: new Date(Date.now() - 2_000).toISOString() }),
    });
    assert.equal(voteClose.status, 200);
    const finalized = await call('/api/events/demo-yarismasi-suruyor/results/manage', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'finalize' }),
    });
    assert.equal(finalized.status, 201);
    const snapshot = await json(finalized);
    const resultsPublished = await call('/api/events/demo-yarismasi-suruyor/results/manage', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'publish', snapshotId: snapshot.id }),
    });
    assert.equal(resultsPublished.status, 200);
    const certificatesIssued = await call('/api/events/demo-yarismasi-suruyor/certificates/manage', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'issue', mode: 'batch', certificateType: 'participant' }),
    });
    assert.equal(certificatesIssued.status, 201);
    const certificateBatch = await json(certificatesIssued);
    assert.ok(certificateBatch.issuedCount > 0);
    await selectRole('participant-2');
    const myCertificates = await call('/api/events/demo-yarismasi-suruyor/certificates');
    assert.equal(myCertificates.status, 200);
    assert.ok((await json(myCertificates)).certificates.some((certificate) => certificate.certificateType === 'participant'));
  });

  const databaseUrl = process.env.DEMO_TEACHER_TEST_DATABASE_URL;
  const storageRoot = process.env.DEMO_TEACHER_TEST_STORAGE_ROOT;
  if (databaseUrl && storageRoot) {
    await t.test('a full upload area refuses files and leaves the rest of the site usable', async () => {
      await selectRole('participant-2');
      const filler = path.join(storageRoot, 'games', 'upload-limit.synthetic');
      await writeFile(filler, '');
      await truncate(filler, 1024 ** 3);
      const upload = () => call('/api/events/demo-yarismasi-suruyor/game/files', {
        method: 'POST',
        headers: { 'Content-Type': 'application/zip', 'x-game-file-kind': 'html5_zip', 'x-original-name': 'sentetik-sinir.zip' },
        body: minimalHtml5Zip(),
      });
      try {
        const refused = await upload();
        assert.equal(refused.status, 413);
        assert.equal((await json(refused)).error.code, 'DEMO_STORAGE_FULL');
        assert.equal((await call('/api/events/demo-yarismasi-suruyor/game')).status, 200);
        await selectRole('organizer');
        await selectRole('participant-2');
      } finally {
        await rm(filler);
      }
      assert.notEqual((await upload()).status, 413);
    });

    await t.test('manual reset swaps clean database and folders, ends role sessions and keeps the door open', async () => {
      const { Client } = await import('pg');
      const fs = await import('node:fs/promises');
      const unrelatedDatabase = `gamejam_teacher_unrelated_${Date.now().toString(36).padStart(20, '0').slice(-20)}`;
      const unrelatedFolder = path.join(storageRoot, 'unrelated-preserved');
      const adminUrl = new URL(databaseUrl);
      adminUrl.pathname = '/postgres';
      const admin = new Client({ connectionString: adminUrl.toString() });
      await admin.connect();
      await admin.query(`CREATE DATABASE "${unrelatedDatabase}"`);
      await admin.end();
      const unrelated = new Client({ connectionString: (() => { const url = new URL(databaseUrl); url.pathname = `/${unrelatedDatabase}`; return url.toString(); })() });
      await unrelated.connect();
      await unrelated.query('CREATE TABLE preservation_marker(value text)');
      await unrelated.query("INSERT INTO preservation_marker VALUES ('SYNTHETIC-KEEP')");
      await unrelated.end();
      await fs.mkdir(unrelatedFolder, { mode: 0o700 });
      const unrelatedFile = path.join(unrelatedFolder, 'preserve.txt');
      await writeFile(unrelatedFile, 'SYNTHETIC-KEEP');
      const client = new Client({ connectionString: databaseUrl });
      await client.connect();
      const original = await client.query("SELECT description FROM events WHERE slug='demo-basvuru-acik'");
      assert.equal(original.rowCount, 1);
      const baselineDescription = original.rows[0].description;
      await client.query("UPDATE events SET description='SYNTHETIC-RESET-CHECK' WHERE slug='demo-basvuru-acik'");
      const sentinel = path.join(storageRoot, 'games', 'teacher-reset-sentinel.synthetic');
      await writeFile(sentinel, 'synthetic reset sentinel');
      await client.end();

      const reset = await call('/__teacher/reset', {
        method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: '{}',
      });
      assert.equal(reset.status, 202);
      let ready = false;
      let readyHealth = null;
      for (let attempt = 0; attempt < 240; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 250));
        const health = await fetch(new URL('/healthz', baseUrl));
        if (health.ok) { ready = true; readyHealth = await health.json(); break; }
      }
      assert.equal(ready, true, 'reset did not restore the teacher service');
      assert.ok(Number.isFinite(readyHealth?.durationMs));
      assert.ok(readyHealth.durationMs < 15_000, `prepared reset took ${readyHealth.durationMs} ms`);
      assert.equal((await call('/hoca')).status, 200, 'the teacher who pressed reset does not type the password again');
      assert.equal((await call('/api/me')).status, 401);
      assert.equal((await fetch(new URL('/api/me', baseUrl))).status, 401);
      const fresh = new Client({ connectionString: databaseUrl });
      await fresh.connect();
      const restored = await fresh.query("SELECT description FROM events WHERE slug='demo-basvuru-acik'");
      const seeded = await fresh.query("SELECT count(*)::int AS count FROM event_games WHERE is_demo");
      const starter = await fresh.query("SELECT g.published_version_id::text AS id FROM event_games g JOIN events e ON e.id=g.event_id WHERE e.slug='demo-yarismasi-suruyor' AND g.slug='demo-yarisma-gece-pusulasi'");
      await fresh.end();
      assert.equal(restored.rows[0]?.description, baselineDescription);
      assert.ok(Number(seeded.rows[0]?.count) > 0);
      assert.ok(starter.rows[0]?.id, 'teacher reset seeds one published game so participant voting can be tried');
      await assert.rejects(import('node:fs/promises').then(({ access }) => access(sentinel)));
      const unrelatedAfterReset = new Client({ connectionString: (() => { const url = new URL(databaseUrl); url.pathname = `/${unrelatedDatabase}`; return url.toString(); })() });
      await unrelatedAfterReset.connect();
      const preserved = await unrelatedAfterReset.query('SELECT value FROM preservation_marker');
      await unrelatedAfterReset.end();
      assert.equal(preserved.rows[0]?.value, 'SYNTHETIC-KEEP');
      await fs.access(unrelatedFile);
      let marker = null;
      for (let attempt = 0; attempt < 120; attempt += 1) {
        try { marker = JSON.parse(await fs.readFile(path.join(storageRoot, 'teacher-reset-prepared.json'), 'utf8')); break; } catch {}
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
      assert.match(marker?.id ?? '', /^[a-f0-9]{20}$/);
      const entries = await fs.readdir(storageRoot);
      assert.equal(entries.some((name) => /^reset-backup-[a-f0-9]{20}$/.test(name)), false);
      const stages = entries.filter((name) => /^reset-stage-[a-f0-9]{20}$/.test(name));
      assert.deepEqual(stages, [`reset-stage-${marker.id}`]);
      const adminAfter = new Client({ connectionString: adminUrl.toString() });
      await adminAfter.connect();
      await adminAfter.query(`DROP DATABASE "${unrelatedDatabase}"`);
      await adminAfter.end();
      await fs.rm(unrelatedFolder, { recursive: true, force: true });
    });
  } else {
    await t.test('manual reset', { skip: 'DEMO_TEACHER_TEST_DATABASE_URL and DEMO_TEACHER_TEST_STORAGE_ROOT are required.' }, () => {});
  }

  await t.test('per-address rate limit ignores spoofed forwarded addresses', async () => {
    const statuses = [];
    for (let attempt = 0; attempt < 12; attempt += 1) {
      const response = await call('/__teacher/unlock', {
        method: 'POST',
        headers: { Origin: origin, 'Content-Type': 'application/x-www-form-urlencoded', 'X-Forwarded-For': `198.51.100.${attempt + 1}` },
        body: 'password=wrong-synthetic-password', cookie: false,
      });
      statuses.push(response.status);
    }
    assert.equal(statuses[0], 401);
    assert.equal(statuses[10], 429);
    assert.equal(statuses[11], 429);
  });
});
