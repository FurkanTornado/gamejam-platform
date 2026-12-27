import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readdir, readFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { config } from 'dotenv';
import { Pool } from 'pg';
import { seedDemoData } from '../scripts/seed-demo.mjs';

config({ path: '.env.local', override: false, quiet: true });

const root = fileURLToPath(new URL('../', import.meta.url));
const nextExecutable = fileURLToPath(new URL('../node_modules/next/dist/bin/next', import.meta.url));
const databaseUrl = process.env.DATABASE_URL;
const demoPassword = process.env.DEMO_ACCOUNT_PASSWORD || 'SynthDemoPicker!2026Pass';

assert.ok(databaseUrl, 'DATABASE_URL must point to the isolated integration database');
const parsedDbUrl = new URL(databaseUrl);
assert.ok(
  ['127.0.0.1', 'localhost', '[::1]'].includes(parsedDbUrl.hostname),
  'demo sign-in test only accepts a loopback PostgreSQL host',
);
assert.ok(
  ['/gamejam_g03_integration', '/gamejam_demo_sign_in'].includes(parsedDbUrl.pathname),
  `demo sign-in test only accepts its dedicated synthetic database, got ${parsedDbUrl.pathname}`,
);
assert.ok(demoPassword.length >= 10 && demoPassword.length <= 128, 'DEMO_ACCOUNT_PASSWORD must be 10-128 chars');

const EXPECTED_ACCOUNTS = [
  { key: 'organizer', email: 'demo-organizer@gamejam.invalid', redirectTo: '/organizer/events', label: 'Organizatör' },
  { key: 'instructor', email: 'demo-instructor@gamejam.invalid', redirectTo: '/events/demo-yarismasi-suruyor/training', label: 'Eğitmen' },
  { key: 'jury', email: 'demo-jury@gamejam.invalid', redirectTo: '/events/demo-yarismasi-suruyor/jury', label: 'Jüri' },
  { key: 'participant', email: 'demo-participant@gamejam.invalid', redirectTo: '/events/demo-yarismasi-suruyor/team', label: 'Katılımcı 1' },
  { key: 'participant-2', email: 'demo-participant-2@gamejam.invalid', redirectTo: '/events/demo-yarismasi-suruyor/team', label: 'Katılımcı 2' },
  { key: 'participant-3', email: 'demo-participant-3@gamejam.invalid', redirectTo: '/events/demo-yarismasi-suruyor/team', label: 'Katılımcı 3' },
  { key: 'applicant', email: 'demo-applicant@gamejam.invalid', redirectTo: '/events/demo-basvuru-acik/apply', label: 'Aday' },
];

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
      // Wait until the server is ready.
    }
    await delay(250);
  }
  throw new Error(`Next.js server did not become ready: ${getLogs()}`);
}

async function startServer(envOverrides) {
  const port = await reservePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  let logs = '';
  const child = spawn(process.execPath, [nextExecutable, 'start', '--hostname', '127.0.0.1', '--port', String(port)], {
    cwd: root,
    env: {
      ...process.env,
      NEXT_TELEMETRY_DISABLED: '1',
      BETTER_AUTH_URL: baseUrl,
      ...envOverrides,
    },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => { logs = `${logs}${chunk}`.slice(-12000); });
  await waitForServer(child, baseUrl, () => logs);
  return {
    baseUrl,
    getLogs: () => logs,
    stop: async () => {
      if (child.exitCode === null) {
        child.kill('SIGTERM');
        await Promise.race([
          new Promise((resolve) => child.once('exit', resolve)),
          delay(5000).then(() => child.kill('SIGKILL')),
        ]);
      }
    },
  };
}

function cookieFrom(response) {
  return (response.headers.getSetCookie?.() ?? []).map((item) => item.split(';')[0]).join('; ');
}

async function rawRequest(baseUrl, pathname, { method = 'GET', headers = {}, body } = {}) {
  const reqHeaders = new Headers(headers);
  if (!reqHeaders.has('origin') && method !== 'GET') reqHeaders.set('origin', baseUrl);
  const response = await fetch(`${baseUrl}${pathname}`, {
    method,
    headers: reqHeaders,
    body,
    redirect: 'manual',
  });
  const text = await response.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { response, text, json, cookie: cookieFrom(response) };
}

async function demoPost(baseUrl, payload, { ip, origin = baseUrl } = {}) {
  const headers = { 'content-type': 'application/json' };
  if (origin !== null) headers.origin = origin;
  if (ip) headers['x-forwarded-for'] = ip;
  return rawRequest(baseUrl, '/api/auth/demo-sign-in', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
}

async function walkFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  const files = [];
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await walkFiles(fullPath)));
    } else if (entry.isFile()) {
      files.push(fullPath);
    }
  }
  return files;
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

