import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client, Pool } from 'pg';
import { config } from 'dotenv';
import { seedSyntheticEvents } from '../scripts/seed.mjs';

config({ path: '.env.local' });

const rootDirectory = fileURLToPath(new URL('../', import.meta.url));
const nextExecutable = fileURLToPath(new URL('../node_modules/next/dist/bin/next', import.meta.url));

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error('DATABASE_URL is required. Configure an isolated synthetic database before integration tests.');
}

const testAuthSecret =
  process.env.BETTER_AUTH_SECRET && process.env.BETTER_AUTH_SECRET.length >= 32
    ? process.env.BETTER_AUTH_SECRET
    : 'synthetic-local-test-better-auth-secret-32chars-minimum-0123456789';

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
    if (child.exitCode !== null) {
      throw new Error(`Next.js server exited early. ${getLogs()}`);
    }
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1500) });
      if (response.ok) return;
    } catch {
      // Server is still booting.
    }
    await delay(250);
  }
  throw new Error(`Next.js server did not become ready. ${getLogs()}`);
}

function extractCookieHeader(response) {
  const setCookies = response.headers.getSetCookie?.() ?? [];
  return setCookies.map((cookie) => cookie.split(';')[0]).join('; ');
}

async function authFetch(baseUrl, path, { method = 'GET', cookie, ip, body, origin } = {}) {
  const headers = new Headers();
  if (cookie) headers.set('cookie', cookie);
  if (ip) headers.set('x-forwarded-for', ip);
  if (origin ?? baseUrl) headers.set('origin', origin ?? baseUrl);
  if (body !== undefined) headers.set('content-type', 'application/json');

  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  const text = await response.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }

  return { response, text, json, cookie: extractCookieHeader(response) };
}

test('authorization schema enforces 8-role catalog, membership, profile, and token constraints', async (t) => {
  const pool = new Pool({ connectionString, max: 2 });
  t.after(async () => pool.end());

  await seedSyntheticEvents(pool);

  const rolesResult = await pool.query(
    `SELECT code, display_name, scope_type, pdf_name_verified FROM roles ORDER BY code ASC`,
  );
  assert.equal(rolesResult.rowCount, 8, 'exactly eight canonical domain roles must be seeded');
  assert.deepEqual(rolesResult.rows, [
    { code: 'applicant', display_name: 'Başvuru Sahibi', scope_type: 'event', pdf_name_verified: true },
    { code: 'assistant', display_name: 'Yardımcı Eğitmen', scope_type: 'event', pdf_name_verified: true },
    { code: 'instructor', display_name: 'Eğitmen', scope_type: 'event', pdf_name_verified: true },
    { code: 'jury', display_name: 'Jüri', scope_type: 'event', pdf_name_verified: true },
    { code: 'organizer', display_name: 'Organizatör', scope_type: 'event', pdf_name_verified: true },
    { code: 'participant', display_name: 'Katılımcı', scope_type: 'event', pdf_name_verified: true },
    { code: 'system_admin', display_name: 'Sistem Yöneticisi', scope_type: 'global', pdf_name_verified: true },
    { code: 'visitor', display_name: 'Ziyaretçi', scope_type: 'public', pdf_name_verified: true },
  ]);

  const eventRow = (await pool.query(`SELECT id FROM events WHERE slug = 'yerel-game-jam-yayinlandi'`)).rows[0];
  assert.ok(eventRow?.id, 'seeded published event must exist');

  const client = new Client({ connectionString });
  await client.connect();
  try {
    await client.query('BEGIN');
    const syntheticUserId = `schema_constraint_user_${Date.now()}`;
    await client.query(
      `INSERT INTO "user" ("id", "name", "email", "emailVerified")
       VALUES ($1, 'Constraint User', $2, false)`,
      [syntheticUserId, `${syntheticUserId}@synthetic.test`],
    );

    await client.query('SAVEPOINT invalid_profile_deactivated');
    await assert.rejects(
      client.query(
        `INSERT INTO user_profiles (user_id, display_name, account_status, deactivated_at)
         VALUES ($1, 'Constraint User', 'inactive', NULL)`,
        [syntheticUserId],
      ),
      (error) => error.code === '23514',
    );
    await client.query('ROLLBACK TO SAVEPOINT invalid_profile_deactivated');

    await client.query('SAVEPOINT invalid_event_role_visitor');
    await assert.rejects(
      client.query(
        `INSERT INTO event_memberships (event_id, user_id, role_code)
         VALUES ($1, $2, 'visitor')`,
        [eventRow.id, syntheticUserId],
      ),
      (error) => error.code === '23514',
    );
    await client.query('ROLLBACK TO SAVEPOINT invalid_event_role_visitor');

    await client.query('SAVEPOINT invalid_global_role');
    await assert.rejects(
      client.query(
        `INSERT INTO user_global_roles (user_id, role_code)
         VALUES ($1, 'organizer')`,
        [syntheticUserId],
      ),
      (error) => error.code === '23514',
    );
    await client.query('ROLLBACK TO SAVEPOINT invalid_global_role');

    await client.query(
      `INSERT INTO event_memberships (event_id, user_id, role_code)
       VALUES ($1, $2, 'organizer'), ($1, $2, 'instructor')`,
      [eventRow.id, syntheticUserId],
    );

    await client.query('SAVEPOINT duplicate_event_role');
    await assert.rejects(
      client.query(
        `INSERT INTO event_memberships (event_id, user_id, role_code)
         VALUES ($1, $2, 'organizer')`,
        [eventRow.id, syntheticUserId],
      ),
      (error) => error.code === '23505',
    );
    await client.query('ROLLBACK TO SAVEPOINT duplicate_event_role');

    await client.query('SAVEPOINT invalid_token_hash');
    await assert.rejects(
      client.query(
        `INSERT INTO one_time_tokens (user_id, purpose, token_hash, expires_at)
         VALUES ($1, 'account_activation', 'not-a-sha256-hash', CURRENT_TIMESTAMP + INTERVAL '10 minutes')`,
        [syntheticUserId],
      ),
      (error) => error.code === '23514',
    );
    await client.query('ROLLBACK TO SAVEPOINT invalid_token_hash');

    await client.query('ROLLBACK');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    await client.end();
  }
});

