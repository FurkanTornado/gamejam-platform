import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Pool } from 'pg';
import { getSignInReturnTo } from '../src/lib/auth/sign-in-destination.mjs';

const rootDirectory = fileURLToPath(new URL('../', import.meta.url));
const nextExecutable = fileURLToPath(new URL('../node_modules/next/dist/bin/next', import.meta.url));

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
      // The server is still booting.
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

async function authRequest(baseUrl, path, { method = 'GET', cookie, ip, body } = {}) {
  const headers = new Headers({ origin: baseUrl });
  if (cookie) headers.set('cookie', cookie);
  if (ip) headers.set('x-forwarded-for', ip);
  if (body !== undefined) headers.set('content-type', 'application/json');
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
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

test('sign-in return targets keep organizer default and return applicants to allowed event sections', () => {
  assert.equal(getSignInReturnTo(), '/organizer/events');
  assert.equal(getSignInReturnTo('organizer'), '/organizer/events');
  assert.equal(getSignInReturnTo('organizer', 'yerel-game-jam-yayinlandi', 'training'), '/organizer/events');
  assert.equal(
    getSignInReturnTo('applicant', 'yerel-game-jam-yayinlandi'),
    '/events/yerel-game-jam-yayinlandi/apply',
  );
  for (const section of [
    'apply',
    'participation',
    'training',
    'payouts',
    'team',
    'support',
    'announcements',
    'social',
    'jury',
    'vote',
    'results',
    'certificates',
  ]) {
    assert.equal(
      getSignInReturnTo('applicant', 'yerel-game-jam-yayinlandi', section),
      `/events/yerel-game-jam-yayinlandi/${section}`,
      `allowed section ${section} should return to its own page`,
    );
  }
  // Reject external URLs, protocol-relative URLs, backslashes, encoded paths, unknown sections, and invalid slugs.
  for (const badSlug of [
    'invalid/slug',
    'https://evil.example',
    'http://evil.example/x',
    '//evil.example',
    'a\\b',
    'slug%2fevil',
    'slug%23frag',
    'slug?next=/evil',
    'UPPERCASE',
    '',
    'a'.repeat(121),
    '../organizer/events',
    'yerel game jam',
  ]) {
    assert.equal(getSignInReturnTo('applicant', badSlug, 'training'), '/organizer/events', `bad slug: ${badSlug}`);
  }
  for (const badSection of [
    'https://evil.example',
    '//evil.example',
    'apply\\evil',
    '%2fapply',
    'apply%3fnext=1',
    'apply?next=https://evil.example',
    'apply#training=1&code=x',
    'unknown',
    'admin',
    '__proto__',
    'toString',
    '',
  ]) {
    assert.equal(
      getSignInReturnTo('applicant', 'yerel-game-jam-yayinlandi', badSection),
      '/organizer/events',
      `bad section: ${badSection}`,
    );
  }
});

test('synthetic applicant and organizer sign-in retain session and event authorization behavior', async (t) => {
  const connectionString = process.env.DATABASE_URL;
  assert.ok(connectionString, 'DATABASE_URL must point to a fresh isolated synthetic PostgreSQL database');
  const databaseUrl = new URL(connectionString);
  assert.ok(
    ['127.0.0.1', 'localhost', '[::1]'].includes(databaseUrl.hostname),
    'the sign-in regression test only accepts a loopback PostgreSQL host',
  );
  assert.ok(
    ['/gamejam_g03_login', '/gamejam_g03_integration'].includes(databaseUrl.pathname),
    'the sign-in regression test only accepts its dedicated synthetic database',
  );

  const pool = new Pool({ connectionString, max: 3 });
  const createdUserIds = [];
  let child;
  let logs = '';

  t.after(async () => {
    if (child && child.exitCode === null) {
      child.kill('SIGTERM');
      await Promise.race([
        new Promise((resolve) => child.once('exit', resolve)),
        delay(5000).then(() => child.kill('SIGKILL')),
      ]);
    }
    if (createdUserIds.length) {
      await pool.query(
        `DELETE FROM audit_logs WHERE actor_user_id = ANY($1::text[]) OR resource_id = ANY($1::text[])`,
        [createdUserIds],
      );
      await pool.query(`DELETE FROM "user" WHERE "id" = ANY($1::text[])`, [createdUserIds]);
    }
    await pool.end();
  });

  const event = (await pool.query(
    `SELECT id::text, slug FROM events WHERE slug = 'yerel-game-jam-yayinlandi'`,
  )).rows[0];
  assert.ok(event, 'the published synthetic event must exist');

  const port = await reservePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  child = spawn(
    process.execPath,
    [nextExecutable, 'start', '--hostname', '127.0.0.1', '--port', String(port)],
    {
      cwd: rootDirectory,
      env: {
        ...process.env,
        NEXT_TELEMETRY_DISABLED: '1',
        BETTER_AUTH_SECRET: 'synthetic-local-sign-in-test-secret-32chars-minimum',
        BETTER_AUTH_URL: baseUrl,
      },
      stdio: ['ignore', 'ignore', 'pipe'],
    },
  );
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => { logs = `${logs}${chunk}`.slice(-5000); });
  await waitForServer(child, baseUrl, () => logs);

  const runId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const accounts = {};
  for (const [role, ip] of [['organizer', '198.51.100.31'], ['applicant', '198.51.100.32']]) {
    const email = `${role}.${runId}@synthetic.test`;
    const password = `SynthPass!${runId}Aa`;
    const signedUp = await authRequest(baseUrl, '/api/auth/sign-up/email', {
      method: 'POST',
      ip,
      body: { name: `Synthetic ${role}`, email, password },
    });
    assert.equal(signedUp.response.status, 200, `synthetic ${role} sign-up failed: ${signedUp.text}`);
    assert.ok(signedUp.json?.user?.id, `synthetic ${role} user id missing`);
    const userId = signedUp.json.user.id;
    createdUserIds.push(userId);
    await pool.query(
      `UPDATE user_profiles SET account_status = 'active', updated_at = CURRENT_TIMESTAMP WHERE user_id = $1`,
      [userId],
    );
    accounts[role] = { userId, email, password, ip };
  }

  await pool.query(
    `INSERT INTO event_memberships (event_id, user_id, role_code, assigned_by)
     VALUES ($1, $2, 'organizer', $2), ($1, $3, 'applicant', $2)`,
    [event.id, accounts.organizer.userId, accounts.applicant.userId],
  );

  async function signIn(role, callbackURL) {
    const account = accounts[role];
    const result = await authRequest(baseUrl, '/api/auth/sign-in/email', {
      method: 'POST',
      ip: account.ip,
      body: { email: account.email, password: account.password, callbackURL },
    });
    assert.equal(result.response.status, 200, `${role} sign-in failed: ${result.text}`);
    assert.match(result.cookie, /better-auth\.session_token=/, `${role} session cookie missing`);
    const setCookie = result.response.headers.getSetCookie?.().join('; ') ?? '';
    assert.match(setCookie, /HttpOnly/i);
    assert.match(setCookie, /SameSite=Lax/i);
    return result.cookie;
  }

  const applicantReturnTo = getSignInReturnTo('applicant', event.slug);
  const applicantPage = await fetch(`${baseUrl}${applicantReturnTo}`);
  const applicantHtml = await applicantPage.text();
  assert.equal(applicantPage.status, 200);
  assert.match(applicantHtml, /Başvuru sahibi olarak giriş yap/);

  const applicantCookie = await signIn('applicant', applicantReturnTo);
  const applicantMe = await authRequest(baseUrl, '/api/me', { cookie: applicantCookie });
  assert.equal(applicantMe.response.status, 200);
  assert.ok(
    applicantMe.json.user.eventMemberships.some((membership) => membership.roleCode === 'applicant'),
    'applicant session must retain its applicant role',
  );
  const returnedApplicantPage = await fetch(`${baseUrl}${applicantReturnTo}`, {
    headers: { cookie: applicantCookie },
  });
  const returnedApplicantHtml = await returnedApplicantPage.text();
  assert.equal(returnedApplicantPage.status, 200);
  assert.match(returnedApplicantHtml, /Başvuru Formu/);
  assert.match(returnedApplicantHtml, /Çıkış yap/);
  const applicantOrganizerAccess = await authRequest(
    baseUrl,
    `/api/organizer/events/${event.slug}/applications`,
    { cookie: applicantCookie },
  );
  assert.equal(applicantOrganizerAccess.response.status, 403);

  const applicantSignOut = await authRequest(baseUrl, '/api/auth/sign-out', {
    method: 'POST',
    cookie: applicantCookie,
    ip: accounts.applicant.ip,
    body: {},
  });
  assert.equal(applicantSignOut.response.status, 200, `applicant sign-out failed: ${applicantSignOut.text}`);
  const applicantAfterSignOut = await authRequest(baseUrl, '/api/me', { cookie: applicantCookie });
  assert.equal(applicantAfterSignOut.response.status, 401, 'applicant session must be revoked by standard sign-out');
  const applicantLoginAfterSignOut = await fetch(`${baseUrl}${applicantReturnTo}`, {
    headers: { cookie: applicantCookie },
  });
  const applicantLoginAfterSignOutHtml = await applicantLoginAfterSignOut.text();
  assert.equal(applicantLoginAfterSignOut.status, 200);
  assert.match(applicantLoginAfterSignOutHtml, /Başvuru sahibi olarak giriş yap/);
  assert.doesNotMatch(applicantLoginAfterSignOutHtml, /Başvuru Formu/);

  const organizerPage = await fetch(`${baseUrl}/organizer/events`);
  const organizerHtml = await organizerPage.text();
  assert.equal(organizerPage.status, 200);
  assert.match(organizerHtml, /Organizatör olarak giriş yap/);

  const organizerCookie = await signIn('organizer', getSignInReturnTo('organizer'));
  const organizerMe = await authRequest(baseUrl, '/api/me', { cookie: organizerCookie });
  assert.equal(organizerMe.response.status, 200);
  assert.ok(
    organizerMe.json.user.eventMemberships.some((membership) => membership.roleCode === 'organizer'),
    'organizer session must retain its organizer role',
  );
  const organizerApplicationAccess = await authRequest(
    baseUrl,
    `/api/organizer/events/${event.slug}/applications`,
    { cookie: organizerCookie },
  );
  assert.equal(organizerApplicationAccess.response.status, 200);
  assert.deepEqual(organizerApplicationAccess.json.applications, []);
  const authenticatedOrganizerPage = await fetch(`${baseUrl}/organizer/events`, {
    headers: { cookie: organizerCookie },
  });
  const authenticatedOrganizerHtml = await authenticatedOrganizerPage.text();
  assert.equal(authenticatedOrganizerPage.status, 200);
  assert.match(authenticatedOrganizerHtml, /Çıkış yap/);

  const organizerSignOut = await authRequest(baseUrl, '/api/auth/sign-out', {
    method: 'POST',
    cookie: organizerCookie,
    ip: accounts.organizer.ip,
    body: {},
  });
  assert.equal(organizerSignOut.response.status, 200, `organizer sign-out failed: ${organizerSignOut.text}`);
  const organizerAfterSignOut = await authRequest(baseUrl, '/api/me', { cookie: organizerCookie });
  assert.equal(organizerAfterSignOut.response.status, 401, 'organizer session must be revoked by standard sign-out');
  const organizerLoginAfterSignOut = await fetch(`${baseUrl}/organizer/events`, {
    headers: { cookie: organizerCookie },
  });
  const organizerLoginAfterSignOutHtml = await organizerLoginAfterSignOut.text();
  assert.equal(organizerLoginAfterSignOut.status, 200);
  assert.match(organizerLoginAfterSignOutHtml, /Organizatör girişi/);
  assert.match(organizerLoginAfterSignOutHtml, /Organizatör olarak giriş yap/);

  const otherAccountAfterSignOut = await signIn('applicant', applicantReturnTo);
  const otherAccountMe = await authRequest(baseUrl, '/api/me', { cookie: otherAccountAfterSignOut });
  assert.equal(otherAccountMe.response.status, 200, 'a different synthetic account must sign in after sign-out');

  // Verify the six /organizer/sign-in entry points return 200, respect return targets, and reject external hosts.
  const redirectCases = [
    {
      source: `/events/${event.slug}/jury`,
      expectedSignIn: `/organizer/sign-in?mode=applicant&event=${event.slug}&section=jury`,
      expectedText: /Başvuru sahibi olarak giriş yap/,
      expectedAuthenticatedTarget: `/events/${event.slug}/jury`,
    },
    {
      source: `/events/${event.slug}/certificates`,
      expectedSignIn: `/organizer/sign-in?mode=applicant&event=${event.slug}&section=certificates`,
      expectedText: /Başvuru sahibi olarak giriş yap/,
      expectedAuthenticatedTarget: `/events/${event.slug}/certificates`,
    },
    {
      source: `/organizer/events/${event.slug}/jury`,
      expectedSignIn: '/organizer/sign-in',
      expectedText: /Organizatör olarak giriş yap/,
      expectedAuthenticatedTarget: '/organizer/events',
    },
    {
      source: `/organizer/events/${event.slug}/certificates`,
      expectedSignIn: '/organizer/sign-in',
      expectedText: /Organizatör olarak giriş yap/,
      expectedAuthenticatedTarget: '/organizer/events',
    },
    {
      source: `/organizer/events/${event.slug}/results`,
      expectedSignIn: '/organizer/sign-in',
      expectedText: /Organizatör olarak giriş yap/,
      expectedAuthenticatedTarget: '/organizer/events',
    },
  ];

  for (const entry of redirectCases) {
    const redirectRes = await fetch(`${baseUrl}${entry.source}`, { redirect: 'manual' });
    assert.ok(
      redirectRes.status >= 300 && redirectRes.status < 400,
      `expected redirect from ${entry.source}, got ${redirectRes.status}`,
    );
    const location = redirectRes.headers.get('location') ?? '';
    const locationPath = new URL(location, baseUrl);
    assert.equal(
      `${locationPath.pathname}${locationPath.search}`,
      entry.expectedSignIn,
      `unexpected sign-in redirect from ${entry.source}`,
    );

    const signInPage = await fetch(`${baseUrl}${entry.expectedSignIn}`);
    const signInHtml = await signInPage.text();
    assert.equal(signInPage.status, 200, `${entry.expectedSignIn} should return 200`);
    assert.match(signInHtml, entry.expectedText);

    const authedSignIn = await fetch(`${baseUrl}${entry.expectedSignIn}`, {
      headers: { cookie: otherAccountAfterSignOut },
      redirect: 'manual',
    });
    assert.ok(authedSignIn.status >= 300 && authedSignIn.status < 400);
    assert.equal(
      new URL(authedSignIn.headers.get('location') ?? '', baseUrl).pathname,
      entry.expectedAuthenticatedTarget,
    );
  }

  // Sixth entry point: voting panel sign-in link.
  const voteSignInUrl = `/organizer/sign-in?mode=applicant&event=${event.slug}&section=vote`;
  const voteSignInPage = await fetch(`${baseUrl}${voteSignInUrl}`);
  const voteSignInHtml = await voteSignInPage.text();
  assert.equal(voteSignInPage.status, 200, `${voteSignInUrl} should return 200`);
  assert.match(voteSignInHtml, /Başvuru sahibi olarak giriş yap/);
  const authedVoteSignIn = await fetch(`${baseUrl}${voteSignInUrl}`, {
    headers: { cookie: otherAccountAfterSignOut },
    redirect: 'manual',
  });
  assert.ok(authedVoteSignIn.status >= 300 && authedVoteSignIn.status < 400);
  assert.equal(
    new URL(authedVoteSignIn.headers.get('location') ?? '', baseUrl).pathname,
    `/events/${event.slug}/vote`,
  );

  // Results section is accepted safely as well.
  const authedResultsSignIn = await fetch(
    `${baseUrl}/organizer/sign-in?mode=applicant&event=${event.slug}&section=results`,
    { headers: { cookie: otherAccountAfterSignOut }, redirect: 'manual' },
  );
  assert.ok(authedResultsSignIn.status >= 300 && authedResultsSignIn.status < 400);
  assert.equal(
    new URL(authedResultsSignIn.headers.get('location') ?? '', baseUrl).pathname,
    `/events/${event.slug}/results`,
  );

  // Malicious or invalid query params must fall back to /organizer/events and never leave the site.
  for (const badQuery of [
    '?mode=applicant&event=//kotu.test&section=jury',
    '?mode=applicant&event=https://kotu.test&section=vote',
    `?mode=applicant&event=${event.slug}&section=//kotu.test`,
    `?mode=organizer&event=${event.slug}&section=jury`,
  ]) {
    const badPage = await fetch(`${baseUrl}/organizer/sign-in${badQuery}`);
    const badHtml = await badPage.text();
    assert.equal(badPage.status, 200, `expected 200 fallback for ${badQuery}`);
    assert.match(badHtml, /Organizatör olarak giriş yap/, `expected organizer fallback for ${badQuery}`);

    const badAuthed = await fetch(`${baseUrl}/organizer/sign-in${badQuery}`, {
      headers: { cookie: otherAccountAfterSignOut },
      redirect: 'manual',
    });
    assert.ok(badAuthed.status >= 300 && badAuthed.status < 400);
    const badLocation = badAuthed.headers.get('location') ?? '';
    const badTarget = new URL(badLocation, baseUrl);
    assert.equal(badTarget.origin, new URL(baseUrl).origin, `external redirect detected for ${badQuery}: ${badLocation}`);
    assert.equal(badTarget.pathname, '/organizer/events', `expected /organizer/events fallback for ${badQuery}`);
  }
});