test('demo sign-in stays disabled by default and hides picker UI', async (t) => {
  const previousPassword = process.env.DEMO_ACCOUNT_PASSWORD;
  process.env.DEMO_ACCOUNT_PASSWORD = demoPassword;

  const pool = new Pool({ connectionString: databaseUrl, max: 2 });
  const client = await pool.connect();
  try {
    await seedDemoData(client);
  } finally {
    client.release();
  }
  t.after(async () => {
    if (previousPassword === undefined) delete process.env.DEMO_ACCOUNT_PASSWORD;
    else process.env.DEMO_ACCOUNT_PASSWORD = previousPassword;
    await pool.end();
  });

  const server = await startServer({
    DEMO_LOGIN_ENABLED: '',
    DEMO_ACCOUNT_PASSWORD: demoPassword,
  });
  t.after(() => server.stop());

  for (const pathname of ['/organizer/events', '/events/demo-basvuru-acik/apply']) {
    const html = await rawRequest(server.baseUrl, pathname);
    assert.equal(html.response.status, 200, `${pathname} failed: ${html.response.status}`);
    assert.doesNotMatch(html.text, /Hazır hesapla dene/);
    assert.doesNotMatch(html.text, new RegExp(escapeRegExp(demoPassword)));
  }

  const disabled = await demoPost(server.baseUrl, { key: 'organizer' }, { ip: '198.51.100.10' });
  assert.equal(disabled.response.status, 404, `expected 404 when disabled, got ${disabled.response.status}: ${disabled.text}`);
  assert.equal(disabled.cookie, '');

  const missingPasswordServer = await startServer({
    DEMO_LOGIN_ENABLED: 'true',
    DEMO_ACCOUNT_PASSWORD: '   ',
  });
  t.after(() => missingPasswordServer.stop());

  const missingPasswordHtml = await rawRequest(missingPasswordServer.baseUrl, '/organizer/events');
  assert.equal(missingPasswordHtml.response.status, 200);
  assert.doesNotMatch(missingPasswordHtml.text, /Hazır hesapla dene/);

  const missingPasswordPost = await demoPost(missingPasswordServer.baseUrl, { key: 'organizer' }, { ip: '198.51.100.11' });
  assert.equal(missingPasswordPost.response.status, 404);
  assert.equal(missingPasswordPost.cookie, '');
});

