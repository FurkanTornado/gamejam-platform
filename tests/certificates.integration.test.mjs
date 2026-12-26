import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Pool } from 'pg';

const root = fileURLToPath(new URL('../', import.meta.url));
const connectionString = process.env.DATABASE_URL;
assert.ok(connectionString, 'DATABASE_URL must be set');
process.env.NODE_ENV = 'test';
process.env.BETTER_AUTH_SECRET = process.env.BETTER_AUTH_SECRET || 'synthetic-test-secret-key-0123456789abcdef0123456789';

function loadModules() {
  const require = createRequire(import.meta.url);
  const Module = require('node:module');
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
      certSvc: require(join(root, 'src/lib/certificates/certificate-service.ts')),
      certPdf: require(join(root, 'src/lib/certificates/certificate-pdf.ts')),
      jurySvc: require(join(root, 'src/lib/jury/jury-service.ts')),
      closePool: () => require(join(root, 'src/lib/db/pool.ts')).getDatabasePool().end(),
    };
  } finally {
    // Keep .ts hook active for lazy dynamic imports (certificate-pdf) during tests
  }
}

const mods = loadModules();
const pool = new Pool({ connectionString });

async function makeUser(prefix, displayName) {
  const id = `${prefix}-${randomUUID().slice(0, 8)}`;
  const email = `${id}@example.test`;
  await pool.query(`INSERT INTO "user"(id, name, email, "emailVerified") VALUES ($1, $2, $3, true)`, [id, displayName, email]);
  await pool.query(`INSERT INTO user_profiles(user_id, display_name, account_status) VALUES ($1, $2, 'active')`, [id, displayName]);
  return { id, email, name: displayName };
}

function principalFor(user) {
  return {
    userId: user.id,
    email: user.email,
    name: user.name,
    displayName: user.name,
    accountStatus: 'active',
    sessionId: `s-${user.id}`,
    globalRoles: [],
    eventMemberships: [],
  };
}

async function setupCertScenario() {
  const slug = `cert-test-${randomUUID().slice(0, 8)}`;
  const ev = await pool.query(
    `INSERT INTO events(slug, name, event_year, event_date, location, description, status)
     VALUES ($1, $2, 2026, CURRENT_DATE, 'Balıkesir', 'Sentetik', 'published')
     RETURNING id::text AS id`,
    [slug, `Sertifika Şöleni ${slug}`],
  );
  const eventId = ev.rows[0].id;
  const org = await makeUser('corg', 'Organizatör Özlem');
  const pOk = await makeUser('cpok', 'Çağrı Şenğıl Öğütücüoğlu İpekçioğlu');
  const pFail = await makeUser('cpfail', 'Devamsız Katılımcı');
  const instOk = await makeUser('cinst1', 'Eğitmen Güneş');
  const instFuture = await makeUser('cinst2', 'Gelecek Eğitmen');

  for (const [u, r] of [[org, 'organizer'], [pOk, 'participant'], [pFail, 'participant'], [instOk, 'instructor'], [instFuture, 'instructor']]) {
    await pool.query(`INSERT INTO event_memberships(event_id, user_id, role_code, status) VALUES ($1::bigint, $2, $3, 'active')`, [eventId, u.id, r]);
  }
  const mOk = (await pool.query(`SELECT id::text AS id FROM event_memberships WHERE event_id=$1::bigint AND user_id=$2 AND role_code='participant'`, [eventId, pOk.id])).rows[0].id;
  const mFail = (await pool.query(`SELECT id::text AS id FROM event_memberships WHERE event_id=$1::bigint AND user_id=$2 AND role_code='participant'`, [eventId, pFail.id])).rows[0].id;

  await pool.query(`INSERT INTO event_training_settings(event_id, attendance_threshold) VALUES ($1::bigint, 75)`, [eventId]);
  const past1 = (await pool.query(`INSERT INTO training_sessions(event_id, title, starts_at, location, planned_minutes, status, created_by) VALUES ($1::bigint, 'Eğitim 1', clock_timestamp()-interval '2 days', 'Salon A', 60, 'scheduled', $2) RETURNING id::text AS id`, [eventId, org.id])).rows[0].id;
  const past2 = (await pool.query(`INSERT INTO training_sessions(event_id, title, starts_at, location, planned_minutes, status, created_by) VALUES ($1::bigint, 'Eğitim 2', clock_timestamp()-interval '1 day', 'Salon A', 60, 'scheduled', $2) RETURNING id::text AS id`, [eventId, org.id])).rows[0].id;
  const future1 = (await pool.query(`INSERT INTO training_sessions(event_id, title, starts_at, location, planned_minutes, status, created_by) VALUES ($1::bigint, 'Gelecek Eğitim', clock_timestamp()+interval '2 days', 'Salon B', 60, 'scheduled', $2) RETURNING id::text AS id`, [eventId, org.id])).rows[0].id;

  await pool.query(`INSERT INTO training_staff(event_id, training_id, user_id, role_code) VALUES ($1::bigint, $2::bigint, $3, 'instructor')`, [eventId, past1, instOk.id]);
  await pool.query(`INSERT INTO training_staff(event_id, training_id, user_id, role_code) VALUES ($1::bigint, $2::bigint, $3, 'instructor')`, [eventId, future1, instFuture.id]);

  // pOk: 1 present + 1 excused -> 1/1 = 100% (eligible!)
  await pool.query(`INSERT INTO training_attendance(event_id, training_id, user_id, membership_id, status, reason, recorded_by) VALUES ($1::bigint, $2::bigint, $3, $4::bigint, 'present', '', $5)`, [eventId, past1, pOk.id, mOk, org.id]);
  await pool.query(`INSERT INTO training_attendance(event_id, training_id, user_id, membership_id, status, reason, recorded_by) VALUES ($1::bigint, $2::bigint, $3, $4::bigint, 'excused', 'Raporlu', $5)`, [eventId, past2, pOk.id, mOk, org.id]);
  // pFail: 1 present + 1 absent -> 1/2 = 50% < 75% (ineligible!)
  await pool.query(`INSERT INTO training_attendance(event_id, training_id, user_id, membership_id, status, reason, recorded_by) VALUES ($1::bigint, $2::bigint, $3, $4::bigint, 'present', '', $5)`, [eventId, past1, pFail.id, mFail, org.id]);
  await pool.query(`INSERT INTO training_attendance(event_id, training_id, user_id, membership_id, status, reason, recorded_by) VALUES ($1::bigint, $2::bigint, $3, $4::bigint, 'absent', '', $5)`, [eventId, past2, pFail.id, mFail, org.id]);

  return { eventId, slug, org, pOk, pFail, instOk, instFuture };
}

