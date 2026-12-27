import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Pool } from 'pg';

const rootDirectory = fileURLToPath(new URL('../', import.meta.url));
const nextExecutable = fileURLToPath(new URL('../node_modules/next/dist/bin/next', import.meta.url));

function relativeLuminance(hex) {
  const raw = hex.replace('#', '');
  const channels = [0, 2, 4].map((offset) => {
    const v = Number.parseInt(raw.slice(offset, offset + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function contrastRatio(fg, bg) {
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function readCssVar(html, varName) {
  const match = html.match(new RegExp(`${varName}:\\s*(#[0-9a-fA-F]{6})`));
  return match ? match[1] : null;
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

function visibleText(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function cookieFrom(response) {
  return (response.headers.getSetCookie?.() ?? [])
    .map((cookie) => cookie.split(';')[0])
    .join('; ');
}

async function req(baseUrl, path, { method = 'GET', cookie, body } = {}) {
  const headers = new Headers({ origin: baseUrl });
  if (cookie) headers.set('cookie', cookie);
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
  return { response, status: response.status, text, json, cookie: cookieFrom(response) };
}

function loadUiComponents() {
  const require = createRequire(import.meta.url);
  const Module = require('node:module');
  const swc = require('next/dist/build/swc');
  const resolve = Module._resolveFilename;
  const oldTs = Module._extensions['.ts'];
  const oldTsx = Module._extensions['.tsx'];
  const oldCss = Module._extensions['.css'];
  const root = fileURLToPath(new URL('../', import.meta.url));
  try {
    Module._resolveFilename = function (spec, ...args) {
      return resolve.call(this, spec.startsWith('@/') ? join(root, 'src', spec.slice(2)) : spec, ...args);
    };
    Module._extensions['.ts'] = (module, filename) => {
      const { code } = swc.transformSync(readFileSync(filename, 'utf8'), {
        jsc: { parser: { syntax: 'typescript' }, target: 'es2022' },
        module: { type: 'commonjs' },
      });
      module._compile(code, filename);
    };
    Module._extensions['.tsx'] = (module, filename) => {
      const { code } = swc.transformSync(readFileSync(filename, 'utf8'), {
        jsc: { parser: { syntax: 'typescript', tsx: true }, transform: { react: { runtime: 'automatic' } }, target: 'es2022' },
        module: { type: 'commonjs' },
      });
      module._compile(code, filename);
    };
    Module._extensions['.css'] = (module) => {
      module.exports = new Proxy({}, { get: (_, prop) => (typeof prop === 'string' ? prop : '') });
    };
    return {
      statusSummary: require(join(root, 'src/app/components/applicant-status-summary.tsx')),
      labels: require(join(root, 'src/app/components/applicant-labels.ts')),
      sectionNav: require(join(root, 'src/app/components/event-section-nav.tsx')),
    };
  } finally {
    Module._resolveFilename = resolve;
    if (oldTs) Module._extensions['.ts'] = oldTs; else delete Module._extensions['.ts'];
    if (oldTsx) Module._extensions['.tsx'] = oldTsx; else delete Module._extensions['.tsx'];
    if (oldCss) Module._extensions['.css'] = oldCss; else delete Module._extensions['.css'];
  }
}

test('invitation button, accepted next-step wording, and role-based section links obey rules', () => {
  const { statusSummary, labels, sectionNav } = loadUiComponents();
  const baseDetail = (applicationStatus) => ({
    application: {
      applicationStatus,
      emailVerificationStatus: 'verified',
      studentStatusVerification: 'verified',
      studentStatusReviewNote: '',
      resultSummary: '',
    },
    documents: [],
    outboxMessages: [],
    editable: false,
    mailboxInfo: {
      channel: 'event_notification',
      domain: '',
      label: 'Etkinlik bildirimi (yerel sentetik kutu)',
      portalUrl: null,
      note: 'Yalnız yerel sentetik teslim kullanılır; dış e-posta sağlayıcısına bağlanmaz.',
    },
  });

  for (const status of ['accepted', 'waitlisted']) {
    const html = renderToStaticMarkup(createElement(statusSummary.ApplicantStatusSummary, {
      eventSlug: 'sentetik-jam',
      detail: baseDetail(status),
      registrationOpen: true,
    }));
    assert.match(html, /Katılım davetim/, `${status} must show Katılım davetim`);
    assert.doesNotMatch(html, /yerel sentetik kutu|yerel sentetik teslim/i);
    assert.match(html, /dış e-posta gönderilmez/i);
  }
  for (const status of ['draft', 'submitted', 'under_review', 'rejected', 'withdrawn']) {
    const html = renderToStaticMarkup(createElement(statusSummary.ApplicantStatusSummary, {
      eventSlug: 'sentetik-jam',
      detail: baseDetail(status),
      registrationOpen: true,
    }));
    assert.doesNotMatch(html, /Katılım davetim/, `${status} must NOT show Katılım davetim`);
  }

  const acceptedNext = labels.getNextStepInfo(baseDetail('accepted'), 'sentetik-jam', true);
  assert.doesNotMatch(acceptedNext.title, /yanıtlayın/i);
  assert.doesNotMatch(acceptedNext.description, /yanıtlayın/i);
  assert.match(acceptedNext.description, /yanıtladıysanız/i);

  const makePrincipal = (memberships) => ({
    userId: 'u1',
    email: 'u1@synthetic.test',
    name: 'U1',
    displayName: 'U1',
    accountStatus: 'active',
    sessionId: 's1',
    globalRoles: [],
    eventMemberships: memberships,
  });
  const renderNav = (principal) => renderToStaticMarkup(createElement(sectionNav.EventSectionNav, {
    slug: 'sentetik-jam',
    eventId: '10',
    eventStatus: 'published',
    principal,
    current: 'apply',
    variant: 'menu',
  }));
  const visitorHtml = renderNav(null);
  assert.match(visitorHtml, /Başvuru/);
  assert.match(visitorHtml, /Sosyal alan/);
  assert.doesNotMatch(visitorHtml, /Eğitimler|Kişisel hakediş|Takımım/);
  const applicantHtml = renderNav(makePrincipal([{ id: '1', eventId: '10', eventSlug: 'sentetik-jam', eventName: 'E', roleCode: 'applicant', status: 'active' }]));
  assert.match(applicantHtml, /Başvuru/);
  assert.match(applicantHtml, /Katılım/);
  assert.doesNotMatch(applicantHtml, /Eğitimler|Kişisel hakediş/);

  const participantHtml = renderNav(makePrincipal([{ id: '2', eventId: '10', eventSlug: 'sentetik-jam', eventName: 'E', roleCode: 'participant', status: 'active' }]));
  assert.match(participantHtml, /Eğitimler/);
  assert.doesNotMatch(participantHtml, /Kişisel hakediş/);

  for (const staffRole of ['instructor', 'assistant']) {
    const staffHtml = renderNav(makePrincipal([{ id: '3', eventId: '10', eventSlug: 'sentetik-jam', eventName: 'E', roleCode: staffRole, status: 'active' }]));
    assert.match(staffHtml, /Eğitimler/);
    assert.match(staffHtml, /Kişisel hakediş/);
  }

  const organizerHtml = renderNav(makePrincipal([
    { id: '8', eventId: '10', eventSlug: 'sentetik-jam', eventName: 'E', roleCode: 'organizer', status: 'active' },
  ]));
  assert.match(organizerHtml, /Eğitimler|Kişisel hakediş/);
  assert.doesNotMatch(organizerHtml, /Takımım/);

  // Revoked and cross-event memberships do not expose role-specific links.
  const revokedHtml = renderNav(makePrincipal([
    { id: '4', eventId: '10', eventSlug: 'sentetik-jam', eventName: 'E', roleCode: 'instructor', status: 'revoked' },
    { id: '5', eventId: '99', eventSlug: 'other', eventName: 'O', roleCode: 'participant', status: 'active' },
    { id: '6', eventId: '10', eventSlug: 'sentetik-jam', eventName: 'E', roleCode: 'jury', status: 'active' },
    { id: '7', eventId: '10', eventSlug: 'sentetik-jam', eventName: 'E', roleCode: 'applicant', status: 'active' },
  ]));
  assert.doesNotMatch(revokedHtml, /Eğitimler|Kişisel hakediş|Takımım|Destek/);
});

test('applicant and participation component contracts avoid forbidden technical leaks', async () => {
  const participationPanel = await readFile(
    new URL('../src/app/components/participation-panel.tsx', import.meta.url),
    'utf8',
  );
  assert.match(participationPanel, /participation\.module\.css/);
  assert.doesNotMatch(participationPanel, /selection\.module\.css/);
  assert.doesNotMatch(participationPanel, /window\.confirm/);
  assert.doesNotMatch(participationPanel, /\{invitation\.code\}/);

  const applicantLabels = await readFile(
    new URL('../src/app/components/applicant-labels.ts', import.meta.url),
    'utf8',
  );
  assert.match(applicantLabels, /Durum güncelleniyor/);
  assert.match(applicantLabels, /Bildirim|bildirimi/);
  assert.doesNotMatch(applicantLabels, /outbox|PostgreSQL|quarantine|private_clean/i);

  const documentsComponent = await readFile(
    new URL('../src/app/components/applicant-documents.tsx', import.meta.url),
    'utf8',
  );
  assert.match(documentsComponent, /applicationStatus === 'draft'/);
  assert.match(documentsComponent, /applicationStatus === 'submitted'/);
  assert.match(documentsComponent, /registrationOpen && detail\.editable && statusAllowsChanges/);
  assert.doesNotMatch(documentsComponent, /storageZone|quarantine|private_clean/i);
});

test('applicant and participation screens render warm design, states, and keep secrets hidden', async (t) => {
  const connectionString = process.env.DATABASE_URL;
  assert.ok(connectionString, 'DATABASE_URL is required');
  const pool = new Pool({ connectionString, max: 3 });

  const suffix = randomBytes(4).toString('hex');
  const openSlug = `ogrenci-acik-${suffix}`;
  const closedSlug = `ogrenci-kapali-${suffix}`;
  const email = `ogrenci.${suffix}@ogr.balikesir.edu.tr`;
  const password = `Sentetik!${suffix}99`;
  const createdEventIds = [];
  let userId = null;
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
    if (createdEventIds.length > 0) {
      await pool.query(
        `UPDATE events
         SET status = 'draft',
             settings = jsonb_set(settings, '{visibility,public}', 'false'::jsonb)
         WHERE id = ANY($1::bigint[])`,
        [createdEventIds],
      );
    }
    await pool.end();
  });

  const openName = `Açık Sentetik Jam ${suffix}`;
  const closedName = `Kapalı Sentetik Jam ${suffix}`;
  const openRes = await pool.query(
    `INSERT INTO events (
       slug, name, event_year, description, event_date, status,
       location, registration_open_date, registration_close_date, settings
     )
     VALUES ($1, $2, 2026, $3, '2026-12-30', 'published', 'Merkez Kampüs', '2026-01-01', '2027-01-31', $4::jsonb)
     RETURNING id::text AS id`,
    [
      openSlug,
      openName,
      'Başvuru ekranı test etkinliği.',
      JSON.stringify({
        stages: [],
        categories: [{ name: 'Genel', capacity: 10 }],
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
      }),
    ],
  );
  createdEventIds.push(openRes.rows[0].id);

  const closedRes = await pool.query(
    `INSERT INTO events (
       slug, name, event_year, description, event_date, status,
       location, registration_open_date, registration_close_date, settings
     )
     VALUES ($1, $2, 2026, $3, '2026-12-30', 'published', 'Merkez Kampüs', '2025-01-01', '2025-01-31', $4::jsonb)
     RETURNING id::text AS id`,
    [
      closedSlug,
      closedName,
      'Kapalı dönem başvuru testi.',
      JSON.stringify({
        stages: [],
        categories: [{ name: 'Genel', capacity: 10 }],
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
      }),
    ],
  );
  createdEventIds.push(closedRes.rows[0].id);

  const port = await reservePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  child = spawn(process.execPath, [nextExecutable, 'start', '--hostname', '127.0.0.1', '--port', String(port)], {
    cwd: rootDirectory,
    env: {
      ...process.env,
      BETTER_AUTH_URL: baseUrl,
      NEXT_TELEMETRY_DISABLED: '1',
    },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => { logs = `${logs}${chunk}`.slice(-5000); });

  await waitForServer(child, baseUrl, () => logs);

  // 1. Unauthenticated /apply page
  const unauthApply = await req(baseUrl, `/events/${openSlug}/apply`);
  assert.equal(unauthApply.status, 200);
  assert.match(unauthApply.text, /<html lang="tr"/);
  assert.match(unauthApply.text, /href="#icerik"/);
  assert.match(unauthApply.text, new RegExp(openName));
  assert.match(unauthApply.text, /30 Aralık 2026/);
  assert.match(unauthApply.text, /31 Ocak 2027/);
  assert.match(unauthApply.text, /Türkiye saati/);
  assert.match(unauthApply.text, /Başvuru sahibi olarak giriş yap/);
  assert.doesNotMatch(visibleText(unauthApply.text), /Başvuru Formu/);
  assert.doesNotMatch(visibleText(unauthApply.text), /yerel sentetik başvuru|outbox|PostgreSQL|quarantine|private_clean/i);
  assert.doesNotMatch(unauthApply.text, /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com/i);

  for (const mode of ['light', 'dark']) {
    const bg = readCssVar(unauthApply.text, `--ev-${mode}-bg`);
    const surface = readCssVar(unauthApply.text, `--ev-${mode}-surface`);
    const text = readCssVar(unauthApply.text, `--ev-${mode}-text`);
    const accent = readCssVar(unauthApply.text, `--ev-${mode}-accent`);
    const accentInk = readCssVar(unauthApply.text, `--ev-${mode}-accent-ink`);
    assert.ok(bg && surface && text && accent && accentInk, `missing ${mode} theme vars on apply page`);
    assert.ok(contrastRatio(text, surface) >= 4.5, `${mode} text/surface contrast < 4.5`);
    assert.ok(contrastRatio(accent, surface) >= 4.5, `${mode} accent/surface contrast < 4.5`);
    assert.ok(contrastRatio(accentInk, accent) >= 4.5, `${mode} accentInk/accent contrast < 4.5`);
  }

  // 2. Unauthenticated /participation page & 404 check
  const unauthParticipation = await req(baseUrl, `/events/${openSlug}/participation`);
  assert.equal(unauthParticipation.status, 200);
  assert.match(unauthParticipation.text, new RegExp(openName));
  assert.match(unauthParticipation.text, /Başvuru sahibi olarak giriş yap/);
  assert.doesNotMatch(unauthParticipation.text, /fonts\.googleapis\.com|fonts\.gstatic\.com/i);

  const missingParticipation = await req(baseUrl, '/events/bulunmayan-katilim/participation');
  assert.equal(missingParticipation.status, 404);

  // 3. Create synthetic user and sign in
  const signUp = await req(baseUrl, '/api/auth/sign-up/email', {
    method: 'POST',
    body: { email, password, name: 'Sentetik Başvuran' },
  });
  assert.equal(signUp.status, 200, `sign-up failed: ${signUp.text}`);
  userId = signUp.json?.user?.id ?? null;
  assert.ok(userId);
  await pool.query("UPDATE user_profiles SET account_status = 'active' WHERE user_id = $1", [userId]);

  const signIn = await req(baseUrl, '/api/auth/sign-in/email', {
    method: 'POST',
    body: { email, password },
  });
  assert.equal(signIn.status, 200, `sign-in failed: ${signIn.text}`);
  const cookie = signIn.cookie;
  assert.ok(cookie);

  // 4. Authenticated /apply before submitting
  const authApplyEmpty = await req(baseUrl, `/events/${openSlug}/apply`, { cookie });
  assert.equal(authApplyEmpty.status, 200);
  assert.match(authApplyEmpty.text, /Başvuru Formu/);
  assert.match(authApplyEmpty.text, /Kişisel ve İletişim Bilgileri/);
  assert.match(authApplyEmpty.text, /Akademik Bilgiler/);
  assert.match(authApplyEmpty.text, /Katılım Kategorisi/);
  assert.match(authApplyEmpty.text, /Sıradaki adım/);
  assert.doesNotMatch(visibleText(authApplyEmpty.text), /yerel sentetik başvuru|outbox|PostgreSQL|quarantine|private_clean/i);

  // 5. Submit synthetic application via API, verify hydrated UI shows Turkish summary + notifications without jargon
  const submit = await req(baseUrl, `/api/events/${openSlug}/applications/me`, {
    method: 'POST',
    cookie,
    body: {
      fullName: 'Sentetik Başvuran',
      studentNumber: `2026${suffix.toUpperCase()}`,
      phone: '05551112233',
      universityEmail: email,
      faculty: 'Mühendislik Fakültesi',
      department: 'Bilgisayar Mühendisliği',
      classYear: 2,
      gpa: 3.4,
      category: 'Genel',
      githubUrl: '',
      portfolioUrl: '',
      experienceSummary: '',
      toolsUsed: '',
      motivation: '',
      customAnswers: {},
    },
  });
  assert.equal(submit.status, 201, `submit failed: ${submit.text}`);

  const authApplySubmitted = await req(baseUrl, `/events/${openSlug}/apply`, { cookie });
  assert.equal(authApplySubmitted.status, 200);
  assert.match(authApplySubmitted.text, /Başvuru Durumu/);
  assert.match(authApplySubmitted.text, /E-posta doğrulaması/);
  assert.match(authApplySubmitted.text, /Öğrenci belgesi/);
  assert.match(authApplySubmitted.text, /Sonuç/);
  assert.match(authApplySubmitted.text, /Bildirim Geçmişi/);
  assert.match(authApplySubmitted.text, /Başvuru Belgeleri/);
  assert.doesNotMatch(authApplySubmitted.text, /Katılım davetim/, 'submitted application without invitation must not show Katılım davetim');
  assert.match(authApplySubmitted.text, /aria-label="Etkinlik bölümleri"/);
  assert.doesNotMatch(visibleText(authApplySubmitted.text), /yerel sentetik başvuru|yerel sentetik kutu|E-posta Outbox|\boutbox\b|quarantine|private_clean|PostgreSQL/i);

  // 6. Closed registration window state
  const closedApply = await req(baseUrl, `/events/${closedSlug}/apply`, { cookie });
  assert.equal(closedApply.status, 200);
  assert.match(closedApply.text, /Başvuru süresi doldu/);
  assert.match(closedApply.text, /Başvuru dönemi şu anda kapalı/);

  // 7. Authenticated /participation page must never render invitation code
  const authParticipation = await req(baseUrl, `/events/${openSlug}/participation`, { cookie });
  assert.equal(authParticipation.status, 200);
  assert.match(authParticipation.text, new RegExp(openName));
  assert.doesNotMatch(authParticipation.text, /[a-f0-9]{64}/);
});