test('Better Auth lifecycle, multi-role event isolation (AC-07), resource ownership, deactivation, single-use tokens, audit logs, and login rate limit', async (t) => {
  const pool = new Pool({ connectionString, max: 3 });
  const runId = Date.now();
  const createdUserIds = [];

  await seedSyntheticEvents(pool);
  const eventsRes = await pool.query(
    `SELECT id::text, slug, name FROM events WHERE slug IN ('yerel-game-jam-yayinlandi', 'yerel-game-jam-arsiv')`,
  );
  const eventA = eventsRes.rows.find((row) => row.slug === 'yerel-game-jam-yayinlandi');
  const eventB = eventsRes.rows.find((row) => row.slug === 'yerel-game-jam-arsiv');
  assert.ok(eventA && eventB, 'two synthetic events are required for isolation checks');

  const port = await reservePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const child = spawn(
    process.execPath,
    [nextExecutable, 'start', '--hostname', '127.0.0.1', '--port', String(port)],
    {
      cwd: rootDirectory,
      env: {
        ...process.env,
        NEXT_TELEMETRY_DISABLED: '1',
        BETTER_AUTH_SECRET: testAuthSecret,
        BETTER_AUTH_URL: baseUrl,
      },
      stdio: ['ignore', 'ignore', 'pipe'],
    },
  );
  let logs = '';
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => {
    logs = `${logs}${chunk}`.slice(-5000);
  });

  t.after(async () => {
    child.kill('SIGTERM');
    await Promise.race([
      new Promise((resolve) => child.once('exit', resolve)),
      delay(5000).then(() => child.kill('SIGKILL')),
    ]);

    if (createdUserIds.length > 0) {
      await pool.query(`DELETE FROM audit_logs WHERE actor_user_id = ANY($1::text[]) OR resource_id = ANY($1::text[])`, [createdUserIds]);
      await pool.query(`DELETE FROM "user" WHERE "id" = ANY($1::text[])`, [createdUserIds]);
    }
    await pool.query(`DELETE FROM audit_logs WHERE metadata->>'eventSlug' IN ('yerel-game-jam-yayinlandi', 'yerel-game-jam-arsiv')`);
    await pool.query(`DELETE FROM "rateLimit" WHERE "key" LIKE '198.51.100.%'`);
    await pool.end();
  });

  await waitForServer(child, baseUrl, () => logs);

  async function signUpSynthetic(label, ip, password = `SynthPass!${runId}Ab`) {
    const email = `${label}.${runId}@synthetic.test`;
    const signUp = await authFetch(baseUrl, '/api/auth/sign-up/email', {
      method: 'POST',
      ip,
      body: {
        name: `Synthetic ${label}`,
        email,
        password,
      },
    });
    assert.equal(signUp.response.status, 200, `sign-up failed for ${label}: ${signUp.text}`);
    assert.ok(signUp.json?.user?.id, `missing user id for ${label}`);
    createdUserIds.push(signUp.json.user.id);

    return {
      id: signUp.json.user.id,
      email,
      password,
      ip,
    };
  }

  async function signInSynthetic(account) {
    const res = await authFetch(baseUrl, '/api/auth/sign-in/email', {
      method: 'POST',
      ip: account.ip,
      body: { email: account.email, password: account.password },
    });
    assert.equal(res.response.status, 200, `sign-in failed for ${account.email}: ${res.text}`);
    assert.ok(res.cookie.includes('better-auth.session_token='), `session cookie missing for ${account.email}`);

    const setCookieHeader = res.response.headers.getSetCookie?.().join('; ') ?? '';
    assert.match(setCookieHeader, /HttpOnly/i, 'session cookie must be HttpOnly');
    assert.match(setCookieHeader, /SameSite=Lax/i, 'session cookie must be SameSite=Lax');

    return { ...account, cookie: res.cookie };
  }

  async function activateSyntheticByAdmin(admin, account) {
    const activation = await authFetch(baseUrl, `/api/admin/users/${account.id}/status`, {
      method: 'PATCH',
      cookie: admin.cookie,
      ip: admin.ip,
      body: { accountStatus: 'active' },
    });
    assert.equal(activation.response.status, 200, `admin activation failed for ${account.email}: ${activation.text}`);
  }

  // 1. Short password is rejected by policy (min 10 chars).
  const weakSignUp = await authFetch(baseUrl, '/api/auth/sign-up/email', {
    method: 'POST',
    ip: '198.51.100.10',
    body: {
      name: 'Weak Pass',
      email: `weak.${runId}@synthetic.test`,
      password: 'short',
    },
  });
  assert.equal(weakSignUp.response.status, 400, 'passwords shorter than 10 chars must be rejected');

  // 2. Create synthetic actors with isolated RFC 5737 test IPs.
  const adminSignup = await signUpSynthetic('admin', '198.51.100.11');
  await pool.query(
    `UPDATE user_profiles SET account_status = 'active', updated_at = CURRENT_TIMESTAMP WHERE user_id = $1`,
    [adminSignup.id],
  );
  const admin = await signInSynthetic(adminSignup);
  await pool.query(
    `INSERT INTO user_global_roles (user_id, role_code) VALUES ($1, 'system_admin')`,
    [admin.id],
  );

  const org1Signup = await signUpSynthetic('org1', '198.51.100.12');
  await activateSyntheticByAdmin(admin, org1Signup);
  const org1 = await signInSynthetic(org1Signup);
  const org2Signup = await signUpSynthetic('org2', '198.51.100.13');
  await activateSyntheticByAdmin(admin, org2Signup);
  const org2 = await signInSynthetic(org2Signup);
  const participantASignup = await signUpSynthetic('parta', '198.51.100.14');
  await activateSyntheticByAdmin(admin, participantASignup);
  const participantA = await signInSynthetic(participantASignup);
  const participantA2Signup = await signUpSynthetic('parta2', '198.51.100.15');
  await activateSyntheticByAdmin(admin, participantA2Signup);
  const participantA2 = await signInSynthetic(participantA2Signup);
  const participantBSignup = await signUpSynthetic('partb', '198.51.100.16');
  await activateSyntheticByAdmin(admin, participantBSignup);
  const participantB = await signInSynthetic(participantBSignup);

  // Verify scrypt password hash stored in PostgreSQL (never plaintext).
  const accountHashRes = await pool.query(
    `SELECT "password" FROM "account" WHERE "userId" = $1 AND "providerId" = 'credential'`,
    [org1.id],
  );
  assert.equal(accountHashRes.rowCount, 1);
  assert.notEqual(accountHashRes.rows[0].password, org1.password);
  assert.match(accountHashRes.rows[0].password, /^[a-f0-9]+:[a-f0-9]+$/, 'Better Auth scrypt salt:key hash format');

  // Bootstrap initial Event A organizer and participant memberships in PostgreSQL.
  await pool.query(
    `INSERT INTO event_memberships (event_id, user_id, role_code, assigned_by)
     VALUES
       ($1, $2, 'organizer', $4),
       ($1, $2, 'instructor', $4),
       ($3, $5, 'participant', $4)`,
    [eventA.id, org1.id, eventB.id, admin.id, participantB.id],
  );

  // 3. Unauthenticated and invalid session checks.
  const unauthMe = await authFetch(baseUrl, '/api/me', { ip: '198.51.100.20' });
  assert.equal(unauthMe.response.status, 401);

  const invalidCookieMe = await authFetch(baseUrl, '/api/me', {
    ip: '198.51.100.20',
    cookie: 'better-auth.session_token=invalid-token-value',
  });
  assert.equal(invalidCookieMe.response.status, 401);

  // 4. Multi-role & multiple organizers per event via HTTP route.
  const addOrg2 = await authFetch(baseUrl, `/api/events/${eventA.slug}/members`, {
    method: 'POST',
    cookie: org1.cookie,
    ip: org1.ip,
    body: { userId: org2.id, roleCode: 'organizer' },
  });
  assert.equal(addOrg2.response.status, 201, `org1 should assign org2 as second organizer: ${addOrg2.text}`);

  // Second organizer assigns participantA and participantA2 to Event A.
  const addPartA = await authFetch(baseUrl, `/api/events/${eventA.slug}/members`, {
    method: 'POST',
    cookie: org2.cookie,
    ip: org2.ip,
    body: { userId: participantA.id, roleCode: 'participant' },
  });
  assert.equal(addPartA.response.status, 201);

  const addPartA2 = await authFetch(baseUrl, `/api/events/${eventA.slug}/members`, {
    method: 'POST',
    cookie: org2.cookie,
    ip: org2.ip,
    body: { userId: participantA2.id, roleCode: 'participant' },
  });
  assert.equal(addPartA2.response.status, 201);

  // Verify org1 sees both roles (organizer + instructor) in /api/me.
  const org1Me = await authFetch(baseUrl, '/api/me', { cookie: org1.cookie, ip: org1.ip });
  assert.equal(org1Me.response.status, 200);
  const org1EventARoles = org1Me.json.user.eventMemberships
    .filter((m) => m.eventSlug === eventA.slug)
    .map((m) => m.roleCode)
    .sort();
  assert.deepEqual(org1EventARoles, ['instructor', 'organizer']);

  // 5. AC-07 Event isolation: Event A member allowed on Event A, denied on Event B with zero Event B leakage.
  const partAEventA = await authFetch(baseUrl, `/api/events/${eventA.slug}/authorization`, {
    cookie: participantA.cookie,
    ip: participantA.ip,
  });
  assert.equal(partAEventA.response.status, 200);
  assert.equal(partAEventA.json.authorization.allowed, true);
  assert.deepEqual(partAEventA.json.authorization.eventRoles, ['participant']);

  const partAEventB = await authFetch(baseUrl, `/api/events/${eventB.slug}/authorization`, {
    cookie: participantA.cookie,
    ip: participantA.ip,
  });
  assert.equal(partAEventB.response.status, 403, 'AC-07: Event A participant must be denied access to Event B');
  assert.doesNotMatch(partAEventB.text, new RegExp(eventB.name), '403 response must not leak Event B details');

  // Event A organizer must also be denied on Event B.
  const org1EventBMembers = await authFetch(baseUrl, `/api/events/${eventB.slug}/members`, {
    cookie: org1.cookie,
    ip: org1.ip,
  });
  assert.equal(org1EventBMembers.response.status, 403, 'Event A organizer must not manage Event B');

  // Participant cannot manage Event A members or read audit logs.
  const partAManageDeny = await authFetch(baseUrl, `/api/events/${eventA.slug}/members`, {
    cookie: participantA.cookie,
    ip: participantA.ip,
  });
  assert.equal(partAManageDeny.response.status, 403);

  const partAAuditDeny = await authFetch(baseUrl, `/api/events/${eventA.slug}/audit-logs`, {
    cookie: participantA.cookie,
    ip: participantA.ip,
  });
  assert.equal(partAAuditDeny.response.status, 403);

  // 6. Resource ownership and cross-event resource isolation.
  const createdResources = await pool.query(
    `INSERT INTO event_resource_records (event_id, owner_user_id, resource_type, title)
     VALUES
       ($1, $2, 'member_private_note', 'Synthetic Private Note A'),
       ($1, $3, 'event_workspace_note', 'Synthetic Workspace Note A'),
       ($4, $5, 'member_private_note', 'Synthetic Private Note B')
     RETURNING id::text, event_id::text AS "eventId", resource_type AS "resourceType"`,
    [eventA.id, participantA.id, org1.id, eventB.id, participantB.id],
  );
  const [privateNoteA, workspaceNoteA, privateNoteB] = createdResources.rows;

  // Owner reads own private note -> 200.
  const ownerRead = await authFetch(
    baseUrl,
    `/api/events/${eventA.slug}/resources/${privateNoteA.id}`,
    { cookie: participantA.cookie, ip: participantA.ip },
  );
  assert.equal(ownerRead.response.status, 200);
  assert.equal(ownerRead.json.resource.title, 'Synthetic Private Note A');

  // Another participant in same event reads privateNoteA -> 403.
  const peerReadDeny = await authFetch(
    baseUrl,
    `/api/events/${eventA.slug}/resources/${privateNoteA.id}`,
    { cookie: participantA2.cookie, ip: participantA2.ip },
  );
  assert.equal(peerReadDeny.response.status, 403);
  assert.doesNotMatch(peerReadDeny.text, /Synthetic Private Note A/);

  // Same peer reads shared workspaceNoteA -> 200.
  const peerWorkspaceRead = await authFetch(
    baseUrl,
    `/api/events/${eventA.slug}/resources/${workspaceNoteA.id}`,
    { cookie: participantA2.cookie, ip: participantA2.ip },
  );
  assert.equal(peerWorkspaceRead.response.status, 200);

  // Event A organizer reads privateNoteA -> 200.
  const orgReadPrivate = await authFetch(
    baseUrl,
    `/api/events/${eventA.slug}/resources/${privateNoteA.id}`,
    { cookie: org1.cookie, ip: org1.ip },
  );
  assert.equal(orgReadPrivate.response.status, 200);

  // Event A participant probing Event B resource via Event B slug -> 403; via Event A slug -> 404.
  const crossEventB = await authFetch(
    baseUrl,
    `/api/events/${eventB.slug}/resources/${privateNoteB.id}`,
    { cookie: participantA.cookie, ip: participantA.ip },
  );
  assert.equal(crossEventB.response.status, 403);
  assert.doesNotMatch(crossEventB.text, /Synthetic Private Note B/);

  const crossEventMismatch = await authFetch(
    baseUrl,
    `/api/events/${eventA.slug}/resources/${privateNoteB.id}`,
    { cookie: participantA.cookie, ip: participantA.ip },
  );
  assert.equal(crossEventMismatch.response.status, 404);

  // 7. Audit logs record actor/action/resource/outcome.
  const auditRes = await authFetch(baseUrl, `/api/events/${eventA.slug}/audit-logs?limit=50`, {
    cookie: org1.cookie,
    ip: org1.ip,
  });
  assert.equal(auditRes.response.status, 200);
  const actions = auditRes.json.logs.map((entry) => `${entry.action}:${entry.outcome}`);
  assert.ok(actions.includes('event_membership:assign:succeeded'), 'membership assignment must be audited');
  assert.ok(actions.includes('event:read_private_resource:denied'), 'denied resource access must be audited');
  assert.ok(actions.includes('event:read_private_resource:allowed'), 'allowed resource access must be audited');

  // 8. Profile update & sign-out revocation (immediately invalidates DB session).
  const profilePatch = await authFetch(baseUrl, '/api/me', {
    method: 'PATCH',
    cookie: participantA2.cookie,
    ip: participantA2.ip,
    body: { displayName: 'Güncel Sentetik Katılımcı' },
  });
  assert.equal(profilePatch.response.status, 200);
  assert.equal(profilePatch.json.profile.displayName, 'Güncel Sentetik Katılımcı');

  const signOutRes = await authFetch(baseUrl, '/api/auth/sign-out', {
    method: 'POST',
    cookie: participantA2.cookie,
    ip: participantA2.ip,
    body: {},
  });
  assert.equal(signOutRes.response.status, 200);

  const afterSignOutMe = await authFetch(baseUrl, '/api/me', {
    cookie: participantA2.cookie,
    ip: participantA2.ip,
  });
  assert.equal(afterSignOutMe.response.status, 401, 'revoked session must immediately return 401');

  // 9. Password change revokes other sessions and updates credential hash.
  const org2SecondLogin = await authFetch(baseUrl, '/api/auth/sign-in/email', {
    method: 'POST',
    ip: '198.51.100.30',
    body: { email: org2.email, password: org2.password },
  });
  assert.equal(org2SecondLogin.response.status, 200);
  const org2OtherCookie = org2SecondLogin.cookie;

  const newOrg2Password = `NewOrgPass!${runId}Xy`;
  const changePassRes = await authFetch(baseUrl, '/api/me/password', {
    method: 'POST',
    cookie: org2.cookie,
    ip: org2.ip,
    body: {
      currentPassword: org2.password,
      newPassword: newOrg2Password,
    },
  });
  assert.equal(changePassRes.response.status, 200);

  const otherSessionAfterChange = await authFetch(baseUrl, '/api/me', {
    cookie: org2OtherCookie,
    ip: '198.51.100.30',
  });
  assert.equal(otherSessionAfterChange.response.status, 401, 'other sessions must be revoked on password change');

  const oldPassSignIn = await authFetch(baseUrl, '/api/auth/sign-in/email', {
    method: 'POST',
    ip: '198.51.100.31',
    body: { email: org2.email, password: org2.password },
  });
  assert.equal(oldPassSignIn.response.status, 401, 'old password must fail after change');

  const newPassSignIn = await authFetch(baseUrl, '/api/auth/sign-in/email', {
    method: 'POST',
    ip: '198.51.100.32',
    body: { email: org2.email, password: newOrg2Password },
  });
  assert.equal(newPassSignIn.response.status, 200, 'new password must succeed after change');

  // 10. Account deactivation immediately revokes active sessions and blocks sign-in.
  const nonAdminDeactivate = await authFetch(baseUrl, `/api/admin/users/${participantA.id}/status`, {
    method: 'PATCH',
    cookie: org1.cookie,
    ip: org1.ip,
    body: { accountStatus: 'inactive' },
  });
  assert.equal(nonAdminDeactivate.response.status, 403, 'non-admin cannot deactivate user accounts');

  const adminDeactivate = await authFetch(baseUrl, `/api/admin/users/${participantA.id}/status`, {
    method: 'PATCH',
    cookie: admin.cookie,
    ip: admin.ip,
    body: { accountStatus: 'inactive' },
  });
  assert.equal(adminDeactivate.response.status, 200);
  assert.ok(adminDeactivate.json.revokedSessions >= 1);

  const deactivatedMe = await authFetch(baseUrl, '/api/me', {
    cookie: participantA.cookie,
    ip: participantA.ip,
  });
  assert.equal(deactivatedMe.response.status, 401, 'deactivated user session must be revoked');

  const deactivatedSignIn = await authFetch(baseUrl, '/api/auth/sign-in/email', {
    method: 'POST',
    ip: '198.51.100.33',
    body: { email: participantA.email, password: participantA.password },
  });
  assert.equal(deactivatedSignIn.response.status, 403, 'deactivated user must not be allowed to sign in');

  // 11. Single-use account activation token activates account once and rejects second use.
  const issueActivation = await authFetch(baseUrl, '/api/auth/tokens', {
    method: 'POST',
    cookie: admin.cookie,
    ip: admin.ip,
    body: {
      mode: 'issue',
      targetUserId: participantA.id,
      purpose: 'account_activation',
      ttlMinutes: 15,
    },
  });
  assert.equal(issueActivation.response.status, 201);
  const activationRawToken = issueActivation.json.issued.rawToken;
  const expectedActivationHash = createHash('sha256').update(activationRawToken, 'utf8').digest('hex');

  const storedTokenRes = await pool.query(
    `SELECT token_hash, consumed_at FROM one_time_tokens WHERE id = $1::bigint`,
    [issueActivation.json.issued.tokenId],
  );
  assert.equal(storedTokenRes.rows[0].token_hash, expectedActivationHash, 'DB must store SHA-256 hash only');
  assert.notEqual(storedTokenRes.rows[0].token_hash, activationRawToken);

  const activatedPassword = `ActivatedPass!${runId}Zz`;
  const consumeActivation1 = await authFetch(baseUrl, '/api/auth/tokens', {
    method: 'POST',
    ip: '198.51.100.34',
    body: {
      mode: 'consume',
      purpose: 'account_activation',
      token: activationRawToken,
      newPassword: activatedPassword,
    },
  });
  assert.equal(consumeActivation1.response.status, 200);

  // Replay attempt with same single-use activation token must fail.
  const consumeActivation2 = await authFetch(baseUrl, '/api/auth/tokens', {
    method: 'POST',
    ip: '198.51.100.34',
    body: {
      mode: 'consume',
      purpose: 'account_activation',
      token: activationRawToken,
      newPassword: `AnotherPass!${runId}Qq`,
    },
  });
  assert.equal(consumeActivation2.response.status, 400);
  assert.equal(consumeActivation2.json.error.code, 'INVALID_TOKEN');

  const activatedLogin = await authFetch(baseUrl, '/api/auth/sign-in/email', {
    method: 'POST',
    ip: '198.51.100.35',
    body: { email: participantA.email, password: activatedPassword },
  });
  assert.equal(activatedLogin.response.status, 200, 'activated account must sign in with new password');

  // 12. Single-use password reset token revokes active session and rejects second use.
  const issueReset = await authFetch(baseUrl, '/api/auth/tokens', {
    method: 'POST',
    cookie: admin.cookie,
    ip: admin.ip,
    body: {
      mode: 'issue',
      targetUserId: participantA.id,
      purpose: 'password_reset',
      ttlMinutes: 15,
    },
  });
  assert.equal(issueReset.response.status, 201);
  const resetRawToken = issueReset.json.issued.rawToken;
  const resetPassword = `ResetPass!${runId}Ww`;

  const consumeReset1 = await authFetch(baseUrl, '/api/auth/tokens', {
    method: 'POST',
    ip: '198.51.100.36',
    body: {
      mode: 'consume',
      purpose: 'password_reset',
      token: resetRawToken,
      newPassword: resetPassword,
    },
  });
  assert.equal(consumeReset1.response.status, 200);
  assert.ok(consumeReset1.json.consumed.revokedSessions >= 1);

  const sessionAfterReset = await authFetch(baseUrl, '/api/me', {
    cookie: activatedLogin.cookie,
    ip: '198.51.100.35',
  });
  assert.equal(sessionAfterReset.response.status, 401, 'password reset must revoke existing sessions');

  const consumeReset2 = await authFetch(baseUrl, '/api/auth/tokens', {
    method: 'POST',
    ip: '198.51.100.36',
    body: {
      mode: 'consume',
      purpose: 'password_reset',
      token: resetRawToken,
      newPassword: `ResetPass2!${runId}Ww`,
    },
  });
  assert.equal(consumeReset2.response.status, 400);
  assert.equal(consumeReset2.json.error.code, 'INVALID_TOKEN');

  // 13. Login rate limiting (10 req / 60s per client IP in PostgreSQL "rateLimit").
  const rateLimitIp = '198.51.100.250';
  for (let attempt = 1; attempt <= 10; attempt += 1) {
    const attemptRes = await authFetch(baseUrl, '/api/auth/sign-in/email', {
      method: 'POST',
      ip: rateLimitIp,
      body: { email: participantA.email, password: 'WrongPassword12345!' },
    });
    assert.equal(attemptRes.response.status, 401, `attempt ${attempt} before limit should return 401`);
  }

  const throttledRes = await authFetch(baseUrl, '/api/auth/sign-in/email', {
    method: 'POST',
    ip: rateLimitIp,
    body: { email: participantA.email, password: resetPassword },
  });
  assert.equal(throttledRes.response.status, 429, '11th login request in 60s must be rate-limited (429)');
  assert.ok(throttledRes.response.headers.get('x-retry-after'), '429 must include X-Retry-After header');

  const rateRow = await pool.query(
    `SELECT "key", "count" FROM "rateLimit" WHERE "key" LIKE $1`,
    [`${rateLimitIp}%`],
  );
  assert.ok(rateRow.rowCount >= 1, 'DB-backed rate limit row must exist in PostgreSQL');
});