test('demo sign-in supports all seven allowlisted accounts, enforces security boundaries, and never leaks password', async (t) => {
  const previousPassword = process.env.DEMO_ACCOUNT_PASSWORD;
  process.env.DEMO_ACCOUNT_PASSWORD = demoPassword;

  const pool = new Pool({ connectionString: databaseUrl, max: 4 });
  const client = await pool.connect();
  try {
    await seedDemoData(client);
  } finally {
    client.release();
  }

  const server = await startServer({
    DEMO_LOGIN_ENABLED: 'true',
    DEMO_ACCOUNT_PASSWORD: demoPassword,
  });

  t.after(async () => {
    await server.stop();
    await pool.query(
      `UPDATE user_profiles
       SET account_status = 'active', deactivated_at = NULL, deactivated_by = NULL, updated_at = CURRENT_TIMESTAMP
       WHERE user_id = 'demo-account-jury'`,
    );
    await pool.query(`DELETE FROM "rateLimit"`).catch(() => {});
    if (previousPassword === undefined) delete process.env.DEMO_ACCOUNT_PASSWORD;
    else process.env.DEMO_ACCOUNT_PASSWORD = previousPassword;
    await pool.end();
  });

  // Ensure rateLimit table is clean for deterministic tests.
  await pool.query(`DELETE FROM "rateLimit"`).catch(() => {});

  const passwordRegex = new RegExp(escapeRegExp(demoPassword));

  // 1. Picker UI appears on shared sign-in pages above email field and leaks neither emails nor password.
  for (const pathname of ['/organizer/events', '/events/demo-basvuru-acik/apply', '/events/demo-yarismasi-suruyor/team']) {
    const page = await rawRequest(server.baseUrl, pathname);
    assert.equal(page.response.status, 200, `${pathname} failed`);
    const pickerIndex = page.text.indexOf('Hazır hesapla dene');
    const emailInputIndex = page.text.indexOf('name="email"');
    assert.ok(pickerIndex > -1, `picker missing on ${pathname}`);
    assert.ok(emailInputIndex > pickerIndex, `picker must appear above email field on ${pathname}`);
    assert.doesNotMatch(page.text, passwordRegex, `password leaked in HTML of ${pathname}`);
    for (const acc of EXPECTED_ACCOUNTS) {
      assert.match(page.text, new RegExp(escapeRegExp(acc.label)), `missing label ${acc.label} on ${pathname}`);
      assert.doesNotMatch(page.text, new RegExp(escapeRegExp(acc.email)), `email ${acc.email} leaked in HTML of ${pathname}`);
    }

    const rscResponse = await fetch(`${server.baseUrl}${pathname}?_rsc`, {
      headers: { rsc: '1' },
      redirect: 'follow',
    });
    const rscText = await rscResponse.text();
    assert.equal(rscResponse.status, 200);
    assert.match(rscResponse.headers.get('content-type') ?? '', /text\/x-component/);
    assert.doesNotMatch(rscText, passwordRegex, `password leaked in RSC payload of ${pathname}`);
    for (const acc of EXPECTED_ACCOUNTS) {
      assert.doesNotMatch(rscText, new RegExp(escapeRegExp(acc.email)), `email ${acc.email} leaked in RSC payload of ${pathname}`);
    }
  }

  // 2. Check .next/static bundle does not contain password or demo emails.
  const staticDir = path.join(root, process.env.GAMEJAM_NEXT_DIST_DIR || '.next', 'static');
  const staticFiles = await walkFiles(staticDir);
  assert.ok(staticFiles.length > 0, 'expected .next/static files to exist');
  for (const file of staticFiles) {
    const ext = path.extname(file);
    if (!['.js', '.css', '.json', '.txt'].includes(ext)) continue;
    const content = await readFile(file, 'utf8');
    assert.doesNotMatch(content, passwordRegex, `password leaked in static asset ${file}`);
    for (const acc of EXPECTED_ACCOUNTS) {
      assert.doesNotMatch(content, new RegExp(escapeRegExp(acc.email)), `email leaked in static asset ${file}`);
    }
  }

  // 3. Reject cross-origin requests (foreign origin and opaque null origin).
  const foreignOrigin = await demoPost(server.baseUrl, { key: 'organizer' }, {
    ip: '198.51.100.20',
    origin: 'https://evil.example',
  });
  assert.equal(foreignOrigin.response.status, 403);
  assert.equal(foreignOrigin.cookie, '');

  const opaqueOrigin = await demoPost(server.baseUrl, { key: 'organizer' }, {
    ip: '198.51.100.21',
    origin: 'null',
  });
  assert.equal(opaqueOrigin.response.status, 403);
  assert.equal(opaqueOrigin.cookie, '');

  // 4. Reject unknown names, demo-aday-1, extra fields (email/password/redirectTo/callbackURL), __proto__, and malformed JSON.
  const badPayloads = [
    { key: 'unknown' },
    { key: 'demo-aday-1' },
    { key: 'demo-aday-1@gamejam.invalid' },
    { key: 'demo-organizer@gamejam.invalid' },
    { key: '__proto__' },
    { key: 'constructor' },
    { key: ' organizer ' },
    { key: 123 },
    { email: 'demo-organizer@gamejam.invalid' },
    { key: 'organizer', email: 'demo-organizer@gamejam.invalid' },
    { key: 'organizer', password: demoPassword },
    { key: 'organizer', callbackURL: '/evil' },
    { key: 'organizer', redirectTo: 'https://evil.example' },
    {},
    [],
    null,
    'organizer',
  ];
  for (const payload of badPayloads) {
    const res = await demoPost(server.baseUrl, payload, { ip: '198.51.100.22' });
    assert.equal(res.response.status, 400, `expected 400 for payload ${JSON.stringify(payload)}, got ${res.response.status}: ${res.text}`);
    assert.equal(res.cookie, '');
  }

  for (const rawBody of ['', '{broken-json', '{"key":"organizer","__proto__":{}}']) {
    const res = await rawRequest(server.baseUrl, '/api/auth/demo-sign-in', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: server.baseUrl,
        'x-forwarded-for': '198.51.100.23',
      },
      body: rawBody,
    });
    assert.equal(res.response.status, 400, `expected 400 for raw body ${rawBody}, got ${res.response.status}: ${res.text}`);
    assert.equal(res.cookie, '');
  }

  // 5. All seven allowlisted accounts sign in and their start pages return 200.
  for (const [index, account] of EXPECTED_ACCOUNTS.entries()) {
    const ip = `198.51.100.${40 + index}`;
    const res = await demoPost(server.baseUrl, { key: account.key }, { ip });
    assert.equal(res.response.status, 200, `demo sign-in failed for ${account.key}: ${res.text}`);
    assert.equal(res.json?.ok, true);
    assert.equal(res.json?.redirectTo, account.redirectTo);
    assert.doesNotMatch(res.text, passwordRegex);
    assert.doesNotMatch(res.text, new RegExp(escapeRegExp(account.email)));
    assert.match(res.cookie, /better-auth\.session_token=/);
    const setCookieHeader = res.response.headers.getSetCookie?.().join('; ') ?? '';
    assert.match(setCookieHeader, /HttpOnly/i);
    assert.match(setCookieHeader, /SameSite=Lax/i);

    const targetPage = await rawRequest(server.baseUrl, account.redirectTo, {
      headers: { cookie: res.cookie },
    });
    assert.equal(
      targetPage.response.status,
      200,
      `target page ${account.redirectTo} for ${account.key} returned ${targetPage.response.status}`,
    );
    assert.doesNotMatch(targetPage.text, /Hazır hesapla dene/, `expected signed-in page at ${account.redirectTo} for ${account.key}`);
  }

  // 6. Inactive account is rejected (403, no cookie).
  await pool.query(
    `UPDATE user_profiles
     SET account_status = 'inactive', deactivated_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
     WHERE user_id = 'demo-account-jury'`,
  );
  const inactiveRes = await demoPost(server.baseUrl, { key: 'jury' }, { ip: '198.51.100.60' });
  assert.equal(inactiveRes.response.status, 403, `expected 403 for inactive account, got ${inactiveRes.response.status}: ${inactiveRes.text}`);
  assert.equal(inactiveRes.cookie, '');
  await pool.query(
    `UPDATE user_profiles
     SET account_status = 'active', deactivated_at = NULL, deactivated_by = NULL, updated_at = CURRENT_TIMESTAMP
     WHERE user_id = 'demo-account-jury'`,
  );

  // 7. Missing demo account in DB returns understandable 404 (not 500).
  const savedUser = await pool.query(`SELECT * FROM "user" WHERE id = 'demo-account-applicant'`);
  await pool.query(`UPDATE "user" SET email = 'temp-hidden-applicant@gamejam.invalid' WHERE id = 'demo-account-applicant'`);
  try {
    const missingRes = await demoPost(server.baseUrl, { key: 'applicant' }, { ip: '198.51.100.61' });
    assert.equal(missingRes.response.status, 404, `expected 404 for missing demo user, got ${missingRes.response.status}: ${missingRes.text}`);
    assert.match(missingRes.json?.error?.message ?? '', /veritabanında bulunamadı/i);
    assert.equal(missingRes.cookie, '');
  } finally {
    await pool.query(`UPDATE "user" SET email = $1 WHERE id = 'demo-account-applicant'`, [savedUser.rows[0].email]);
  }

  // 8. Rate limiting (Better Auth rule on /sign-in/email: 10/60s per IP) kicks in on 11th request.
  let rateLimitedSeen = false;
  for (let i = 0; i < 12; i += 1) {
    const res = await demoPost(server.baseUrl, { key: 'organizer' }, { ip: '198.51.100.70' });
    if (res.response.status === 429) {
      rateLimitedSeen = true;
      break;
    }
    assert.equal(res.response.status, 200, `unexpected status ${res.response.status} before rate limit`);
  }
  assert.equal(rateLimitedSeen, true, 'expected Better Auth rate limit (429) after repeated demo sign-ins');

  // 9. Server logs must never contain the demo password.
  assert.doesNotMatch(server.getLogs(), passwordRegex);
});
