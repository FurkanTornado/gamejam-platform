import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { Pool } from 'pg';
import { formatMissingInputs } from '../src/app/components/team-jam-ui.ts';

const rootDirectory = fileURLToPath(new URL('../', import.meta.url));
const nextExecutable = fileURLToPath(new URL('../node_modules/next/dist/bin/next', import.meta.url));
const connectionString = process.env.DATABASE_URL;
assert.ok(connectionString, 'DATABASE_URL must point at the temporary integration database');
const parsedUrl = new URL(connectionString);
assert.equal(parsedUrl.hostname, '127.0.0.1');
assert.equal(parsedUrl.pathname, '/gamejam_g03_integration');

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
    if (child.exitCode !== null) {
      throw new Error(`Next.js server exited early. ${getLogs()}`);
    }
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1500) });
      if (response.ok) return;
    } catch {
      // Server is still starting.
    }
    await delay(250);
  }
  throw new Error(`Next.js server did not become ready. ${getLogs()}`);
}

function cookieFrom(response) {
  return (response.headers.getSetCookie?.() ?? [])
    .map((cookie) => cookie.split(';')[0])
    .join('; ');
}

function countOccurrences(text, needle) {
  return text.split(needle).length - 1;
}

function assertHeaderAndAnchors(html, label, { expectSignOut, expectForbidden = false }) {
  assert.match(html, /class="skip-link" href="#icerik"/, `${label}: skip link missing`);
  assert.match(html, />İçeriğe atla</, `${label}: skip link text missing`);
  assert.equal(countOccurrences(html, 'href="#icerik"'), 1, `${label}: expected exactly one skip link`);
  assert.equal(countOccurrences(html, 'id="icerik"'), 1, `${label}: expected exactly one #icerik target`);
  assert.match(html, /aria-label="Game Jam Platform ana sayfa"/, `${label}: site header brand missing`);
  assert.match(html, /aria-label="Ana gezinme"/, `${label}: primary nav missing`);
  assert.match(html, /Tema|Açık|Koyu/, `${label}: theme controls missing`);
  if (expectSignOut) {
    assert.match(html, /Çıkış yap/, `${label}: sign-out button missing`);
    assert.match(html, /sign-out-button/, `${label}: sign-out button class missing`);
  } else {
    assert.doesNotMatch(html, /sign-out-button/, `${label}: unexpected sign-out button when signed out`);
  }
  if (expectForbidden) {
    assert.match(html, /Bu bölüm size açık değil/, `${label}: forbidden heading missing`);
  }
}

async function signUpAndSignIn(baseUrl, pool, userIds, { name, email, password, ip }) {
  const headers = { origin: baseUrl, 'content-type': 'application/json', 'x-forwarded-for': ip };
  const signUp = await fetch(`${baseUrl}/api/auth/sign-up/email`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ name, email, password }),
  });
  assert.equal(signUp.status, 200, `sign-up failed for ${email}: ${await signUp.clone().text()}`);
  const signUpJson = await signUp.json();
  const userId = signUpJson?.user?.id;
  assert.ok(userId, `missing user id for ${email}`);
  userIds.push(userId);
  await pool.query(`UPDATE "user" SET "emailVerified" = true WHERE id = $1`, [userId]);
  await pool.query(
    `INSERT INTO user_profiles (user_id, display_name, account_status, deactivated_at)
     VALUES ($1, $2, 'active', NULL)
     ON CONFLICT (user_id) DO UPDATE SET account_status = 'active', deactivated_at = NULL`,
    [userId, name],
  );
  const cookie = cookieFrom(signUp);
  if (cookie) return { userId, cookie };
  const signIn = await fetch(`${baseUrl}/api/auth/sign-in/email`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ email, password }),
  });
  assert.equal(signIn.status, 200, `sign-in failed for ${email}: ${await signIn.clone().text()}`);
  return { userId, cookie: cookieFrom(signIn) };
}

test('formatMissingInputs reports explicit counts in Turkish', () => {
  assert.equal(
    formatMissingInputs([{ kind: 'concept', count: 1 }]),
    '1 kavram',
  );
  assert.equal(
    formatMissingInputs([
      { kind: 'concept', count: 1 },
      { kind: 'color', count: 2 },
    ]),
    '1 kavram, 2 renk',
  );
  assert.equal(
    formatMissingInputs([{ kind: 'sentence', count: 3 }]),
    '3 cümle',
  );

  const workspaceSource = readFileSync(
    join(rootDirectory, 'src/app/components/team-workspace-panel.tsx'),
    'utf8',
  );
  assert.match(workspaceSource, /Eksik yanıt: \{formatMissingInputs\(inputs\.own\.missingInputs\)\}/);
  assert.doesNotMatch(workspaceSource, /Eksik yanıt:.*kindLabels\[item\.kind\] \$\{item\.count\}/);

  const managementSource = readFileSync(
    join(rootDirectory, 'src/app/components/team-management-panel.tsx'),
    'utf8',
  );
  assert.match(managementSource, /Eksik: \{formatMissingInputs\(response\.missingInputs\)\}/);
  assert.match(managementSource, /formatMissingInputs\(person\.missingInputs\)/);
  assert.doesNotMatch(managementSource, /kindLabels\[item\.kind\] \(\$\{item\.count\}\)/);
});

