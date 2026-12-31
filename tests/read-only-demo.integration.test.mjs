import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdir, readFile, stat, chmod } from 'node:fs/promises';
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
const ownerUrl = process.env.DATABASE_URL_OWNER || process.env.DATABASE_URL;
const demoPassword = process.env.DEMO_ACCOUNT_PASSWORD || 'SyntheticReadOnly!2026Pass';
const readonlyPassword = process.env.READONLY_DATABASE_PASSWORD || 'SyntheticReadOnlyRole!2026';
const expectedMessage = 'Bu bir demo sitesidir, değişiklikler kaydedilmez.';
const allowedTables = new Set(['session', 'rateLimit', 'public_action_rate_limits', 'audit_logs']);
const accountRedirects = [
  '/organizer/events',
  '/events/demo-yarismasi-suruyor/training',
  '/events/demo-yarismasi-suruyor/jury',
  '/events/demo-yarismasi-suruyor/team',
  '/events/demo-yarismasi-suruyor/team',
  '/events/demo-yarismasi-suruyor/team',
  '/events/demo-basvuru-acik/apply',
];
const accountKeys = ['organizer', 'instructor', 'jury', 'participant', 'participant-2', 'participant-3', 'applicant'];

assert.ok(ownerUrl, 'DATABASE_URL or DATABASE_URL_OWNER must point to an isolated synthetic integration database');
const parsedOwnerUrl = new URL(ownerUrl);
assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(parsedOwnerUrl.hostname), 'test only accepts a loopback PostgreSQL host');
assert.equal(parsedOwnerUrl.pathname, '/gamejam_g03_integration', 'test only accepts gamejam_g03_integration');
assert.ok(demoPassword.length >= 10 && demoPassword.length <= 128);
assert.ok(readonlyPassword.length >= 24);

const readonlyUrl = new URL(ownerUrl);
readonlyUrl.username = 'gamejam_readonly';
readonlyUrl.password = readonlyPassword;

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
  for (let attempt = 0; attempt < 80; attempt += 1) {
    if (child.exitCode !== null) throw new Error(`Next.js server exited early: ${getLogs()}`);
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1500) });
      if (response.ok || response.status >= 400) return;
    } catch {
      // Wait for the child process to open its loopback port.
    }
    await delay(250);
  }
  throw new Error(`Next.js server did not become ready: ${getLogs()}`);
}

async function startServer(overrides = {}) {
  const port = await reservePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  let logs = '';
  const child = spawn(process.execPath, ['scripts/start-read-only-demo.mjs'], {
    cwd: root,
    env: {
      ...process.env,
      DATABASE_URL: readonlyUrl.toString(),
      DEMO_READ_ONLY: 'true',
      DEMO_ACCOUNT_PASSWORD: demoPassword,
      DEMO_LOGIN_ENABLED: 'false',
      BETTER_AUTH_SECRET: process.env.BETTER_AUTH_SECRET || 'synthetic-read-only-integration-secret-2026',
      BETTER_AUTH_URL: baseUrl,
      PORT: String(port),
      HOST: '127.0.0.1',
      NEXT_TELEMETRY_DISABLED: '1',
      ...overrides,
    },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => { logs = `${logs}${chunk}`.slice(-16000); });
  await waitForServer(child, `${baseUrl}/`, () => logs);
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
  return (response.headers.getSetCookie?.() ?? []).map((value) => value.split(';')[0]).join('; ');
}

async function request(baseUrl, pathname, { method = 'GET', cookie, body, headers = {} } = {}) {
  const requestHeaders = new Headers(headers);
  if (cookie) requestHeaders.set('cookie', cookie);
  if (method !== 'GET' && method !== 'HEAD' && !requestHeaders.has('origin')) requestHeaders.set('origin', baseUrl);
  const response = await fetch(`${baseUrl}${pathname}`, {
    method,
    headers: requestHeaders,
    body,
    redirect: 'follow',
  });
  const text = await response.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* HTML or empty response */ }
  return { response, text, json, cookie: cookieFrom(response) };
}

