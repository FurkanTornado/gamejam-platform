import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { readdir, unlink } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Pool } from 'pg';

const root = fileURLToPath(new URL('../', import.meta.url));
const next = fileURLToPath(new URL('../node_modules/next/dist/bin/next', import.meta.url));

async function freePort() {
  const server = createServer();
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  return port;
}

// Load the service with the installed Next.js TypeScript compiler so the
// existing scanner override can be controlled without a network test endpoint.
function loadDocumentService() {
  const require = createRequire(import.meta.url);
  const Module = require('node:module');
  const { readFileSync } = require('node:fs');
  const swc = require('next/dist/build/swc');
  const resolve = Module._resolveFilename;
  const previous = Module._extensions['.ts'];
  try {
    Module._resolveFilename = function (specifier, ...args) {
      return resolve.call(this, specifier.startsWith('@/') ? join(root, 'src', specifier.slice(2)) : specifier, ...args);
    };
    Module._extensions['.ts'] = (module, filename) => {
      const { code } = swc.transformSync(readFileSync(filename, 'utf8'), {
        jsc: { parser: { syntax: 'typescript' }, target: 'es2022' },
        module: { type: 'commonjs' },
      });
      module._compile(code, filename);
    };
    return {
      ...require(join(root, 'src/lib/applications/document-service.ts')),
      pool: require(join(root, 'src/lib/db/pool.ts')).getDatabasePool(),
    };
  } finally {
    Module._resolveFilename = resolve;
    if (previous) Module._extensions['.ts'] = previous;
    else delete Module._extensions['.ts'];
  }
}

function pdf(marker = '', size) {
  const header = Buffer.from('%PDF-1.7\n' + marker + '\n');
  const tail = Buffer.from('\n%%EOF\n');
  const result = Buffer.alloc(size ?? header.length + tail.length, 0x20);
  header.copy(result);
  tail.copy(result, result.length - tail.length);
  return result;
}

