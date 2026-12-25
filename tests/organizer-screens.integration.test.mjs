import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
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
      // Server is still booting.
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

test('organizer UI sources remove raw JSON editors, technical jargon, and verbose countdown notes', async () => {
  const [editorSrc, appsSrc, configSrc, dashboardSrc, eventsPageSrc, slugPageSrc, countdownSrc, chromeCss] =
    await Promise.all([
      readFile(new URL('../src/app/components/organizer-event-editor.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../src/app/components/organizer-applications-panel.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../src/app/components/organizer-application-config-editor.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../src/app/components/organizer-event-dashboard.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../src/app/organizer/events/page.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../src/app/organizer/events/[slug]/page.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../src/app/components/event-countdown.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../src/app/components/site-chrome.module.css', import.meta.url), 'utf8'),
    ]);

  // Raw JSON editors are removed.
  assert.doesNotMatch(editorSrc, /JSON\.parse|name="stages".*textarea|defaultValue=\{JSON\.stringify/s);
  assert.doesNotMatch(appsSrc, /configJson|JSON\.parse/);
  assert.doesNotMatch(configSrc, /configJson|JSON\.parse/);

  // Fixed 2027 / 2027-05-15 defaults are removed from new event form.
  assert.doesNotMatch(dashboardSrc, /defaultValue=\{2027\}|defaultValue="2027-05-15"|tema v/);

  // Technical copy is replaced with plain Turkish.
  assert.doesNotMatch(slugPageSrc, /PostgreSQL'e kaydedilir/);
  assert.doesNotMatch(editorSrc, /public yolu|TEMA v|tema v/i);
  assert.doesNotMatch(eventsPageSrc, /PostgreSQL|TEMA v/i);
  assert.doesNotMatch(appsSrc, /'Outbox|Yerel Sentetik Outbox|outbox kaydı|outbox işlendi|Outbox çalıştırma|Outbox işlenemedi/i);
  assert.match(appsSrc, /Bekleyen test e-postaları/);

  // Security control invariants remain intact.
  assert.match(appsSrc, /studentReviewIdentityOf\(identity\)/);
  assert.match(appsSrc, /documentId,/);
  assert.match(appsSrc, /response\.status === 409/);

  // Countdown keeps +03:00 target and Europe/Istanbul day check without verbose captions.
  assert.match(countdownSrc, /T00:00:00\+03:00/);
  assert.match(countdownSrc, /Europe\/Istanbul/);
  assert.match(countdownSrc, /Etkinlik günü geldi\./);
  assert.match(countdownSrc, /Etkinlik tarihi geçti\./);
  assert.doesNotMatch(countdownSrc, /Hedef:|\(TSİ 00:00\)/);

  // Sticky header uses opaque surface rather than translucent glass token.
  assert.match(chromeCss, /background:\s*var\(--surface-canvas\)/);
  assert.doesNotMatch(chromeCss, /var\(--surface-glass\)/);
});

test('organizer screens enforce boundaries, hide raw JSON textareas, and round-trip structured payloads', async (t) => {
  const connectionString = process.env.DATABASE_URL;
  assert.ok(connectionString, 'DATABASE_URL must point to an isolated synthetic PostgreSQL database');
  const databaseUrl = new URL(connectionString);
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(databaseUrl.hostname));
  assert.equal(databaseUrl.pathname, '/gamejam_g03_integration');

  const pool = new Pool({ connectionString, max: 4 });
  const createdUserIds = [];
  const createdEventIds = [];
  let originalConfig;
  let publishedEventId;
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
    if (publishedEventId) {
      if (originalConfig) {
        await pool.query(
          'UPDATE event_application_configs SET faculties_departments = $2, field_config = $3, updated_by = $4, updated_at = $5 WHERE event_id = $1',
          [
            publishedEventId,
            originalConfig.faculties_departments,
            originalConfig.field_config,
            originalConfig.updated_by,
            originalConfig.updated_at,
          ],
        );
      } else {
        await pool.query('DELETE FROM event_application_configs WHERE event_id = $1', [publishedEventId]);
      }
    }
    if (createdEventIds.length) {
      await pool.query(
        `UPDATE events SET status = 'draft' WHERE id = ANY($1::bigint[])`,
        [createdEventIds],
      );
      await pool.query('DELETE FROM event_memberships WHERE event_id = ANY($1::bigint[])', [createdEventIds]);
    }
    if (createdUserIds.length) {
      await pool.query('DELETE FROM audit_logs WHERE actor_user_id = ANY($1::text[])', [createdUserIds]);
      await pool.query('DELETE FROM "user" WHERE id = ANY($1::text[])', [createdUserIds]);
    }
    await pool.end();
  });

  const publishedEvent = (await pool.query(
    `SELECT id::text, slug FROM events WHERE slug = 'yerel-game-jam-yayinlandi'`,
  )).rows[0];
  assert.ok(publishedEvent, 'seeded published synthetic event must exist');
  publishedEventId = publishedEvent.id;
  originalConfig = (await pool.query(
    'SELECT * FROM event_application_configs WHERE event_id = $1',
    [publishedEventId],
  )).rows[0];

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
        BETTER_AUTH_SECRET: 'synthetic-organizer-screens-test-secret-32chars',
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
  for (const [role, ip] of [
    ['organizer', '198.51.100.71'],
    ['student', '198.51.100.72'],
  ]) {
    const email = `${role}.screens.${runId}@synthetic.test`;
    const password = `SynthPass!${runId}Aa`;
    const signedUp = await requestJson(baseUrl, '/api/auth/sign-up/email', {
      method: 'POST',
      ip,
      body: { name: `Synthetic ${role}`, email, password },
    });
    assert.equal(signedUp.response.status, 200, `${role} sign-up failed: ${signedUp.text}`);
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
    [publishedEvent.id, accounts.organizer.userId, accounts.student.userId],
  );

  async function signIn(role) {
    const account = accounts[role];
    const res = await requestJson(baseUrl, '/api/auth/sign-in/email', {
      method: 'POST',
      ip: account.ip,
      body: { email: account.email, password: account.password },
    });
    assert.equal(res.response.status, 200, `${role} sign-in failed: ${res.text}`);
    return res.cookie;
  }

  // Create a synthetic draft event for round-tripping all 7 structured lists via existing API.
  const organizerCookie = await signIn('organizer');
  const studentCookie = await signIn('student');

  const createPayload = {
    name: `Sentetik Düzenleyici ${runId}`,
    year: 2028,
    eventDate: '2028-04-22',
    description: 'Form veri biçimi testi için sentetik etkinlik.',
    location: '',
    contactEmail: '',
    rules: '',
    registrationOpenDate: null,
    registrationCloseDate: null,
    settings: {
      stages: [],
      categories: [],
      calendar: [],
      sponsors: [],
      instructors: [],
      organizers: [],
      faqs: [],
      visibility: {
        public: true,
        showSponsors: true,
        showInstructors: true,
        showOrganizers: true,
        showCountdown: true,
      },
    },
    theme: {
      accentColor: '#3157e8',
      backgroundColor: '#f7f8fa',
      surfaceColor: '#ffffff',
      textColor: '#17202c',
      fontFamily: 'system',
      homeLayout: 'hero',
      logoPath: '',
      coverPath: '',
      backgroundPath: '',
    },
  };

  const created = await requestJson(baseUrl, '/api/organizer/events', {
    method: 'POST',
    cookie: organizerCookie,
    ip: accounts.organizer.ip,
    body: createPayload,
  });
  assert.equal(created.response.status, 201, `draft creation failed: ${created.text}`);
  const testEvent = created.json.event;
  createdEventIds.push(testEvent.id);

  // Ensure our organizer can manage the newly created synthetic draft event
  assert.ok(testEvent.id);

  // Also confirm countdown day-boundary logic for Europe/Istanbul (today vs past vs future).
  const countdownSrc = await readFile(new URL('../src/app/components/event-countdown.tsx', import.meta.url), 'utf8');
  const fnMatch = countdownSrc.match(/function getIstanbulDateString\(now: Date\): string \{[\s\S]*?\n\}/);
  assert.ok(fnMatch, 'getIstanbulDateString helper must exist');
  const getIstanbulDateString = new Function('now', fnMatch[0].replace('function getIstanbulDateString(now: Date): string', 'function fn(now)') + '; return fn(now);');
  assert.equal(getIstanbulDateString(new Date('2026-12-23T20:59:59Z')), '2026-12-23');
  assert.equal(getIstanbulDateString(new Date('2026-12-23T21:00:00Z')), '2026-12-24');
  assert.equal(getIstanbulDateString(new Date('2026-12-24T20:59:59Z')), '2026-12-24');
  assert.equal(getIstanbulDateString(new Date('2026-12-24T21:00:00Z')), '2026-12-25');

  // Exact PATCH payload shape generated by OrganizerEventEditor (all 7 structured lists filled).
  const patchPayload = {
    slug: testEvent.slug,
    name: testEvent.name,
    year: 2028,
    description: 'Güncellenmiş sentetik etkinlik açıklaması.',
    eventDate: '2028-04-22',
    location: 'Sentetik Salon',
    contactEmail: 'sentetik@ornek.test',
    rules: 'Yalnız sentetik örnek kurallar.',
    registrationOpenDate: '2028-03-01',
    registrationCloseDate: '2028-04-15',
    settings: {
      stages: [
        { name: 'Açılış', startDate: '2028-04-22', endDate: '2028-04-22' },
        { name: 'Geliştirme', startDate: '2028-04-22', endDate: '2028-04-24' },
      ],
      categories: [
        { name: 'Yazılım', capacity: 60 },
        { name: 'Sanat', capacity: 40 },
      ],
      calendar: [
        { label: 'Tema duyurusu', date: '2028-04-22', details: 'Ana salonda açıklanır.' },
      ],
      sponsors: [
        { name: 'Sentetik Destekçi', logoPath: '/events/sponsor.svg', website: 'https://ornek.test' },
      ],
      instructors: [
        { name: 'Sentetik Eğitmen', role: 'Oyun tasarımı', bio: 'Örnek eğitmen tanımı.' },
      ],
      organizers: [
        { name: 'Sentetik Organizatör', role: 'Koordinasyon', bio: 'Örnek organizatör tanımı.' },
      ],
      faqs: [
        { question: 'Katılım ücretli mi?', answer: 'Hayır, ücretsizdir.' },
      ],
      visibility: {
        public: true,
        showSponsors: true,
        showInstructors: true,
        showOrganizers: true,
        showCountdown: false,
      },
    },
    theme: {
      accentColor: '#b83817',
      backgroundColor: '#f6f3ec',
      surfaceColor: '#fcfaf6',
      textColor: '#181614',
      fontFamily: 'serif',
      homeLayout: 'editorial',
      logoPath: '/events/logo.svg',
      coverPath: '/events/cover.webp',
      backgroundPath: '/events/bg.webp',
    },
    status: 'draft',
  };

  const missingEventRevision = await requestJson(baseUrl, `/api/organizer/events/${testEvent.slug}`, {
    method: 'PATCH',
    cookie: organizerCookie,
    ip: accounts.organizer.ip,
    body: patchPayload,
  });
  assert.equal(missingEventRevision.response.status, 400, 'event PATCH without the loaded revision must be rejected');

  const patched = await requestJson(baseUrl, `/api/organizer/events/${testEvent.slug}`, {
    method: 'PATCH',
    cookie: organizerCookie,
    ip: accounts.organizer.ip,
    body: { ...patchPayload, expectedRevision: testEvent.revision },
  });
  assert.equal(patched.response.status, 200, `event PATCH failed: ${patched.text}`);
  assert.deepEqual(patched.json.event.settings, patchPayload.settings);
  assert.deepEqual(patched.json.event.theme, patchPayload.theme);
  assert.equal(patched.json.event.location, patchPayload.location);
  assert.equal(patched.json.event.contactEmail, patchPayload.contactEmail);
  assert.equal(patched.json.event.registrationOpenDate, patchPayload.registrationOpenDate);
  assert.equal(patched.json.event.registrationCloseDate, patchPayload.registrationCloseDate);
  assert.match(patched.json.event.revision, /^[a-f0-9]{64}$/);

  const repeatedSave = await requestJson(baseUrl, `/api/organizer/events/${testEvent.slug}`, {
    method: 'PATCH',
    cookie: organizerCookie,
    ip: accounts.organizer.ip,
    body: { ...patchPayload, expectedRevision: patched.json.event.revision },
  });
  assert.equal(repeatedSave.response.status, 200, `second event save with returned revision failed: ${repeatedSave.text}`);

  // Two-tab reproduction: B saves its location; stale A cannot put the previous value back.
  const twoTabBaseline = repeatedSave.json.event;
  const tabB = await requestJson(baseUrl, `/api/organizer/events/${testEvent.slug}`, {
    method: 'PATCH',
    cookie: organizerCookie,
    ip: accounts.organizer.ip,
    body: { ...patchPayload, location: 'B sekmesindeki salon', expectedRevision: twoTabBaseline.revision },
  });
  assert.equal(tabB.response.status, 200, `second tab save failed: ${tabB.text}`);
  const tabAStale = await requestJson(baseUrl, `/api/organizer/events/${testEvent.slug}`, {
    method: 'PATCH',
    cookie: organizerCookie,
    ip: accounts.organizer.ip,
    body: { ...patchPayload, name: 'A sekmesindeki eski taslak', expectedRevision: twoTabBaseline.revision },
  });
  assert.equal(tabAStale.response.status, 409);
  assert.match(tabAStale.json.error.message, /Yazdıkların korundu/);
  const afterTabConflict = await requestJson(baseUrl, `/api/organizer/events/${testEvent.slug}`, {
    cookie: organizerCookie,
    ip: accounts.organizer.ip,
  });
  assert.equal(afterTabConflict.json.event.location, 'B sekmesindeki salon');
  assert.equal(afterTabConflict.json.event.name, patchPayload.name);

  // Both tabs submit together with the same revision: exactly one write may commit.
  const simultaneousBaseline = afterTabConflict.json.event;
  const simultaneousResults = await Promise.all([
    requestJson(baseUrl, `/api/organizer/events/${testEvent.slug}`, {
      method: 'PATCH', cookie: organizerCookie, ip: accounts.organizer.ip,
      body: { ...patchPayload, description: 'Eşzamanlı A açıklaması', expectedRevision: simultaneousBaseline.revision },
    }),
    requestJson(baseUrl, `/api/organizer/events/${testEvent.slug}`, {
      method: 'PATCH', cookie: organizerCookie, ip: accounts.organizer.ip,
      body: { ...patchPayload, rules: 'Eşzamanlı B kuralları', expectedRevision: simultaneousBaseline.revision },
    }),
  ]);
  assert.deepEqual(simultaneousResults.map(({ response }) => response.status).sort(), [200, 409]);
  const simultaneousWinner = simultaneousResults.find(({ response }) => response.status === 200);
  const simultaneousCurrent = await requestJson(baseUrl, `/api/organizer/events/${testEvent.slug}`, {
    cookie: organizerCookie,
    ip: accounts.organizer.ip,
  });
  assert.equal(simultaneousCurrent.json.event.revision, simultaneousWinner.json.event.revision);
  assert.equal(
    simultaneousCurrent.json.event.description === 'Eşzamanlı A açıklaması' ||
      simultaneousCurrent.json.event.rules === 'Eşzamanlı B kuralları',
    true,
  );

  // Theme is part of the content revision, including when it is the only changed field.
  const themeBaseline = simultaneousCurrent.json.event;
  const themeOnly = await requestJson(baseUrl, `/api/organizer/events/${testEvent.slug}`, {
    method: 'PATCH',
    cookie: organizerCookie,
    ip: accounts.organizer.ip,
    body: {
      ...patchPayload,
      location: themeBaseline.location,
      name: themeBaseline.name,
      description: themeBaseline.description,
      rules: themeBaseline.rules,
      theme: { ...themeBaseline.theme, accentColor: '#1a6d52' },
      expectedRevision: themeBaseline.revision,
    },
  });
  assert.equal(themeOnly.response.status, 200, `theme-only save failed: ${themeOnly.text}`);
  assert.equal(themeOnly.json.event.theme.accentColor, '#1a6d52');
  assert.equal(themeOnly.json.event.themeVersion, themeBaseline.themeVersion + 1);
  const preThemeStale = await requestJson(baseUrl, `/api/organizer/events/${testEvent.slug}`, {
    method: 'PATCH',
    cookie: organizerCookie,
    ip: accounts.organizer.ip,
    body: { ...patchPayload, name: 'Tema öncesi sekme', expectedRevision: themeBaseline.revision },
  });
  assert.equal(preThemeStale.response.status, 409, 'theme-only update must invalidate a previously loaded form');

  // Confirm DB persistence matches structured form payload identically.
  const dbRow = (await pool.query(
    `SELECT settings FROM events WHERE id = $1`,
    [testEvent.id],
  )).rows[0];
  assert.deepEqual(dbRow.settings, patchPayload.settings);

  // Application config payload produced by OrganizerApplicationConfigEditor round-trips cleanly.
  const appConfigPayload = {
    facultiesDepartments: [
      { faculty: 'Sentetik Mühendislik', departments: ['Oyun Teknolojileri', 'Yazılım'] },
      { faculty: 'Sentetik Sanat', departments: ['Dijital Tasarım'] },
    ],
    fieldConfig: {
      githubUrl: { enabled: true, required: true },
      portfolioUrl: { enabled: true, required: false },
      experienceSummary: { enabled: false, required: false },
      toolsUsed: { enabled: true, required: false },
      motivation: { enabled: true, required: true },
      customFields: [
        { key: 'team_code', label: 'Takım kodu', required: true, maxLength: 60 },
      ],
    },
  };
  const updatedConfig = await requestJson(
    baseUrl,
    `/api/events/${publishedEvent.slug}/application-config`,
    {
      method: 'PATCH',
      cookie: organizerCookie,
      ip: accounts.organizer.ip,
      body: {
        ...appConfigPayload,
        expectedRevision: (await requestJson(
          baseUrl,
          `/api/organizer/events/${publishedEvent.slug}/application-config`,
          { cookie: organizerCookie, ip: accounts.organizer.ip },
        )).json.config.revision,
      },
    },
  );
  assert.equal(updatedConfig.response.status, 200, `app config PATCH failed: ${updatedConfig.text}`);
  assert.deepEqual(updatedConfig.json.config.facultiesDepartments, appConfigPayload.facultiesDepartments);
  assert.deepEqual(updatedConfig.json.config.fieldConfig, appConfigPayload.fieldConfig);

  // The forms preserve unsaved work on conflict and expose an explicit current-record action.
  const eventEditorSrc = await readFile(new URL('../src/app/components/organizer-event-editor.tsx', import.meta.url), 'utf8');
  const configEditorSrc = await readFile(new URL('../src/app/components/organizer-application-config-editor.tsx', import.meta.url), 'utf8');
  assert.match(eventEditorSrc, /hasConflict/);
  assert.match(eventEditorSrc, /Güncel kaydı yükle/);
  assert.match(configEditorSrc, /Güncel ayarları yükle/);
  assert.match(configEditorSrc, /response\.status === 409/);

  // Organizer HTML screens do NOT contain raw JSON textarea editors and DO contain structured sections.
  const editorPageRes = await fetch(`${baseUrl}/organizer/events/${testEvent.slug}`, {
    headers: { cookie: organizerCookie },
  });
  const editorHtml = await editorPageRes.text();
  assert.equal(editorPageRes.status, 200);
  assert.match(editorHtml, /Temel bilgiler/);
  assert.match(editorHtml, /Etkinlik aşamaları/);
  assert.match(editorHtml, /Kategoriler ve kontenjan/);
  assert.match(editorHtml, /Sponsorlar ve destekçiler/);
  assert.match(editorHtml, /Sık sorulan sorular/);
  assert.match(editorHtml, /Ayarları kaydet/);
  assert.doesNotMatch(editorHtml, /<textarea[^>]*name="(stages|categories|calendar|sponsors|instructors|organizers|faqs)"/i);
  assert.doesNotMatch(editorHtml, /PostgreSQL'e kaydedilir|public yolu|TEMA v/i);

  const appsPageRes = await fetch(`${baseUrl}/organizer/events/${publishedEvent.slug}/applications`, {
    headers: { cookie: organizerCookie },
  });
  const appsHtml = await appsPageRes.text();
  assert.equal(appsPageRes.status, 200);
  assert.match(appsHtml, /Bekleyen test e-postaları/);
  assert.match(appsHtml, /Fakülte ve bölüm listesi/);
  assert.match(appsHtml, /Hazır başvuru alanları/);
  assert.match(appsHtml, /Özel başvuru alanları/);
  assert.doesNotMatch(appsHtml, /<textarea[^>]*>\s*\{\s*&quot;facultiesDepartments&quot;/i);
  assert.doesNotMatch(appsHtml, /\bOutbox\b/i);

  // Unauthenticated request to organizer screens shows only sign-in without leaking event data.
  for (const path of [
    '/organizer/events',
    `/organizer/events/${testEvent.slug}`,
    `/organizer/events/${publishedEvent.slug}/applications`,
  ]) {
    const anonRes = await fetch(`${baseUrl}${path}`);
    const anonHtml = await anonRes.text();
    assert.equal(anonRes.status, 200);
    assert.match(anonHtml, /Organizatör olarak giriş yap/);
    assert.doesNotMatch(anonHtml, new RegExp(testEvent.name));
    assert.doesNotMatch(anonHtml, /Sentetik Mühendislik|team_code|Takım kodu/);
    assert.doesNotMatch(anonHtml, /Bekleyen test e-postaları|Ayarları kaydet/);
  }

  // Student account cannot see organizer management data on dashboard, editor, or applications pages.
  const studentDashboardRes = await fetch(`${baseUrl}/organizer/events`, {
    headers: { cookie: studentCookie },
  });
  const studentDashboardHtml = await studentDashboardRes.text();
  assert.equal(studentDashboardRes.status, 200);
  assert.doesNotMatch(studentDashboardHtml, new RegExp(testEvent.name));
  assert.doesNotMatch(studentDashboardHtml, /Yeni etkinlik oluştur|Taslak oluştur/);

  const studentEditorRes = await fetch(`${baseUrl}/organizer/events/${testEvent.slug}`, {
    headers: { cookie: studentCookie },
    redirect: 'manual',
  });
  assert.ok([302, 303, 307, 308].includes(studentEditorRes.status), `student must be redirected from editor, got ${studentEditorRes.status}`);
  const studentEditorBody = await studentEditorRes.text();
  assert.doesNotMatch(studentEditorBody, /Sentetik Eğitmen|Sentetik Destekçi|sentetik@ornek\.test|Ayarları kaydet/);

  const studentAppsRes = await fetch(`${baseUrl}/organizer/events/${publishedEvent.slug}/applications`, {
    headers: { cookie: studentCookie },
    redirect: 'manual',
  });
  assert.ok([302, 303, 307, 308].includes(studentAppsRes.status), `student must be redirected from applications, got ${studentAppsRes.status}`);
  const studentAppsBody = await studentAppsRes.text();
  assert.doesNotMatch(studentAppsBody, /Sentetik Mühendislik|Bekleyen test e-postaları|team_code/);

  // Shared OrganizerHeader on all 4 management pages (authenticated + unauthenticated).
  const orgPaths = [
    { path: `/organizer/events/${publishedEvent.slug}/applications`, label: 'Başvurular' },
    { path: `/organizer/events/${publishedEvent.slug}/selection`, label: 'Aday seçimi' },
    { path: `/organizer/events/${publishedEvent.slug}/training`, label: 'Eğitimler' },
    { path: `/organizer/events/${publishedEvent.slug}/payouts`, label: 'Hakedişler' },
  ];
  for (const item of orgPaths) {
    const anonRes = await fetch(`${baseUrl}${item.path}`);
    const anonHtml = await anonRes.text();
    assert.equal(anonRes.status, 200, `${item.path} unauth should be 200`);
    assert.match(anonHtml, /href="#icerik"/);
    assert.match(anonHtml, /id="icerik"/);
    assert.doesNotMatch(
      anonHtml,
      new RegExp(`/organizer/events/${publishedEvent.slug}/(?:applications|selection|training|payouts|preview)`),
      `${item.path} unauth header must not expose event links`,
    );
    assert.doesNotMatch(
      anonHtml,
      /aria-label="Etkinlik gezinme"/,
      `${item.path} unauth view must not render event nav bar`,
    );

    const authRes = await fetch(`${baseUrl}${item.path}`, { headers: { cookie: organizerCookie } });
    const authHtml = await authRes.text();
    assert.equal(authRes.status, 200, `${item.path} auth should be 200`);
    assert.match(authHtml, /href="#icerik"/);
    assert.match(authHtml, /id="icerik"/);
    assert.match(authHtml, /aria-label="Organizatör gezinme"/);
    assert.match(authHtml, /aria-label="Etkinlik gezinme"/);
    for (const navLabel of ['Etkinlik listesi', 'Ayarlar', 'Başvurular', 'Aday seçimi', 'Eğitimler', 'Hakedişler', 'Ön izleme']) {
      assert.ok(authHtml.includes(navLabel), `${item.path} header must include ${navLabel}`);
    }
    const escapedPath = item.path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    assert.match(
      authHtml,
      new RegExp(`<a[^>]+(?:aria-current="page"[^>]+href="${escapedPath}"|href="${escapedPath}"[^>]+aria-current="page")`),
      `${item.path} must mark current link with aria-current="page"`,
    );
  }
});
