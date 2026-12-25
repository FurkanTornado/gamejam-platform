import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Pool } from 'pg';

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
      // The local server is still booting.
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

async function requestJson(baseUrl, path, { method = 'GET', cookie, ip, body } = {}) {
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

test('organizer application config drives persisted synthetic application fields and answers', async (t) => {
  const connectionString = process.env.DATABASE_URL;
  assert.ok(connectionString, 'DATABASE_URL must point to a fresh isolated synthetic PostgreSQL database');
  const databaseUrl = new URL(connectionString);
  assert.ok(
    ['127.0.0.1', 'localhost', '[::1]'].includes(databaseUrl.hostname),
    'the application config test only accepts a loopback PostgreSQL host',
  );
  assert.ok(
    ['/gamejam_g03_config', '/gamejam_g03_integration'].includes(databaseUrl.pathname),
    'the application config test only accepts its dedicated synthetic database',
  );

  const pool = new Pool({ connectionString, max: 4 });
  const createdUserIds = [];
  let originalConfig;
  let eventId;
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
    if (eventId) {
      if (originalConfig) {
        await pool.query(
          'UPDATE event_application_configs SET faculties_departments = $2, field_config = $3, updated_by = $4, updated_at = $5 WHERE event_id = $1',
          [eventId, originalConfig.faculties_departments, originalConfig.field_config, originalConfig.updated_by, originalConfig.updated_at],
        );
      } else {
        await pool.query('DELETE FROM event_application_configs WHERE event_id = $1', [eventId]);
      }
    }
    if (createdUserIds.length) {
      await pool.query('DELETE FROM audit_logs WHERE actor_user_id = ANY($1::text[])', [createdUserIds]);
      await pool.query('DELETE FROM "user" WHERE id = ANY($1::text[])', [createdUserIds]);
    }
    await pool.end();
  });

  const event = (await pool.query(
    `SELECT id::text, slug, settings FROM events WHERE slug = 'yerel-game-jam-yayinlandi'`,
  )).rows[0];
  assert.ok(event, 'the seeded published synthetic event must exist');
  eventId = event.id;
  originalConfig = (await pool.query('SELECT * FROM event_application_configs WHERE event_id = $1', [eventId])).rows[0];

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
        BETTER_AUTH_SECRET: 'synthetic-application-config-test-secret-32chars',
        BETTER_AUTH_URL: baseUrl,
      },
      stdio: ['ignore', 'ignore', 'pipe'],
    },
  );
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => { logs = `${logs}${chunk}`.slice(-5000); });
  await waitForServer(child, `${baseUrl}/events/${event.slug}/apply`, () => logs);

  const runId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const accounts = {};
  for (const [role, ip] of [['organizer', '198.51.100.41'], ['applicant', '198.51.100.42']]) {
    const email = `${role}.${runId}@synthetic.test`;
    const password = `SynthPass!${runId}Aa`;
    const signedUp = await requestJson(baseUrl, '/api/auth/sign-up/email', {
      method: 'POST',
      ip,
      body: { name: `Synthetic ${role}`, email, password },
    });
    assert.equal(signedUp.response.status, 200, `${role} synthetic sign-up failed: ${signedUp.text}`);
    assert.ok(signedUp.json?.user?.id, `${role} synthetic user id missing`);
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

  async function signIn(role) {
    const account = accounts[role];
    const result = await requestJson(baseUrl, '/api/auth/sign-in/email', {
      method: 'POST',
      ip: account.ip,
      body: { email: account.email, password: account.password },
    });
    assert.equal(result.response.status, 200, `${role} synthetic sign-in failed: ${result.text}`);
    assert.match(result.cookie, /better-auth\.session_token=/, `${role} session cookie missing`);
    return result.cookie;
  }

  const organizerCookie = await signIn('organizer');
  const configInput = {
    facultiesDepartments: [
      { faculty: 'Sentetik Tasarım Fakültesi', departments: ['Etkileşimli Medya'] },
    ],
    fieldConfig: {
      githubUrl: { enabled: true, required: true },
      portfolioUrl: { enabled: false, required: false },
      experienceSummary: { enabled: true, required: true },
      toolsUsed: { enabled: false, required: false },
      motivation: { enabled: false, required: false },
      customFields: [
        { key: 'team_name', label: 'Sentetik takım adı', required: true, maxLength: 80 },
      ],
    },
  };

  const currentConfig = await requestJson(
    baseUrl,
    `/api/organizer/events/${event.slug}/application-config`,
    { cookie: organizerCookie, ip: accounts.organizer.ip },
  );
  assert.equal(currentConfig.response.status, 200, `organizer config read failed: ${currentConfig.text}`);
  assert.match(currentConfig.json.config.revision, /^[a-f0-9]{64}$/);

  const missingRevision = await requestJson(baseUrl, `/api/events/${event.slug}/application-config`, {
    method: 'PATCH',
    cookie: organizerCookie,
    ip: accounts.organizer.ip,
    body: configInput,
  });
  assert.equal(missingRevision.response.status, 400, 'config PATCH without the loaded revision must be rejected');

  const update = await requestJson(baseUrl, `/api/events/${event.slug}/application-config`, {
    method: 'PATCH',
    cookie: organizerCookie,
    ip: accounts.organizer.ip,
    body: { ...configInput, expectedRevision: currentConfig.json.config.revision },
  });
  assert.equal(update.response.status, 200, `organizer config update failed: ${update.text}`);
  assert.deepEqual(update.json.config.facultiesDepartments, configInput.facultiesDepartments);
  assert.deepEqual(update.json.config.fieldConfig, configInput.fieldConfig);

  const repeatedUpdate = await requestJson(baseUrl, `/api/events/${event.slug}/application-config`, {
    method: 'PATCH',
    cookie: organizerCookie,
    ip: accounts.organizer.ip,
    body: { ...configInput, expectedRevision: update.json.config.revision },
  });
  assert.equal(repeatedUpdate.response.status, 200, `second config save with the returned revision failed: ${repeatedUpdate.text}`);

  const publicConfig = await requestJson(baseUrl, `/api/events/${event.slug}/application-config`);
  assert.equal(publicConfig.response.status, 200, `public config read failed: ${publicConfig.text}`);
  assert.deepEqual(publicConfig.json.config.facultiesDepartments, configInput.facultiesDepartments);
  assert.deepEqual(publicConfig.json.config.fieldConfig, configInput.fieldConfig);

  const savedConfig = (await pool.query(
    `SELECT faculties_departments AS "facultiesDepartments", field_config AS "fieldConfig"
     FROM event_application_configs WHERE event_id = $1`,
    [event.id],
  )).rows[0];
  assert.deepEqual(savedConfig?.facultiesDepartments, configInput.facultiesDepartments);
  assert.deepEqual(savedConfig?.fieldConfig, configInput.fieldConfig);

  const applicantCookie = await signIn('applicant');
  const category = event.settings.categories?.[0]?.name ?? 'Synthetic Category';
  const applicationInput = {
    fullName: 'Synthetic Applicant',
    studentNumber: `SYN-${runId}`,
    phone: '+905551112233',
    universityEmail: `applicant.${runId}@baun.edu.tr`,
    faculty: 'Sentetik Tasarım Fakültesi',
    department: 'Etkileşimli Medya',
    classYear: 3,
    gpa: 3.41,
    category,
    githubUrl: 'https://github.com/synthetic-applicant',
    experienceSummary: 'Sentetik yapılandırma regresyonu için örnek deneyim.',
    customAnswers: { team_name: 'Synthetic Team' },
  };
  const application = await requestJson(baseUrl, `/api/events/${event.slug}/applications/me`, {
    method: 'POST',
    cookie: applicantCookie,
    ip: accounts.applicant.ip,
    body: applicationInput,
  });
  assert.equal(application.response.status, 201, `synthetic application failed: ${application.text}`);
  assert.equal(application.json.detail.application.faculty, applicationInput.faculty);
  assert.equal(application.json.detail.application.department, applicationInput.department);
  assert.deepEqual(application.json.detail.application.customAnswers, applicationInput.customAnswers);

  const savedApplication = (await pool.query(
    `SELECT full_name AS "fullName", student_number AS "studentNumber", faculty, department,
            github_url AS "githubUrl", experience_summary AS "experienceSummary", custom_answers AS "customAnswers"
     FROM event_applications WHERE event_id = $1 AND applicant_user_id = $2`,
    [event.id, accounts.applicant.userId],
  )).rows[0];
  assert.ok(savedApplication, 'synthetic application row must be persisted');
  assert.equal(savedApplication.fullName, applicationInput.fullName);
  assert.equal(savedApplication.studentNumber, applicationInput.studentNumber);
  assert.equal(savedApplication.faculty, applicationInput.faculty);
  assert.equal(savedApplication.department, applicationInput.department);
  assert.equal(savedApplication.githubUrl, applicationInput.githubUrl);
  assert.equal(savedApplication.experienceSummary, applicationInput.experienceSummary);
  assert.deepEqual(savedApplication.customAnswers, applicationInput.customAnswers);

  const raceBaseline = await requestJson(
    baseUrl,
    `/api/organizer/events/${event.slug}/application-config`,
    { cookie: organizerCookie, ip: accounts.organizer.ip },
  );
  assert.equal(raceBaseline.response.status, 200);
  const racePayload = (faculty) => ({
    ...configInput,
    facultiesDepartments: [{ faculty, departments: ['Sentetik Bölüm'] }],
    expectedRevision: raceBaseline.json.config.revision,
  });
  const concurrentResults = await Promise.all([
    requestJson(baseUrl, `/api/events/${event.slug}/application-config`, {
      method: 'PATCH', cookie: organizerCookie, ip: accounts.organizer.ip,
      body: racePayload('Eşzamanlı Fakülte A'),
    }),
    requestJson(baseUrl, `/api/events/${event.slug}/application-config`, {
      method: 'PATCH', cookie: organizerCookie, ip: accounts.organizer.ip,
      body: racePayload('Eşzamanlı Fakülte B'),
    }),
  ]);
  assert.deepEqual(concurrentResults.map(({ response }) => response.status).sort(), [200, 409]);
  const winner = concurrentResults.find(({ response }) => response.status === 200);
  assert.ok(winner?.json?.config?.facultiesDepartments[0].faculty.startsWith('Eşzamanlı Fakülte '));
  const persistedAfterRace = await requestJson(
    baseUrl,
    `/api/organizer/events/${event.slug}/application-config`,
    { cookie: organizerCookie, ip: accounts.organizer.ip },
  );
  assert.equal(persistedAfterRace.json.config.facultiesDepartments[0].faculty, winner.json.config.facultiesDepartments[0].faculty);
  const staleAfterRace = await requestJson(baseUrl, `/api/events/${event.slug}/application-config`, {
    method: 'PATCH', cookie: organizerCookie, ip: accounts.organizer.ip,
    body: { ...configInput, expectedRevision: raceBaseline.json.config.revision },
  });
  assert.equal(staleAfterRace.response.status, 409);
});