test('G03: HTTP and PostgreSQL enforce application, private document, verification and organizer boundaries', async t => {
  const connectionString = process.env.DATABASE_URL;
  assert.ok(connectionString, 'isolated synthetic DATABASE_URL required');
  const url = new URL(connectionString);
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname));
  assert.equal(url.hostname, '127.0.0.1');
  assert.equal(url.pathname, '/gamejam_g03_integration');
  assert.ok(process.env.PRIVATE_DOCUMENT_STORAGE_DIR, 'external temporary document directory required');
  const pool = new Pool({ connectionString, max: 5 });
  let child;
  let base;
  let logs = '';

  async function stop() {
    if (!child || child.exitCode !== null) return;
    const running = child;
    child = undefined;
    await new Promise(resolve => {
      const timer = setTimeout(() => running.kill('SIGKILL'), 5000);
      running.once('exit', () => { clearTimeout(timer); resolve(); });
      running.kill('SIGTERM');
    });
  }
  t.after(async () => { await stop(); await pool.end(); });

  async function start(mode, scanner) {
    const port = await freePort();
    base = 'http://127.0.0.1:' + port;
    logs = '';
    child = spawn(process.execPath, [next, mode, '--hostname', '127.0.0.1', '--port', String(port)], {
      cwd: root,
      env: { ...process.env, NODE_ENV: mode === 'dev' ? 'development' : 'production',
        APP_ENV: mode === 'dev' ? 'development' : 'production',
        DOCUMENT_SCANNER_ADAPTER: scanner, BETTER_AUTH_URL: base, NEXT_TELEMETRY_DISABLED: '1',
        BETTER_AUTH_SECRET: 'synthetic-g03-private-test-secret-32chars' },
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', chunk => { logs = (logs + chunk).slice(-5000); });
    for (let i = 0; i < 120; i++) {
      if (child.exitCode !== null) throw new Error('Next exited: ' + logs);
      try {
        const response = await fetch(base + '/api/me', { signal: AbortSignal.timeout(3000) });
        if (response.status === 401) return;
      } catch {}
      await delay(250);
    }
    throw new Error('Next failed to start: ' + logs);
  }

  async function request(path, { method = 'GET', cookie, body, ip } = {}) {
    const headers = new Headers({ origin: base });
    if (cookie) headers.set('cookie', cookie);
    if (ip) headers.set('x-forwarded-for', ip);
    if (body !== undefined && !(body instanceof FormData)) headers.set('content-type', 'application/json');
    const response = await fetch(base + path, { method, headers,
      body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body) });
    const bytes = Buffer.from(await response.arrayBuffer());
    let json;
    try { json = JSON.parse(bytes.toString()); } catch {}
    return { status: response.status, bytes, json,
      cookie: (response.headers.getSetCookie?.() ?? []).map(c => c.split(';')[0]).join('; ') };
  }

  function expect(result, status) {
    assert.equal(result.status, status, result.json?.error?.message ?? 'unexpected HTTP status');
    return result.json;
  }

  const run = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const slugs = ['g03-main-' + run, 'g03-other-' + run];
  const seed = (await pool.query("SELECT settings FROM events WHERE slug = 'yerel-game-jam-yayinlandi'")).rows[0];
  assert.ok(seed);
  const eventIds = [];
  for (const slug of slugs) {
    const row = (await pool.query(
      'INSERT INTO events (slug, name, event_year, description, event_date, status, settings) ' +
      "VALUES ($1, $1, 2026, 'Synthetic fixture', '2026-10-17', 'published', $2) RETURNING id::text",
      [slug, seed.settings],
    )).rows[0];
    eventIds.push(row.id);
  }
  await start('dev', 'synthetic_dev');

  const accounts = {};
  for (const [index, label] of ['a', 'b', 'quota', 'organizer', 'other', 'race'].entries()) {
    const email = label + '.' + run + '@synthetic.test';
    const password = 'SyntheticPass!123456Aa';
    const ip = '198.51.100.' + (101 + index);
    const signup = await request('/api/auth/sign-up/email', {
      method: 'POST', ip, body: { name: 'Synthetic ' + label, email, password },
    });
    const user = expect(signup, 200).user;
    await pool.query("UPDATE user_profiles SET account_status = 'active' WHERE user_id = $1", [user.id]);
    const login = await request('/api/auth/sign-in/email', { method: 'POST', ip, body: { email, password } });
    expect(login, 200);
    assert.match(login.cookie, /better-auth\.session_token=/);
    accounts[label] = { id: user.id, cookie: login.cookie };
  }
  const { a, b, quota, organizer, other } = accounts;
  await pool.query(
    "INSERT INTO event_memberships (event_id, user_id, role_code, assigned_by) VALUES " +
    "($1, $2, 'organizer', $2), ($3, $4, 'organizer', $4)",
    [eventIds[0], organizer.id, eventIds[1], other.id],
  );

  const appPath = '/api/events/' + slugs[0] + '/applications/me';
  const input = label => ({
    fullName: 'Synthetic ' + label, studentNumber: 'SYN_' + label + run,
    phone: '+905551112233', universityEmail: label + '.' + run + '@baun.edu.tr',
    faculty: 'Mühendislik Fakültesi', department: 'Bilgisayar Mühendisliği',
    classYear: 3, gpa: 3.25, category: seed.settings.categories?.[0]?.name ?? 'Synthetic Category',
  });
  const submit = (account, label) => request(appPath, { method: 'POST', cookie: account.cookie, body: input(label) });
  const appA = expect(await submit(a, 'a'), 201).detail.application;
  expect(await submit(a, 'a'), 409);
  const concurrent = await Promise.all([submit(b, 'b'), submit(b, 'b')]);
  assert.deepEqual(concurrent.map(r => r.status).sort(), [201, 409]);
  const appB = concurrent.find(r => r.status === 201).json.detail.application;
  expect(await submit(quota, 'quota'), 201);
  const edited = expect(await request(appPath, {
    method: 'PATCH', cookie: a.cookie, body: { ...input('a'), fullName: 'Synthetic Edited' },
  }), 200).detail.application;
  assert.equal(edited.id, appA.id);
  assert.equal(edited.fullName, 'Synthetic Edited');
  const counts = await pool.query(
    'SELECT applicant_user_id, count(*)::int AS n FROM event_applications WHERE event_id = $1 GROUP BY applicant_user_id',
    [eventIds[0]],
  );
  assert.equal(counts.rows.length, 3);
  assert.ok(counts.rows.every(row => row.n === 1));

  async function upload(account, kind, bytes, type = 'application/pdf', name = 'synthetic.pdf') {
    const form = new FormData();
    form.set('documentKind', kind);
    form.set('file', new Blob([bytes], { type }), name);
    return request(appPath + '/documents', { method: 'POST', cookie: account.cookie, body: form });
  }
  const transcript = expect(await upload(b, 'transcript', pdf()), 201).document;
  const certificate = expect(await upload(b, 'student_certificate', pdf()), 201).document;
  assert.equal(transcript.scanStatus, 'clean');
  assert.equal(certificate.scanStatus, 'clean');
  assert.match(transcript.safeStorageName, /^[a-f0-9]{32}\.pdf$/);
  const docPath = (slug, id) => '/api/events/' + slug + '/documents/' + id;
  for (const doc of [transcript, certificate]) {
    const path = docPath(slugs[0], doc.id);
    for (const [account, expected, slug] of [
      [a, 403, slugs[0]], [null, 401, slugs[0]], [other, 403, slugs[0]], [b, 404, slugs[1]],
    ]) {
      for (const method of ['GET', 'DELETE']) {
        const result = await request(docPath(slug, doc.id), { method, cookie: account?.cookie });
        expect(result, expected);
        assert.deepEqual(Object.keys(result.json), ['error']);
        assert.deepEqual(Object.keys(result.json.error).sort(), ['code', 'message']);
        for (const value of [doc.safeStorageName, doc.sha256, doc.originalFilename])
          assert.ok(!result.bytes.toString().includes(value));
      }
    }
    for (const account of [b, organizer]) {
      const result = await request(path, { cookie: account.cookie });
      assert.equal(result.status, 200);
      assert.deepEqual(result.bytes, pdf());
    }
  }
  const unchanged = await pool.query('SELECT count(*)::int AS n FROM application_documents WHERE id = ANY($1::bigint[]) AND deleted_at IS NULL',
    [[transcript.id, certificate.id]]);
  assert.equal(unchanged.rows[0].n, 2);

  const listPath = '/api/organizer/events/' + slugs[0] + '/applications';
  const reviewPath = listPath + '/' + appB.id + '/student-status';
  const dispatchPath = '/api/organizer/events/' + slugs[0] + '/outbox/dispatch';
  for (const account of [a, other, null]) {
    const status = account ? 403 : 401;
    expect(await request(listPath, { cookie: account?.cookie }), status);
    expect(await request(reviewPath, { method: 'PATCH', cookie: account?.cookie, body: { decision: 'verified' } }), status);
    expect(await request(dispatchPath, { method: 'POST', cookie: account?.cookie }), status);
  }
  assert.equal(expect(await request(listPath, { cookie: organizer.cookie }), 200).applications.length, 3);
  assert.deepEqual(expect(await request('/api/organizer/events/' + slugs[1] + '/applications', {
    cookie: other.cookie,
  }), 200).applications, []);
  expect(await request('/api/organizer/events/' + slugs[1] + '/applications/' + appB.id + '/student-status', {
    method: 'PATCH', cookie: other.cookie, body: { decision: 'verified', documentId: certificate.id, identity: identityOf(appB) },
  }), 404);
  assert.equal(expect(await request(reviewPath, {
    method: 'PATCH', cookie: organizer.cookie, body: { decision: 'verified', documentId: certificate.id, identity: identityOf(appB) },
  }), 200).application.studentStatusVerification, 'verified');

  for (const [account, method, doc] of [[b, 'DELETE', transcript], [organizer, 'DELETE', certificate]]) {
    expect(await request(docPath(slugs[0], doc.id), { method, cookie: account.cookie }), 200);
  }

  const verify = (account, token) => request(appPath + '/verify-email', {
    method: 'POST', cookie: account.cookie, body: { token },
  });
  const review = async (documentId, decision = 'verified') => reviewSeen(documentId, await listedB(), decision);
  const editB = body => request(appPath, { method: 'PATCH', cookie: b.cookie, body });
  const statusB = async () => (await pool.query(
    'SELECT student_status_verification AS status FROM event_applications WHERE id = $1', [appB.id],
  )).rows[0].status;

  function identityOf({ fullName, studentNumber, faculty, department, classYear }) {
    return { fullName, studentNumber, faculty, department, classYear };
  }
  const listedB = async () => {
    const list = expect(await request(listPath, { cookie: organizer.cookie }), 200).applications;
    return identityOf(list.find(item => item.application.id === appB.id).application);
  };
  const reviewSeen = (documentId, identity, decision = 'verified') => request(reviewPath, {
    method: 'PATCH', cookie: organizer.cookie,
    body: { decision, documentId, identity, note: decision === 'rejected' ? 'Synthetic reason' : '' },
  });

  await t.test('decisions require the identity shown in the list, including each individual field', async () => {
    await pool.query('INSERT INTO event_application_configs (event_id) VALUES ($1) ON CONFLICT DO NOTHING', [eventIds[0]]);
    const config = (await pool.query(
      'SELECT faculties_departments FROM event_application_configs WHERE event_id=$1', [eventIds[0]],
    )).rows[0].faculties_departments;
    const shared = structuredClone(config);
    shared.find(entry => entry.faculty === 'Güzel Sanatlar Fakültesi').departments.push('Bilgisayar Mühendisliği');
    await pool.query('UPDATE event_application_configs SET faculties_departments=$2 WHERE event_id=$1', [eventIds[0], JSON.stringify(shared)]);
    try {
      const doc = expect(await upload(b, 'student_certificate', pdf()), 201).document;
      for (const change of [
        { fullName: 'Synthetic Changed' }, { studentNumber: 'SYN_CHANGED' + run },
        { faculty: 'Güzel Sanatlar Fakültesi' }, { department: 'Makine Mühendisliği' }, { classYear: 2 },
      ]) {
        expect(await editB(input('b')), 200);
        const seen = await listedB();
        expect(await editB({ ...input('b'), ...change }), 200);
        for (const decision of ['verified', 'rejected']) {
          expect(await reviewSeen(doc.id, seen, decision), 409);
          assert.equal(await statusB(), 'pending_review');
        }
        expect(await reviewSeen(doc.id, await listedB()), 200);
        assert.equal(await statusB(), 'verified');
      }
      await pool.query('UPDATE event_application_configs SET faculties_departments=$2 WHERE event_id=$1', [eventIds[0], JSON.stringify(config)]);
      expect(await editB(input('b')), 200);
      const seen = await listedB();
      expect(await editB({ ...input('b'), phone: '+905551112234' }), 200);
      expect(await reviewSeen(doc.id, seen), 200);
    } finally {
      await pool.query('UPDATE event_application_configs SET faculties_departments=$2 WHERE event_id=$1', [eventIds[0], JSON.stringify(config)]);
    }
  });

  await t.test('invalid review identities return 400 for both decisions', async () => {
    const doc = expect(await upload(b, 'student_certificate', pdf()), 201).document;
    const seen = await listedB();
    for (const decision of ['verified', 'rejected']) {
      for (const identity of [undefined, null, [], 'bad']) expect(await reviewSeen(doc.id, identity, decision), 400);
      for (const field of Object.keys(seen)) {
        const missing = { ...seen };
        delete missing[field];
        expect(await reviewSeen(doc.id, missing, decision), 400);
        for (const value of [null, {}, '', field === 'classYear' ? '3' : 3]) {
          expect(await reviewSeen(doc.id, { ...seen, [field]: value }, decision), 400);
        }
      }
    }
    assert.equal(await statusB(), 'pending_review');
  });

  await t.test('no clean active certificate prevents both decisions', async () => {
    const doc = expect(await upload(b, 'student_certificate', pdf('SYNTHETIC-SCAN-REJECT')), 201).document;
    const seen = await listedB();
    for (const decision of ['verified', 'rejected']) {
      expect(await reviewSeen(doc.id, seen, decision), 409);
      assert.equal(await statusB(), 'unverified');
    }
  });

  await t.test('concurrent identity edits and reviews never verify an unseen identity', async () => {
    const doc = expect(await upload(b, 'student_certificate', pdf()), 201).document;
    for (let i = 0; i < 20; i++) {
      expect(await editB(input('b')), 200);
      const seen = await listedB();
      const changedName = 'Synthetic Race ' + i;
      const [decision, edit] = await Promise.all([
        reviewSeen(doc.id, seen), editB({ ...input('b'), fullName: changedName }),
      ]);
      assert.ok([200, 409].includes(decision.status));
      expect(edit, 200);
      assert.equal((await listedB()).fullName, changedName);
      assert.equal(await statusB(), 'pending_review');
    }
  });

  await t.test('student decisions expire on identity and certificate changes only', async () => {
    expect(await editB(input('b')), 200);
    let doc = expect(await upload(b, 'student_certificate', pdf()), 201).document;
    expect(await review(doc.id), 200);
    expect(await editB({ ...input('b'), phone: '+905551112234', motivation: 'Synthetic motivation' }), 200);
    assert.equal(await statusB(), 'verified');
    expect(await upload(b, 'transcript', pdf()), 201);
    assert.equal(await statusB(), 'verified');
    for (const change of [
      { fullName: 'Synthetic Changed' }, { studentNumber: 'SYN_CHANGED' + run },
      { faculty: 'Güzel Sanatlar Fakültesi', department: 'Resim' }, { classYear: 2 },
    ]) {
      expect(await editB({ ...input('b'), ...change }), 200);
      assert.equal(await statusB(), 'pending_review');
      expect(await review(doc.id, 'rejected'), 200);
    }
    doc = expect(await upload(b, 'student_certificate', pdf('SYNTHETIC-SCAN-REJECT')), 201).document;
    assert.equal(doc.scanStatus, 'rejected');
    assert.equal(await statusB(), 'unverified');
    doc = expect(await upload(b, 'student_certificate', pdf()), 201).document;
    assert.equal(await statusB(), 'pending_review');
    expect(await review(doc.id), 200);
    expect(await request(docPath(slugs[0], doc.id), { method: 'DELETE', cookie: b.cookie }), 200);
    assert.equal(await statusB(), 'unverified');
  });

  await t.test('a review of a replaced certificate cannot survive the replacement', async () => {
    const doc = expect(await upload(b, 'student_certificate', pdf()), 201).document;
    const results = await Promise.all([review(doc.id), upload(b, 'student_certificate', pdf())]);
    assert.ok([200, 409].includes(results[0].status));
    expect(results[1], 201);
    assert.equal(await statusB(), 'pending_review');
    expect(await review(doc.id), 409);
  });

  await t.test('inbox is scoped to the own application even when email is shared across events', async () => {
    const otherAppPath = '/api/events/' + slugs[1] + '/applications/me';
    expect(await request(otherAppPath, { method: 'POST', cookie: b.cookie,
      body: { ...input('b'), universityEmail: input('a').universityEmail } }), 201);
    expect(await request(dispatchPath, { method: 'POST', cookie: organizer.cookie }), 200);
    const own = expect(await request('/api/events/' + slugs[1] + '/synthetic-inbox', { cookie: b.cookie }), 200);
    assert.deepEqual(own.messages, []);
    const first = expect(await request('/api/events/' + slugs[0] + '/synthetic-inbox', { cookie: a.cookie }), 200);
    assert.ok(first.messages.length > 0);
  });

  await t.test('real delivery failure retries independently and stops at the attempt limit', async () => {
    for (let i = 0; i < 10; i++) {
      const { result } = expect(await request(dispatchPath, { method: 'POST', cookie: organizer.cookie }), 200);
      if (result.processed === 0) break;
      assert.ok(i < 9, 'synthetic outbox did not drain');
    }
    const rows = (await pool.query(
      `INSERT INTO email_outbox (deduplication_key, event_id, application_id, recipient_email, mailbox_channel, message_type, subject, body_text, max_attempts)
       VALUES ($1,$3,$4,'synthetic@baun.edu.tr','baun_student_mail','application_updated','Synthetic','Synthetic',2),
              ($2,$3,$4,'synthetic@baun.edu.tr','baun_student_mail','application_updated','Synthetic','Synthetic',2)
       RETURNING id::text`, ['synthetic-bad-' + run, 'synthetic-good-' + run, eventIds[0], appB.id],
    )).rows;
    const bad = rows[0].id, good = rows[1].id;
    await pool.query(`CREATE FUNCTION synthetic_reject_delivery() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW.outbox_id = TG_ARGV[0]::bigint THEN RAISE EXCEPTION 'synthetic internal detail'; END IF; RETURN NEW; END $$`);
    try {
      await pool.query(`CREATE TRIGGER synthetic_reject_delivery BEFORE INSERT ON synthetic_local_mailbox_messages
        FOR EACH ROW EXECUTE FUNCTION synthetic_reject_delivery('${bad}')`);
      const dispatch = () => request(dispatchPath, { method: 'POST', cookie: organizer.cookie });
      const state = async id => (await pool.query(
        'SELECT status, attempt_count, last_error, next_attempt_at > now() AS waiting FROM email_outbox WHERE id=$1', [id],
      )).rows[0];
      expect(await dispatch(), 200);
      let failed = await state(bad);
      assert.equal(failed.status, 'retry_scheduled');
      assert.equal(failed.attempt_count, 1);
      assert.equal(failed.waiting, true);
      assert.ok(!failed.last_error.includes('synthetic internal detail'));
      assert.equal((await state(good)).status, 'sent');
      await pool.query('UPDATE email_outbox SET next_attempt_at=now() WHERE id=$1', [bad]);
      expect(await dispatch(), 200);
      assert.equal((await state(bad)).status, 'failed');
      assert.equal((await state(bad)).attempt_count, 2);
      await pool.query('DROP TRIGGER synthetic_reject_delivery ON synthetic_local_mailbox_messages');
      await pool.query("UPDATE email_outbox SET status='retry_scheduled', next_attempt_at=now(), max_attempts=3 WHERE id=$1", [bad]);
      expect(await dispatch(), 200);
      expect(await dispatch(), 200);
      assert.equal((await state(bad)).status, 'sent');
      assert.equal((await pool.query('SELECT count(*)::int AS n FROM synthetic_local_mailbox_messages WHERE outbox_id=$1', [bad])).rows[0].n, 1);
    } finally {
      await pool.query('DROP TRIGGER IF EXISTS synthetic_reject_delivery ON synthetic_local_mailbox_messages');
      await pool.query('DROP FUNCTION synthetic_reject_delivery()');
    }
  });

  await t.test('numeric fields reject null, blanks and non numeric types, while zero is valid', async () => {
    for (const field of ['gpa', 'classYear']) {
      for (const value of [null, '', '  ', false, [], {}, 'abc', '0x3', '1e0', 'Infinity']) {
        expect(await editB({ ...input('b'), [field]: value }), 400);
      }
      expect(await editB({ ...input('b'), [field]: 0 }), 200);
      expect(await editB({ ...input('b'), [field]: '0' }), 200);
    }
    for (const value of ['3,25', '3.25']) {
      assert.equal(expect(await editB({ ...input('b'), gpa: value }), 200).detail.application.gpa, 3.25);
    }
  });

  await t.test('concurrent resend and consumption keep at most one valid token', async () => {
    const resend = () => request(appPath + '/verify-email/resend', { method: 'POST', cookie: b.cookie });
    const results = await Promise.all([resend(), resend(), resend()]);
    assert.ok(results.every(r => r.status === 200));
    const active = async () => (await pool.query(
      'SELECT count(*)::int AS n FROM application_email_verifications WHERE application_id=$1 AND consumed_at IS NULL AND invalidated_at IS NULL AND expires_at > now()', [appB.id],
    )).rows[0].n;
    assert.equal(await active(), 1);
    const token = (await pool.query(
      "SELECT o.body_text FROM email_outbox o WHERE o.application_id=$1 AND o.message_type='email_verification' ORDER BY o.id DESC LIMIT 1", [appB.id],
    )).rows[0].body_text.match(/Doğrulama kodu: ([a-f0-9]{48})/)[1];
    const concurrent = await Promise.all([verify(b, token), verify(b, token)]);
    assert.deepEqual(concurrent.map(r => r.status).sort(), [200, 400]);
    assert.equal(await active(), 0);
  });

  await t.test('applicants cannot upload or delete after close or during review; organizer can delete', async () => {
    const doc = expect(await upload(b, 'transcript', pdf()), 201).document;
    await pool.query("UPDATE events SET registration_close_date=(CURRENT_TIMESTAMP AT TIME ZONE 'Europe/Istanbul')::date - 1 WHERE id=$1", [eventIds[0]]);
    try {
      expect(await upload(b, 'transcript', pdf()), 400);
      assert.ok([400, 403].includes((await request(docPath(slugs[0], doc.id), { method: 'DELETE', cookie: b.cookie })).status));
    } finally {
      await pool.query('UPDATE events SET registration_close_date=NULL WHERE id=$1', [eventIds[0]]);
    }
    await pool.query("UPDATE event_applications SET application_status='under_review' WHERE id=$1", [appB.id]);
    try {
      expect(await upload(b, 'transcript', pdf()), 403);
      expect(await request(docPath(slugs[0], doc.id), { method: 'DELETE', cookie: b.cookie }), 403);
      expect(await request(docPath(slugs[0], doc.id), { method: 'DELETE', cookie: organizer.cookie }), 200);
    } finally {
      await pool.query("UPDATE event_applications SET application_status='submitted' WHERE id=$1", [appB.id]);
    }
  });

  await t.test('out of range document and application ids return client errors', async () => {
    const huge = '9'.repeat(30);
    for (const method of ['GET', 'DELETE']) {
      assert.ok([400, 404].includes((await request(docPath(slugs[0], huge), { method, cookie: b.cookie })).status));
    }
    assert.ok([400, 404].includes((await request(listPath + '/' + huge + '/student-status', {
      method: 'PATCH', cookie: organizer.cookie, body: { decision: 'verified', documentId: huge },
    })).status));
  });

  for (const [marker, verdict] of [['SYNTHETIC-SCAN-REJECT', 'rejected'], ['SYNTHETIC-SCAN-ERROR', 'error']]) {
    const doc = expect(await upload(a, 'transcript', pdf(marker)), 201).document;
    assert.equal(doc.scanStatus, verdict);
    assert.equal(doc.storageZone, 'quarantine');
    expect(await request(docPath(slugs[0], doc.id), { cookie: a.cookie }), 403);
    expect(await request(docPath(slugs[0], doc.id), { cookie: organizer.cookie }), 403);
    if (verdict === 'error') {
      await pool.query("UPDATE application_documents SET scan_status = 'pending' WHERE id = $1", [doc.id]);
      expect(await request(docPath(slugs[0], doc.id), { cookie: a.cookie }), 403);
      expect(await request(docPath(slugs[0], doc.id), { cookie: organizer.cookie }), 403);
    }
  }
  expect(await upload(quota, 'invalid', pdf()), 400);
  expect(await upload(quota, 'transcript', pdf(), 'text/plain'), 400);
  expect(await upload(quota, 'transcript', Buffer.from('not a PDF')), 400);
  expect(await upload(quota, 'transcript', Buffer.from('%PDF-1.7\nmissing trailer')), 400);
  const mb = 1024 * 1024;
  expect(await upload(quota, 'transcript', pdf('', 10 * mb + 1)), 400);
  assert.equal(expect(await upload(quota, 'transcript', pdf('', 10 * mb)), 201).document.byteSize, 10 * mb);
  expect(await upload(quota, 'student_certificate', pdf('', 10 * mb)), 201);
  expect(await upload(quota, 'transcript', pdf('', 5 * mb)), 201);
  const quotaError = expect(await upload(quota, 'transcript', pdf()), 400);
  assert.match(quotaError.error.message, /kota/);

  const race = accounts.race;
  const raceApp = expect(await submit(race, 'race'), 201).detail.application;
  async function discardRaceDocuments(ids) {
    if (!ids.length) return;
    const rows = (await pool.query(
      'DELETE FROM application_documents WHERE id = ANY($1::bigint[]) RETURNING safe_storage_name',
      [ids],
    )).rows;
    for (const row of rows) {
      for (const zone of ['quarantine', 'clean']) {
        await unlink(join(process.env.PRIVATE_DOCUMENT_STORAGE_DIR, zone, row.safe_storage_name))
          .catch(error => { if (error.code !== 'ENOENT') throw error; });
      }
    }
  }

  await t.test('25 repeated concurrent uploads respect the 25 MB cumulative quota', async () => {
    const failures = [];
    for (let round = 0; round < 25; round++) {
      const seedDoc = expect(await upload(race, 'transcript', pdf('', 10 * mb)), 201).document;
      const secondSeed = expect(await upload(race, 'student_certificate', pdf('', 10 * mb)), 201).document;
      const results = await Promise.all([
        upload(race, 'transcript', pdf('', 3 * mb)),
        upload(race, 'student_certificate', pdf('', 3 * mb)),
      ]);
      const totals = (await pool.query(
        `SELECT COALESCE(sum(byte_size), 0) AS total,
          COALESCE(sum(byte_size) FILTER (WHERE is_active AND deleted_at IS NULL), 0) AS active
          FROM application_documents WHERE application_id = $1`,
        [raceApp.id],
      )).rows[0];
      const total = Number(totals.total);
      const active = Number(totals.active);
      if (results.map(r => r.status).sort().join(',') !== '201,400' || total > 25 * mb || active > 20 * mb) {
        failures.push({ round, statuses: results.map(r => r.status), total, active });
      }
      const ids = (await pool.query('SELECT id::text FROM application_documents WHERE application_id = $1',
        [raceApp.id])).rows.map(row => row.id);
      await discardRaceDocuments(ids);
      assert.ok(seedDoc.id && secondSeed.id);
    }
    assert.deepEqual(failures, []);
  });

  await t.test('four simultaneous same-kind uploads never return 500 and leave one active document', async () => {
    const results = await Promise.all(Array.from({ length: 4 }, () => upload(race, 'transcript', pdf())));
    const active = (await pool.query(
      'SELECT count(*)::int AS n FROM application_documents WHERE application_id = $1 AND is_active AND deleted_at IS NULL',
      [raceApp.id],
    )).rows[0].n;
    assert.deepEqual(results.map(r => r.status), [201, 201, 201, 201]);
    assert.equal(active, 1);
  });

  async function diskFiles() {
    const files = [];
    for (const zone of ['quarantine', 'clean']) {
      const names = await readdir(join(process.env.PRIVATE_DOCUMENT_STORAGE_DIR, zone)).catch(error => {
        if (error.code === 'ENOENT') return [];
        throw error;
      });
      files.push(...names.map(name => zone + '/' + name));
    }
    return files.sort();
  }

  await t.test('replacement and deletion during a scan cannot publish the old document', async () => {
    const service = loadDocumentService();
    try {
      const previous = expect(await upload(b, 'student_certificate', pdf()), 201).document;
      expect(await review(previous.id), 200);
      let scanStarted, scanFinished;
      const started = new Promise(resolve => { scanStarted = resolve; });
      const gate = new Promise(resolve => { scanFinished = resolve; });
      const scanning = service.uploadOwnApplicationDocument({ userId: b.id }, slugs[0], {
        documentKind: 'student_certificate', originalFilename: 'synthetic.pdf',
        declaredMimeType: 'application/pdf', buffer: pdf(),
      }, {
        name: 'controlled_synthetic', isProductionCapable: false,
        async scan() {
          scanStarted();
          await gate;
          return { verdict: 'clean', adapterName: this.name, detail: 'Synthetic clean', scannedAt: new Date().toISOString() };
        },
      });
      await Promise.race([started, scanning.then(() => { throw new Error('scan did not start'); })]);
      try {
        assert.equal(await statusB(), 'unverified');
        expect(await review(previous.id), 409);
      } finally {
        scanFinished();
      }
      await scanning;
      assert.equal(await statusB(), 'pending_review');
      for (const action of ['replace', 'delete']) {
        let started;
        let finish;
        const scanning = new Promise(resolve => { started = resolve; });
        const gate = new Promise(resolve => { finish = resolve; });
        const scanner = {
          name: 'controlled_synthetic', isProductionCapable: false,
          async scan(request) {
            started(request.documentId);
            await gate;
            return { verdict: 'clean', adapterName: this.name, detail: 'Synthetic clean', scannedAt: new Date().toISOString() };
          },
        };
        const uploading = service.uploadOwnApplicationDocument({ userId: race.id }, slugs[0], {
          documentKind: 'transcript', originalFilename: 'synthetic.pdf', declaredMimeType: 'application/pdf', buffer: pdf(),
        }, scanner);
        const id = await Promise.race([scanning, uploading.then(() => { throw new Error('scan did not start'); })]);
        try {
          if (action === 'replace') expect(await upload(race, 'transcript', pdf('replacement')), 201);
          else expect(await request(docPath(slugs[0], id), { method: 'DELETE', cookie: organizer.cookie }), 200);
        } finally {
          finish();
        }
        const result = await uploading;
        assert.equal(result.isActive, false);
        assert.equal(result.accessible, false);
        expect(await request(docPath(slugs[0], id), { cookie: race.cookie }), 404);
        const row = (await pool.query('SELECT safe_storage_name, storage_zone, deleted_at FROM application_documents WHERE id = $1', [id])).rows[0];
        assert.equal(row.storage_zone, 'deleted');
        assert.ok(row.deleted_at);
        assert.ok(!(await diskFiles()).some(path => path.endsWith('/' + row.safe_storage_name)));
      }
    } finally {
      await service.pool.end();
    }
  });

  await t.test('rejected requests and failed database writes leave no orphan files', async () => {
    const before = await diskFiles();
    expect(await upload(quota, 'transcript', pdf()), 400);
    assert.deepEqual(await diskFiles(), before);
    await pool.query(`CREATE FUNCTION synthetic_reject_document() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.original_filename = 'synthetic-failure.pdf' THEN RAISE EXCEPTION 'synthetic test failure'; END IF;
        RETURN NEW;
      END $$`);
    try {
      await pool.query('CREATE TRIGGER synthetic_reject_document BEFORE INSERT ON application_documents FOR EACH ROW EXECUTE FUNCTION synthetic_reject_document()');
      expect(await upload(race, 'transcript', pdf(), 'application/pdf', 'synthetic-failure.pdf'), 500);
      assert.deepEqual(await diskFiles(), before);
    } finally {
      await pool.query('DROP TRIGGER IF EXISTS synthetic_reject_document ON application_documents');
      await pool.query('DROP FUNCTION synthetic_reject_document()');
    }
    const known = new Set((await pool.query(
      "SELECT storage_relative_path FROM application_documents WHERE storage_zone IN ('quarantine', 'private_clean')",
    )).rows.map(row => row.storage_relative_path));
    assert.deepEqual((await diskFiles()).filter(path => !known.has(path)), []);
  });

  const tokenRows = await pool.query(
    "SELECT application_id::text, body_text FROM email_outbox WHERE event_id = $1 AND message_type = 'email_verification' ORDER BY id",
    [eventIds[0]],
  );
  const tokenFor = id => tokenRows.rows.find(r => r.application_id === id).body_text.match(/Doğrulama kodu: ([a-f0-9]{48})/)[1];
  expect(await verify(a, tokenFor(appB.id)), 403);
  expect(await verify(a, tokenFor(appA.id)), 200);
  expect(await verify(a, tokenFor(appA.id)), 400);
  await pool.query(
    "UPDATE application_email_verifications SET created_at = now() - interval '2 hours', expires_at = now() - interval '1 hour' WHERE application_id = $1",
    [appB.id],
  );
  expect(await verify(b, tokenFor(appB.id)), 400);

  const outbox = (await pool.query('SELECT id::text FROM email_outbox WHERE event_id = $1 ORDER BY id LIMIT 1', [eventIds[0]])).rows[0].id;
  await pool.query("UPDATE email_outbox SET status = 'retry_scheduled', sent_at = NULL, attempt_count = 1, next_attempt_at = now() WHERE id = $1", [outbox]);
  expect(await request(dispatchPath, { method: 'POST', cookie: organizer.cookie }), 200);
  await pool.query("UPDATE email_outbox SET status = 'retry_scheduled', sent_at = NULL, next_attempt_at = now() WHERE id = $1", [outbox]);
  expect(await request(dispatchPath, { method: 'POST', cookie: organizer.cookie }), 200);
  expect(await request(dispatchPath, { method: 'POST', cookie: organizer.cookie }), 200);
  const delivery = (await pool.query(
    "SELECT o.status, count(m.id)::int AS deliveries FROM email_outbox o LEFT JOIN synthetic_local_mailbox_messages m ON m.outbox_id = o.id WHERE o.id = $1 GROUP BY o.id",
    [outbox],
  )).rows[0];
  assert.deepEqual(delivery, { status: 'sent', deliveries: 1 });

  await pool.query("UPDATE events SET registration_close_date = (CURRENT_TIMESTAMP AT TIME ZONE 'Europe/Istanbul')::date - 1 WHERE id = $1", [eventIds[0]]);
  expect(await submit(a, 'a'), 400);
  expect(await request(appPath, { method: 'PATCH', cookie: a.cookie, body: input('a') }), 400);
  await pool.query("UPDATE events SET registration_close_date = NULL WHERE id = $1", [eventIds[0]]);

  await stop();
  await start('dev', '');
  const unconfigured = expect(await upload(a, 'transcript', pdf()), 201).document;
  assert.equal(unconfigured.scanStatus, 'error');
  assert.equal(unconfigured.scanAdapter, 'unconfigured_fail_closed');
  expect(await request(docPath(slugs[0], unconfigured.id), { cookie: a.cookie }), 403);

  await stop();
  await start('start', 'synthetic_dev');
  const production = expect(await upload(a, 'transcript', pdf()), 201).document;
  assert.equal(production.scanStatus, 'error');
  assert.equal(production.scanAdapter, 'unconfigured_fail_closed');
  expect(await request(docPath(slugs[0], production.id), { cookie: a.cookie }), 403);
  expect(await request(dispatchPath, { method: 'POST', cookie: organizer.cookie }), 403);
});