async function requestRawPath(baseUrl, rawPath, { method = 'GET', headers = {}, body } = {}) {
  const target = new URL(baseUrl);
  const response = await new Promise((resolve, reject) => {
    const outbound = http.request({
      hostname: target.hostname,
      port: Number(target.port),
      method,
      path: rawPath,
      headers: { origin: baseUrl, ...headers },
    }, (incoming) => {
      const chunks = [];
      incoming.on('data', (chunk) => chunks.push(chunk));
      incoming.on('end', () => resolve(new Response(Buffer.concat(chunks), {
        status: incoming.statusCode,
        headers: incoming.headers,
      })));
    });
    outbound.once('error', reject);
    if (body !== undefined) outbound.write(body);
    outbound.end();
  });
  const text = await response.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* parse only JSON errors */ }
  return { response, text, json };
}

async function allFiles(rootPath) {
  const result = [];
  async function visit(dir, relative = '') {
    for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
      const rel = path.join(relative, entry.name);
      const full = path.join(dir, entry.name);
      const info = await stat(full);
      result.push({ path: rel, directory: entry.isDirectory(), mode: info.mode & 0o777, size: info.size });
      if (entry.isDirectory()) await visit(full, rel);
      else if (entry.isFile()) {
        const bytes = await readFile(full);
        result.at(-1).sha256 = createHash('sha256').update(bytes).digest('hex');
      }
    }
  }
  await visit(rootPath);
  return result.sort((a, b) => a.path.localeCompare(b.path));
}

async function tableSnapshot(client) {
  const { rows } = await client.query(
    `SELECT tablename FROM pg_tables
     WHERE schemaname = 'public' AND tablename <> ALL($1::text[])
     ORDER BY tablename`,
    [[...allowedTables]],
  );
  const snapshot = {};
  for (const { tablename } of rows) {
    const identifier = `"${tablename.replaceAll('"', '""')}"`;
    const result = await client.query(`SELECT to_jsonb(row_data) AS row_data FROM public.${identifier} AS row_data`);
    snapshot[tablename] = result.rows.map((row) => row.row_data).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  }
  return snapshot;
}

async function discoverWritePaths() {
  const routesRoot = path.join(root, 'src/app/api');
  const paths = [];
  async function visit(dir) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await visit(full);
      else if (entry.name === 'route.ts') {
        const source = await readFile(full, 'utf8');
        const methods = [...source.matchAll(/export\s+async\s+function\s+(POST|PUT|PATCH|DELETE)\s*\(/g)].map((match) => match[1]);
        if (!methods.length) continue;
        const relative = path.relative(routesRoot, path.dirname(full)).split(path.sep).join('/');
        const routePath = `/api/${relative}`.replace(/\[\.\.\.([^\]]+)\]/g, 'synthetic-resource')
          .replace(/\[\[\.\.\.([^\]]+)\]\]/g, 'synthetic-resource')
          .replace(/\[([^\]]+)\]/g, (_match, name) => /slug/i.test(name) ? 'demo-yarismasi-suruyor' : '1');
        for (const method of methods) paths.push({ routePath, method });
      }
    }
  }
  await visit(routesRoot);
  return paths;
}

function runScript(args, env) {
  const result = spawnSync(process.execPath, args, { cwd: root, env, encoding: 'utf8' });
  assert.equal(result.status, 0, `${args.join(' ')} failed: ${result.stderr || result.stdout}`);
  return `${result.stdout}${result.stderr}`;
}