test('AC-22 eligibility, template validation, concurrent issuance, PDF/QR, verification, revocation, and reissue', async () => {
  const { certSvc } = mods;
  const s = await setupCertScenario();
  const orgP = principalFor(s.org);
  const pOkP = principalFor(s.pOk);
  const pFailP = principalFor(s.pFail);

  // Reject disallowed template placeholder
  await assert.rejects(
    () => certSvc.saveCertificateTemplate(orgP, s.slug, {
      title: 'Belge',
      bodyTemplate: 'Merhaba {{gizli_alan}}',
      signerName: 'İmza',
      signerTitle: 'Koordinatör',
      accentColor: '#b83817',
    }),
    (err) => err.code === 'VALIDATION_ERROR',
  );

  // Save valid template with Turkish characters
  await certSvc.saveCertificateTemplate(orgP, s.slug, {
    title: 'Katılım ve Başarı Belgesi',
    bodyTemplate: 'Sayın {{ad}}, {{etkinlik}} etkinliğindeki {{tur}} katkınız için teşekkür ederiz.',
    signerName: 'Doç. Dr. Şükran Öğretmen',
    signerTitle: 'Etkinlik Koordinatörü',
    accentColor: '#b83817',
  });

  // Check eligibility list
  const overview = await certSvc.getOrganizerCertificatesOverview(orgP, s.slug);
  const cOk = overview.candidates.find((c) => c.userId === s.pOk.id);
  const cFail = overview.candidates.find((c) => c.userId === s.pFail.id);
  const cInstOk = overview.candidates.find((c) => c.userId === s.instOk.id);
  const cInstFut = overview.candidates.find((c) => c.userId === s.instFuture.id);
  assert.equal(cOk.eligible, true);
  assert.equal(cFail.eligible, false);
  assert.equal(cInstOk.eligible, true);
  assert.equal(cInstFut.eligible, false);

  // Ineligible participant rejected
  await assert.rejects(
    () => certSvc.issueCertificates(orgP, s.slug, { mode: 'single', userId: s.pFail.id, certificateType: 'participant' }),
    (err) => err.code === 'CONFLICT',
  );

  // Concurrent issuance -> EXACTLY 1 valid certificate!
  const attempts = await Promise.allSettled(
    Array.from({ length: 10 }, () =>
      certSvc.issueCertificates(orgP, s.slug, { mode: 'single', userId: s.pOk.id, certificateType: 'participant' }),
    ),
  );
  const successes = attempts.filter((r) => r.status === 'fulfilled');
  assert.equal(successes.length, 1);
  const certNumber = successes[0].value.certificates[0].certificateNumber;
  const certId = successes[0].value.certificates[0].id;
  assert.match(certNumber, /^GJ-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);

  // Public verification returns valid & leaks NO email/internal ID!
  const verifyValid = await certSvc.verifyCertificatePublic(certNumber);
  assert.equal(verifyValid.status, 'valid');
  assert.equal(verifyValid.recipientName, s.pOk.name);
  const serializedVerify = JSON.stringify(verifyValid);
  assert.ok(!serializedVerify.includes(s.pOk.email));
  assert.ok(!serializedVerify.includes(s.pOk.id));

  // PDF generation & download authorization
  const pdfOwner = await certSvc.renderAuthorizedCertificatePdf(pOkP, certNumber, 'http://127.0.0.1:3099');
  assert.equal(pdfOwner.buffer.subarray(0, 5).toString('utf8'), '%PDF-');
  assert.ok(pdfOwner.buffer.length > 5000);
  const pdfOrg = await certSvc.renderAuthorizedCertificatePdf(orgP, certNumber, 'http://127.0.0.1:3099');
  assert.equal(pdfOrg.buffer.subarray(0, 5).toString('utf8'), '%PDF-');
  await assert.rejects(
    () => certSvc.renderAuthorizedCertificatePdf(pFailP, certNumber, 'http://127.0.0.1:3099'),
    (err) => err.code === 'FORBIDDEN',
  );

  // AC-22: Revoke with reason -> verification immediately says revoked, NO reason leaked on public page!
  await certSvc.revokeCertificate(orgP, s.slug, { certificateId: certId, reason: 'Ad yazım hatası nedeniyle yenilenecek' });
  const verifyRevoked = await certSvc.verifyCertificatePublic(certNumber);
  assert.equal(verifyRevoked.status, 'revoked');
  assert.ok(!JSON.stringify(verifyRevoked).includes('Ad yazım hatası'));

  // History preserves actor, time, reason; SQL DELETE blocked!
  await assert.rejects(() => pool.query(`DELETE FROM event_certificates WHERE id = $1::bigint`, [certId]));
  const hist = await pool.query(`SELECT action, reason FROM event_certificate_history WHERE certificate_id = $1::bigint ORDER BY id`, [certId]);
  assert.deepEqual(hist.rows.map((r) => r.action), ['issued', 'revoked']);
  assert.equal(hist.rows[1].reason, 'Ad yazım hatası nedeniyle yenilenecek');

  // After revocation, a NEW certificate with a DIFFERENT number can be issued!
  const reissue = await certSvc.issueCertificates(orgP, s.slug, { mode: 'single', userId: s.pOk.id, certificateType: 'participant' });
  const newNumber = reissue.certificates[0].certificateNumber;
  assert.notEqual(newNumber, certNumber);
  assert.equal((await certSvc.verifyCertificatePublic(newNumber)).status, 'valid');
  assert.equal((await certSvc.verifyCertificatePublic(certNumber)).status, 'revoked');

  // Item 10: Lone surrogate rejected in certificate template and revoke reason
  await assert.rejects(
    () => certSvc.saveCertificateTemplate(orgP, s.slug, {
      title: 'Belge\ud800',
      bodyTemplate: 'Merhaba {{ad}}',
      signerName: 'İmza',
      signerTitle: 'Koordinatör',
      accentColor: '#b83817',
    }),
    (err) => err.code === 'VALIDATION_ERROR',
  );
  await assert.rejects(
    () => certSvc.revokeCertificate(orgP, s.slug, { certificateId: reissue.certificates[0].id, reason: 'Bad\ud800' }),
    (err) => err.code === 'VALIDATION_ERROR',
  );
});