test('participant pages render SiteHeader, single skip link, and sign-out button across states', async () => {
  const pool = new Pool({ connectionString });
  const port = await reservePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const run = `chrome-${Date.now().toString(36)}`;
  const slug = 'yerel-game-jam-yayinlandi';
  const password = `Synth-${run}-Pass!`;
  const child = spawn(
    process.execPath,
    [nextExecutable, 'start', '--hostname', '127.0.0.1', '--port', String(port)],
    {
      cwd: rootDirectory,
      env: {
        ...process.env,
        BETTER_AUTH_URL: baseUrl,
        NEXT_PUBLIC_APP_URL: baseUrl,
        NEXT_TELEMETRY_DISABLED: '1',
      },
      stdio: ['ignore', 'ignore', 'pipe'],
    },
  );
  let logs = '';
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => {
    logs = `${logs}${chunk}`.slice(-5000);
  });

  const userIds = [];
  let eventId = null;

  try {
    await waitForServer(child, baseUrl, () => logs);

    const participant = await signUpAndSignIn(baseUrl, pool, userIds, {
      name: 'Sentetik Katilimci',
      email: `${run}-participant@example.invalid`,
      password,
      ip: '127.0.0.21',
    });

    const instructor = await signUpAndSignIn(baseUrl, pool, userIds, {
      name: 'Sentetik Egitmen',
      email: `${run}-instructor@example.invalid`,
      password,
      ip: '127.0.0.22',
    });

    const jury = await signUpAndSignIn(baseUrl, pool, userIds, {
      name: 'Sentetik Juri',
      email: `${run}-jury@example.invalid`,
      password,
      ip: '127.0.0.23',
    });

    const eventRow = await pool.query(
      `SELECT id::text AS id FROM events WHERE slug = $1 LIMIT 1`,
      [slug],
    );
    assert.ok(eventRow.rows[0]?.id, `seeded event ${slug} must exist`);
    eventId = eventRow.rows[0].id;

    await pool.query(
      `INSERT INTO event_memberships (event_id, user_id, role_code, assigned_by)
       VALUES ($1::bigint, $2, 'participant', $2),
              ($1::bigint, $3, 'instructor', $2),
              ($1::bigint, $4, 'jury', $2)`,
      [eventId, participant.userId, instructor.userId, jury.userId],
    );

    const pages = ['team', 'support', 'training', 'payouts'];

    // 1. Signed-out views
    for (const page of pages) {
      const res = await fetch(`${baseUrl}/events/${slug}/${page}`);
      const html = await res.text();
      assert.equal(res.status, 200, `signed-out ${page} should return 200`);
      assertHeaderAndAnchors(html, `signed-out ${page}`, { expectSignOut: false });
    }

    // 2. Signed-in happy path views
    const signedInChecks = [
      { page: 'team', cookie: participant.cookie },
      { page: 'training', cookie: participant.cookie },
      { page: 'support', cookie: instructor.cookie },
      { page: 'payouts', cookie: instructor.cookie },
    ];
    for (const { page, cookie } of signedInChecks) {
      const res = await fetch(`${baseUrl}/events/${slug}/${page}`, {
        headers: { cookie },
      });
      const html = await res.text();
      assert.equal(res.status, 200, `signed-in ${page} should return 200`);
      assertHeaderAndAnchors(html, `signed-in ${page}`, { expectSignOut: true });
      assert.match(html, new RegExp(`href="/events/${slug}"`), `signed-in ${page} should link back to event`);
    }

    // 3. Forbidden views ("Bu bölüm size açık değil")
    for (const page of ['team', 'support']) {
      const res = await fetch(`${baseUrl}/events/${slug}/${page}`, {
        headers: { cookie: jury.cookie },
      });
      const html = await res.text();
      assert.equal(res.status, 200, `forbidden ${page} should render page`);
      assertHeaderAndAnchors(html, `forbidden ${page}`, { expectSignOut: true, expectForbidden: true });
      assert.match(html, new RegExp(`href="/events/${slug}"`), `forbidden ${page} should link back to event`);
    }
  } finally {
    child.kill('SIGTERM');
    await new Promise((resolve) => child.once('exit', resolve));
    if (eventId && userIds.length) {
      await pool.query(
        `DELETE FROM event_memberships WHERE event_id = $1::bigint AND user_id = ANY($2::text[])`,
        [eventId, userIds],
      );
    }
    if (userIds.length) {
      await pool.query(`DELETE FROM "session" WHERE "userId" = ANY($1::text[])`, [userIds]);
      await pool.query(`DELETE FROM "account" WHERE "userId" = ANY($1::text[])`, [userIds]);
      await pool.query(`DELETE FROM user_profiles WHERE user_id = ANY($1::text[])`, [userIds]);
      await pool.query(`DELETE FROM "user" WHERE id = ANY($1::text[])`, [userIds]);
    }
    await pool.end();
  }
});