test('three read-only layers block writes while keeping seeded demo pages readable', async (t) => {
  const roots = [
    process.env.PRIVATE_DOCUMENT_STORAGE_DIR,
    process.env.GAME_STORAGE_DIR,
    process.env.SOCIAL_STORAGE_DIR,
  ];
  assert.ok(roots.every(Boolean), 'the three temporary storage roots must be supplied separately');

  process.env.DEMO_ACCOUNT_PASSWORD = demoPassword;
  const ownerPool = new Pool({ connectionString: ownerUrl, max: 6 });
  let server = null;
  let overprivilegedServer = null;
  let normalServer = null;
  let invalidServer = null;
  let storageWasLocked = false;
  t.after(async () => {
    await server?.stop();
    await overprivilegedServer?.stop();
    await normalServer?.stop();
    await invalidServer?.stop();
    if (storageWasLocked) {
      for (const dir of roots) {
        const entries = await allFiles(dir);
        for (const entry of entries.filter((item) => !item.directory)) await chmod(path.join(dir, entry.path), 0o600).catch(() => undefined);
        for (const entry of entries.filter((item) => item.directory).sort((a, b) => b.path.length - a.path.length)) {
          await chmod(path.join(dir, entry.path), 0o700).catch(() => undefined);
        }
        await chmod(dir, 0o700).catch(() => undefined);
      }
    }
    await ownerPool.end();
  });

  const seedClient = await ownerPool.connect();
  try {
    await seedDemoData(seedClient, { now: new Date('2026-12-30T12:00:00.000Z') });
    await seedDemoData(seedClient, { now: new Date('2026-12-31T12:00:00.000Z') });
    const dates = await seedClient.query(
      `SELECT slug, name, event_date::text AS date FROM events
       WHERE slug IN ('demo-game-jam-arsiv', 'demo-yarismasi-suruyor', 'demo-basvuru-acik') ORDER BY slug`,
    );
    assert.equal(dates.rowCount, 3);
    assert.deepEqual(
      Object.fromEntries(dates.rows.map((row) => [row.slug, row.date])),
      {
        'demo-basvuru-acik': '2027-01-14',
        'demo-game-jam-arsiv': '2026-12-01',
        'demo-yarismasi-suruyor': '2026-12-31',
      },
      'all three demo dates must follow the day of a repeated seed run',
    );
  } finally {
    seedClient.release();
  }

  const setupOutput = runScript(['scripts/setup-readonly-role.mjs'], {
    ...process.env,
    DATABASE_URL_OWNER: ownerUrl,
    READONLY_DATABASE_PASSWORD: readonlyPassword,
  });
  assert.match(setupOutput, /gamejam_readonly/);
  const checkOutput = runScript(['scripts/setup-readonly-role.mjs', '--check'], {
    ...process.env,
    DATABASE_URL: readonlyUrl.toString(),
  });
  assert.match(checkOutput, /izinler uygun/);

  for (const dir of roots) {
    const files = await allFiles(dir);
    for (const file of files.filter((item) => !item.directory)) await chmod(path.join(dir, file.path), 0o444);
    for (const directory of files.filter((item) => item.directory).sort((a, b) => b.path.length - a.path.length)) {
      await chmod(path.join(dir, directory.path), 0o555);
    }
    await chmod(dir, 0o555);
  }
  storageWasLocked = true;

  const readonlyPool = new Pool({ connectionString: readonlyUrl.toString(), max: 5 });
  await ownerPool.query('DELETE FROM "rateLimit"');
  const beforeRows = await tableSnapshot(ownerPool);
  const beforeFiles = await Promise.all(roots.map(allFiles));
  server = await startServer({
    DATABASE_URL: readonlyUrl.toString(),
    PRIVATE_DOCUMENT_STORAGE_DIR: roots[0],
    GAME_STORAGE_DIR: roots[1],
    SOCIAL_STORAGE_DIR: roots[2],
  });

  const loginCookies = [];
  for (const key of accountKeys) {
    const login = await request(server.baseUrl, '/api/auth/demo-sign-in', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ key }),
    });
    assert.equal(login.response.status, 200, `demo sign-in failed for ${key}: ${login.text}`);
    assert.ok(login.cookie, `demo sign-in must set a cookie for ${key}`);
    loginCookies.push(login.cookie);
  }

  const publicPages = ['/', '/games', '/winner', '/archive', '/games/demo-yanki-saati', '/games/demo-yanki-saati/play'];
  for (const pathname of publicPages) {
    const result = await request(server.baseUrl, pathname);
    assert.equal(result.response.status, 200, `${pathname}: ${result.text.slice(0, 400)}`);
    assert.match(result.text, /Demo sitesi: her yeri gezebilirsin, değişiklikler kaydedilmez\./);
  }
  for (const pathname of ['/sign-in', '/organizer/sign-in']) {
    const page = await request(server.baseUrl, pathname);
    assert.equal(page.response.status, 200);
    assert.match(page.text, /Hazır hesapla dene/);
    assert.doesNotMatch(page.text, /name="email"|name="password"|Veya e-posta ve parolayla giriş yap/);
  }
  const certificate = await ownerPool.query("SELECT certificate_number FROM event_certificates ORDER BY id LIMIT 1");
  if (certificate.rows[0]) {
    const result = await request(server.baseUrl, `/certificates/${encodeURIComponent(certificate.rows[0].certificate_number)}`);
    assert.equal(result.response.status, 200);
  }

  for (let index = 0; index < accountKeys.length; index += 1) {
    const page = await request(server.baseUrl, accountRedirects[index], { cookie: loginCookies[index] });
    assert.ok(page.response.status === 200 || page.response.status === 302, `${accountKeys[index]} page returned ${page.response.status}: ${page.text.slice(0, 400)}`);
    assert.match(page.text, /Demo sitesi: her yeri gezebilirsin, değişiklikler kaydedilmez\./);
    const menuPath = index === 0 ? '/organizer/events/demo-yarismasi-suruyor' : accountRedirects[index];
    const menuPage = await request(server.baseUrl, menuPath, { cookie: loginCookies[index] });
    assert.equal(menuPage.response.status, 200, `${accountKeys[index]} menu page failed`);
    const menuHrefs = [...menuPage.text.matchAll(/<nav[^>]*aria-label="(?:Etkinlik bölümleri|Etkinlik gezinme)"[^>]*>([\s\S]*?)<\/nav>/g)]
      .flatMap((match) => [...match[1].matchAll(/href="([^"]+)"/g)].map((link) => link[1]));
    assert.ok(menuHrefs.length > 0, `${accountKeys[index]} should have event menu links`);
    for (const href of new Set(menuHrefs)) {
      const target = new URL(href, server.baseUrl);
      const section = await request(server.baseUrl, `${target.pathname}${target.search}`, { cookie: loginCookies[index] });
      assert.equal(section.response.status, 200, `${accountKeys[index]} menu section ${target.pathname} failed: ${section.text.slice(0, 300)}`);
    }
    const session = await request(server.baseUrl, '/api/auth/get-session', { cookie: loginCookies[index] });
    assert.equal(session.response.status, 200);
    const logout = await request(server.baseUrl, '/api/auth/sign-out', {
      method: 'POST', cookie: loginCookies[index], body: '{}', headers: { 'content-type': 'application/json' },
    });
    assert.equal(logout.response.status, 200, `logout failed for ${accountKeys[index]}: ${logout.text}`);
  }

  const writePaths = (await discoverWritePaths()).filter(({ routePath, method }) =>
    !(method === 'POST' && (routePath === '/api/auth/demo-sign-in' || routePath === '/api/auth/sign-out')),
  );
  assert.ok(writePaths.length > 30, 'test should discover the app write routes from route.ts files');
  for (const { routePath, method } of writePaths) {
    for (const cookie of [undefined, loginCookies[0], loginCookies[3]]) {
      const result = await request(server.baseUrl, routePath, {
        method,
        cookie,
        headers: { 'content-type': 'application/json' },
        body: method === 'DELETE' ? '{}' : '{malformed-body',
      });
      assert.equal(result.response.status, 403, `${method} ${routePath} returned ${result.response.status}`);
      assert.equal(result.json?.error?.code, 'DEMO_READ_ONLY', `${method} ${routePath}: ${result.text}`);
      assert.equal(result.json?.error?.message, expectedMessage);
      assert.equal(result.response.headers.get('cache-control'), 'no-store');
    }
  }

  for (const [method, pathname] of [
    ['POST', '/api/auth/demo-sign-in/'],
    ['POST', '/api/auth/DEMO-sign-in'],
    ['POST', '/api/auth/d%65mo-sign-in'],
    ['POST', '/api//auth/demo-sign-in'],
    ['POST', '/api/auth/%2e%2e/auth/demo-sign-in'],
    ['GET', '/api/auth/verify-email?token=synthetic'],
    ['GET', '/api/auth/request-password-reset'],
    ['GET', '/api/auth/sign-in/email'],
    ['POST', '/api/auth/sign-in/email'],
    ['POST', '/api/auth/sign-up/email'],
    ['POST', '/api/me/password'],
  ]) {
    const result = await requestRawPath(server.baseUrl, pathname, {
      method,
      headers: { 'content-type': 'application/json', 'x-http-method-override': 'POST' },
      body: method === 'GET' ? undefined : '{}',
    });
    assert.equal(result.response.status, 403, `${method} ${pathname} must not widen the allowlist`);
    assert.equal(result.json?.error?.code, 'DEMO_READ_ONLY');
  }
  const headAuth = await request(server.baseUrl, '/api/auth/verify-email?token=synthetic', { method: 'HEAD' });
  assert.equal(headAuth.response.status, 403);
  const options = await request(server.baseUrl, '/api/events/demo-yarismasi-suruyor/team', { method: 'OPTIONS' });
  assert.ok(options.response.status < 400);

  const afterRows = await tableSnapshot(ownerPool);
  const afterFiles = await Promise.all(roots.map(allFiles));
  assert.deepEqual(afterRows, beforeRows, 'non-technical PostgreSQL table contents must not change');
  assert.deepEqual(afterFiles, beforeFiles, 'read-only folders must not change');
  const roleProblems = await (async () => {
    const { rows } = await readonlyPool.query('SELECT has_table_privilege(current_user, \'public.user_profiles\', \'INSERT\') AS can_write_profile');
    return rows[0].can_write_profile;
  })();
  assert.equal(roleProblems, false);
  await readonlyPool.end();

  overprivilegedServer = await startServer({ DATABASE_URL: ownerUrl, DEMO_READ_ONLY: 'true' });
  const unsafeDatabase = await request(overprivilegedServer.baseUrl, '/api/me');
  assert.equal(unsafeDatabase.response.status, 503);
  assert.equal(unsafeDatabase.json?.error?.code, 'DEMO_READ_ONLY_DATABASE');

  normalServer = await startServer({ DATABASE_URL: ownerUrl, DEMO_READ_ONLY: 'false' });
  const signupEmail = `readonly-off-${Date.now()}@synthetic.invalid`;
  const normalSignup = await request(normalServer.baseUrl, '/api/auth/sign-up/email', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Synthetic Normal Mode', email: signupEmail, password: 'Synthetic!2026Password', callbackURL: '/' }),
  });
  assert.ok(normalSignup.response.status < 400, `write mode should permit registration: ${normalSignup.text}`);
  await ownerPool.query('DELETE FROM "user" WHERE email = $1', [signupEmail]);

  invalidServer = await startServer({ DATABASE_URL: ownerUrl, DEMO_READ_ONLY: 'enabled' });
  const invalidWrite = await request(invalidServer.baseUrl, '/api/organizer/events', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}',
  });
  assert.equal(invalidWrite.response.status, 503);
  assert.equal(invalidWrite.json?.error?.code, 'DEMO_READ_ONLY_CONFIG');
});