test('attendance no-record separation, no-training eligibility, and mismatched award certificates after correction', async () => {
  const { certSvc, jurySvc } = mods;

  // Part A: Event with realized training & participant with NO attendance rows
  const s = await setupCertScenario();
  const orgP = principalFor(s.org);
  const pNoRecord = await makeUser('cpnorec', 'Yoklamasız Katılımcı');
  await pool.query(
    `INSERT INTO event_memberships(event_id, user_id, role_code, status) VALUES ($1::bigint, $2, 'participant', 'active')`,
    [s.eventId, pNoRecord.id],
  );
  const ovA = await certSvc.getOrganizerCertificatesOverview(orgP, s.slug);
  const cNoRec = ovA.candidates.find((c) => c.userId === pNoRecord.id);
  assert.equal(cNoRec.eligibilityStatus, 'no_attendance');
  assert.equal(cNoRec.eligible, false);
  assert.equal(cNoRec.requiresIndividualApproval, true);
  assert.match(cNoRec.reason, /yoklama kaydı yok/i);

  // Batch issuance MUST exclude pNoRecord
  await certSvc.issueCertificates(orgP, s.slug, { mode: 'batch', certificateType: 'participant' });
  const issuedAfterBatch = await pool.query(
    `SELECT user_id FROM event_certificates WHERE event_id = $1::bigint AND certificate_type = 'participant'`,
    [s.eventId],
  );
  assert.ok(!issuedAfterBatch.rows.some((r) => r.user_id === pNoRecord.id));
  assert.ok(issuedAfterBatch.rows.some((r) => r.user_id === s.pOk.id));

  // Single without confirmation rejected; single WITH confirmNoAttendance succeeds!
  await assert.rejects(
    () => certSvc.issueCertificates(orgP, s.slug, { mode: 'single', userId: pNoRecord.id, certificateType: 'participant' }),
    (err) => err.code === 'CONFLICT',
  );
  const manual = await certSvc.issueCertificates(orgP, s.slug, {
    mode: 'single',
    userId: pNoRecord.id,
    certificateType: 'participant',
    confirmNoAttendance: true,
  });
  assert.equal(manual.issuedCount, 1);

  // Part B: Event with ZERO trainings -> participant IS eligible again!
  const noTrainSlug = `notrain-${randomUUID().slice(0, 8)}`;
  const ntEv = await pool.query(
    `INSERT INTO events(slug, name, event_year, event_date, location, description, status)
     VALUES ($1, $2, 2026, CURRENT_DATE, 'Test', 'Sentetik', 'published') RETURNING id::text AS id`,
    [noTrainSlug, `Eğitimsiz ${noTrainSlug}`],
  );
  const ntEventId = ntEv.rows[0].id;
  const ntOrg = await makeUser('ntorg', 'Eğitimsiz Org');
  const ntPart = await makeUser('ntpart', 'Eğitimsiz Katılımcı');
  await pool.query(`INSERT INTO event_memberships(event_id, user_id, role_code, status) VALUES ($1::bigint, $2, 'organizer', 'active')`, [ntEventId, ntOrg.id]);
  await pool.query(`INSERT INTO event_memberships(event_id, user_id, role_code, status) VALUES ($1::bigint, $2, 'participant', 'active')`, [ntEventId, ntPart.id]);
  const ntOv = await certSvc.getOrganizerCertificatesOverview(principalFor(ntOrg), noTrainSlug);
  const ntCand = ntOv.candidates.find((c) => c.userId === ntPart.id);
  assert.equal(ntCand.eligible, true);
  assert.equal(ntCand.eligibilityStatus, 'eligible');

  // Part C: Item 6 - Mismatched award certificate after result correction
  const jury = await makeUser('cjury', 'Ödül Jürisi');
  const m1 = await makeUser('cm1', 'Birinci Üye');
  const m2 = await makeUser('cm2', 'İkinci Üye');
  for (const [u, r] of [[jury, 'jury'], [m1, 'participant'], [m2, 'participant']]) {
    await pool.query(`INSERT INTO event_memberships(event_id, user_id, role_code, status) VALUES ($1::bigint, $2, $3, 'active')`, [ntEventId, u.id, r]);
  }
  const makeGame = async (name, owner) => {
    const t = await pool.query(`INSERT INTO event_teams(event_id, generation, name, created_by) VALUES ($1::bigint, 1, $2, $3) RETURNING id::text AS id`, [ntEventId, `T-${name}`, ntOrg.id]);
    await pool.query(`INSERT INTO event_team_memberships(event_id, team_id, user_id, role_type) VALUES ($1::bigint, $2::bigint, $3, 'programmer')`, [ntEventId, t.rows[0].id, owner.id]);
    const g = await pool.query(`INSERT INTO event_games(event_id, team_id, slug, is_demo) VALUES ($1::bigint, $2::bigint, $3, false) RETURNING id::text AS id`, [ntEventId, t.rows[0].id, `cg-${randomUUID().slice(0, 8)}`]);
    const v = await pool.query(`INSERT INTO event_game_versions(event_id, game_id, version_number, submitted_by, submission_key, snapshot) VALUES ($1::bigint, $2::bigint, 1, $3, $4, $5::jsonb) RETURNING id::text AS id`, [ntEventId, g.rows[0].id, owner.id, `ckey-${randomUUID().slice(0, 8)}`, JSON.stringify({ title: name })]);
    await pool.query(`UPDATE event_games SET pinned_version_id = $2::bigint, published_version_id = $2::bigint, published_at = clock_timestamp() WHERE id = $1::bigint`, [g.rows[0].id, v.rows[0].id]);
    return g.rows[0].id;
  };
  const g1 = await makeGame('Oyun Bir', m1);
  const g2 = await makeGame('Oyun İki', m2);
  const ntOrgP = principalFor(ntOrg);
  const juryP = principalFor(jury);
  await jurySvc.saveOrganizerRubric(ntOrgP, noTrainSlug, {
    criteria: [{ key: 'genel', name: 'Genel', description: '', minScore: 0, maxScore: 10, weight: 100 }],
  });
  await jurySvc.assignJuryMember(ntOrgP, noTrainSlug, { juryUserId: jury.id, scope: 'all' });
  const ev1 = await jurySvc.saveJuryEvaluation(juryP, noTrainSlug, g1, { scores: { genel: 9 }, submit: true, expectedRevision: 0 });
  const ev2 = await jurySvc.saveJuryEvaluation(juryP, noTrainSlug, g2, { scores: { genel: 5 }, submit: true, expectedRevision: 0 });
  const snap1 = await jurySvc.finalizeEventResults(ntOrgP, noTrainSlug);
  await jurySvc.publishEventResults(ntOrgP, noTrainSlug, snap1.id, {});

  // Issue 1st place award certificate to m1
  const awardIssue = await certSvc.issueCertificates(ntOrgP, noTrainSlug, {
    mode: 'single',
    userId: m1.id,
    certificateType: 'award',
    awardKey: 'rank:1',
  });
  const oldAwardNum = awardIssue.certificates[0].certificateNumber;

  // Flip winner: reopen & lower g1, raise g2, publish correction!
  await jurySvc.reopenJuryEvaluation(ntOrgP, noTrainSlug, ev1.id, { reason: 'Hata düzeltme' });
  await jurySvc.reopenJuryEvaluation(ntOrgP, noTrainSlug, ev2.id, { reason: 'Hata düzeltme' });
  await jurySvc.saveJuryEvaluation(juryP, noTrainSlug, g1, { scores: { genel: 4 }, submit: true, expectedRevision: 2 });
  await jurySvc.saveJuryEvaluation(juryP, noTrainSlug, g2, { scores: { genel: 10 }, submit: true, expectedRevision: 2 });
  await jurySvc.correctEventResults(ntOrgP, noTrainSlug, snap1.id, { reason: 'Puan düzeltmesi', publishImmediately: true });

  // Old cert is NOT auto-revoked!
  assert.equal((await certSvc.verifyCertificatePublic(oldAwardNum)).status, 'valid');

  // Organizer overview flags it in mismatchedAwardCertificates!
  const afterCorrOv = await certSvc.getOrganizerCertificatesOverview(ntOrgP, noTrainSlug);
  assert.equal(afterCorrOv.mismatchedAwardCertificates.length, 1);
  assert.equal(afterCorrOv.mismatchedAwardCertificates[0].certificateNumber, oldAwardNum);

  // Bulk revoke mismatched award certificates with reason
  const bulk = await certSvc.bulkRevokeMismatchedAwardCertificates(ntOrgP, noTrainSlug, {
    reason: 'Sonuç düzeltmesi sonrası geçersiz kaldı',
  });
  assert.equal(bulk.revokedCount, 1);
  assert.equal((await certSvc.verifyCertificatePublic(oldAwardNum)).status, 'revoked');
  const afterBulkOv = await certSvc.getOrganizerCertificatesOverview(ntOrgP, noTrainSlug);
  assert.equal(afterBulkOv.mismatchedAwardCertificates.length, 0);
});

test.after(async () => {
  await pool.end().catch(() => undefined);
  await mods.closePool().catch(() => undefined);
});
