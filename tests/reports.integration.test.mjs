import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Pool } from 'pg';

const root = fileURLToPath(new URL('../', import.meta.url));
const connectionString = process.env.DATABASE_URL;
assert.ok(connectionString, 'DATABASE_URL must point at the temporary integration database');
assert.ok(process.env.BETTER_AUTH_SECRET && process.env.BETTER_AUTH_SECRET.length >= 32);
process.env.NODE_ENV = 'test';

function loadServices() {
  const require = createRequire(import.meta.url);
  const Module = require('node:module');
  const swc = require('next/dist/build/swc');
  const resolve = Module._resolveFilename;
  const previous = Module._extensions['.ts'];
  try {
    Module._resolveFilename = function (specifier, ...args) {
      return resolve.call(
        this,
        specifier.startsWith('@/') ? join(root, 'src', specifier.slice(2)) : specifier,
        ...args,
      );
    };
    Module._extensions['.ts'] = (module, filename) => {
      const { code } = swc.transformSync(readFileSync(filename, 'utf8'), {
        jsc: { parser: { syntax: 'typescript' }, target: 'es2022' },
        module: { type: 'commonjs' },
      });
      module._compile(code, filename);
    };
    return {
      reports: require(join(root, 'src/lib/reports/reports-service.ts')),
      jury: require(join(root, 'src/lib/jury/jury-service.ts')),
      toJsonErrorResponse: require(join(root, 'src/lib/errors/http-error.ts')).toJsonErrorResponse,
      closePool: () => require(join(root, 'src/lib/db/pool.ts')).getDatabasePool().end(),
    };
  } finally {
    Module._resolveFilename = resolve;
    if (previous) Module._extensions['.ts'] = previous;
    else delete Module._extensions['.ts'];
  }
}

test('W06 management reports: exact synthetic totals, filters, access, privacy, CSV and demo exclusion', async (t) => {
  const services = loadServices();
  const pool = new Pool({ connectionString, max: 8 });
  const run = Date.now().toString(36);
  const users = [];
  const eventIds = [];
  const slug = 'reports-main-' + run;
  const otherSlug = 'reports-other-' + run;
  const emptySlug = 'reports-empty-' + run;

  t.after(async () => {
    try {
      if (eventIds.length) {
        await pool.query(
          'UPDATE events SET status = \u0027draft\u0027, settings = jsonb_set(settings, \u0027{visibility,public}\u0027, \u0027false\u0027::jsonb) WHERE id = ANY($1::bigint[])',
          [eventIds],
        );
        await pool.query('DELETE FROM audit_logs WHERE actor_user_id = ANY($1::text[])', [users]);
      }
    } finally {
      await pool.end();
      await services.closePool();
    }
  });

  async function addUser(label) {
    const id = label + '-' + run;
    const email = label + '.' + run + '@synthetic.invalid';
    users.push(id);
    await pool.query(
      'INSERT INTO "user" ("id", "name", "email", "emailVerified") VALUES ($1, $2, $3, true)',
      [id, 'Sentetik ' + label, email],
    );
    await pool.query(
      'INSERT INTO user_profiles (user_id, display_name, account_status) VALUES ($1, $2, \u0027active\u0027)',
      [id, 'Sentetik ' + label],
    );
    return {
      userId: id,
      email,
      name: 'Sentetik ' + label,
      displayName: 'Sentetik ' + label,
      accountStatus: 'active',
      sessionId: 'session-' + id,
      globalRoles: [],
      eventMemberships: [],
    };
  }

  async function addEvent(eventSlug, year, name) {
    const row = await pool.query(
      'INSERT INTO events (slug, name, event_year, description, event_date, status)' +
      ' VALUES ($1, $2, $3, $4, $5::date, \u0027published\u0027) RETURNING id::text AS id',
      [eventSlug, name, year, 'Synthetic reports event', year + '-10-10'],
    );
    const id = row.rows[0].id;
    eventIds.push(id);
    await pool.query(
      'UPDATE events SET settings = jsonb_set(settings, \u0027{visibility,public}\u0027, \u0027false\u0027::jsonb) WHERE id = $1::bigint',
      [id],
    );
    return id;
  }

  async function addRole(user, eventId, eventSlug, roleCode) {
    const row = await pool.query(
      'INSERT INTO event_memberships (event_id, user_id, role_code, assigned_by)' +
      ' VALUES ($1::bigint, $2, $3, $4) RETURNING id::text AS id',
      [eventId, user.userId, roleCode, org.userId],
    );
    user.eventMemberships.push({
      id: row.rows[0].id,
      eventId,
      eventSlug,
      eventName: eventSlug,
      roleCode,
      status: 'active',
    });
    return row.rows[0].id;
  }

  async function addApplication(eventId, applicant, index, status, category) {
    await pool.query(
      'INSERT INTO event_applications (' +
      'event_id, applicant_user_id, full_name, student_number, phone, university_email, email_mailbox_channel,' +
      'faculty, department, class_year, gpa, category, application_status, submitted_at)' +
      ' VALUES ($1::bigint, $2, $3, $4, $5, $6, \u0027baun_student_mail\u0027, $7, $8, $9, 3.5, $10, $11, \u00272026-10-10 09:00:00+03\u0027::timestamptz)',
      [eventId, applicant.userId, 'Özel Başvuran ' + index, 'SYN' + index + run, '+90550000' + index, 'student' + index + run + '@baun.edu.tr', index < 4 ? 'Mühendislik Fakültesi' : 'Fen-Edebiyat Fakültesi', index % 2 ? 'Bilgisayar Mühendisliği' : 'Matematik', index % 7, category, status],
    );
  }

  const org = await addUser('organizer');
  const outsideOrg = await addUser('other-organizer');
  const jury = await addUser('jury-member');
  const applicants = [];
  for (let index = 1; index <= 7; index += 1) applicants.push(await addUser('applicant-' + index));
  const instructors = [await addUser('instructor-pending'), await addUser('instructor-approved'), await addUser('instructor-paid')];
  const eventId = await addEvent(slug, 2026, 'Sentetik Rapor Etkinliği ' + run);
  const otherEventId = await addEvent(otherSlug, 2025, 'Sentetik Diğer Etkinliği ' + run);
  const emptyEventId = await addEvent(emptySlug, 2024, 'Sentetik Boş Etkinliği ' + run);
  await addRole(org, eventId, slug, 'organizer');
  await addRole(jury, eventId, slug, 'jury');
  await addRole(outsideOrg, otherEventId, otherSlug, 'organizer');
  await addRole(org, emptyEventId, emptySlug, 'organizer');
  const membershipIds = [];
  for (const applicant of applicants) membershipIds.push(await addRole(applicant, eventId, slug, 'participant'));
  for (const instructor of instructors) await addRole(instructor, eventId, slug, 'instructor');

  const statuses = ['accepted', 'rejected', 'waitlisted', 'submitted', 'draft', 'under_review', 'withdrawn'];
  for (let index = 0; index < applicants.length; index += 1) {
    await addApplication(eventId, applicants[index], index + 1, statuses[index], index === 0 ? '=SUM(1+1)' : index < 3 ? 'Yazılım' : 'Tasarım');
  }
  await addApplication(otherEventId, applicants[0], 90, 'accepted', 'Önceki');

  const sessionOne = 'training-one-' + run;
  const sessionTwo = 'training-two-' + run;
  const sessionCancelled = 'training-cancelled-' + run;
  async function addTraining(title, sessionId, minutes, status, date) {
    const result = await pool.query(
      'INSERT INTO training_sessions (event_id, title, starts_at, location, planned_minutes, status, created_by)' +
      ' VALUES ($1::bigint, $2, $3::timestamptz, $4, $5, $6, $7) RETURNING id::text AS id',
      [eventId, title, date, 'Sentetik salon', minutes, status, org.userId],
    );
    return result.rows[0].id;
  }
  const trainingOneId = await addTraining(sessionOne, '2026-10-10 10:00:00+03', 60, 'scheduled', '2026-10-10 10:00:00+03');
  const trainingTwoId = await addTraining(sessionTwo, '2026-10-11 10:00:00+03', 120, 'scheduled', '2026-10-11 10:00:00+03');
  const cancelledTrainingId = await addTraining(sessionCancelled, '2026-10-12 10:00:00+03', 90, 'cancelled', '2026-10-12 10:00:00+03');

  async function addAttendance(trainingId, applicant, membershipId, status, reason = '') {
    await pool.query(
      'INSERT INTO training_attendance (event_id, training_id, user_id, membership_id, status, reason, recorded_by)' +
      ' VALUES ($1::bigint, $2::bigint, $3, $4::bigint, $5, $6, $7)',
      [eventId, trainingId, applicant.userId, membershipId, status, reason, org.userId],
    );
  }
  await addAttendance(trainingOneId, applicants[0], membershipIds[0], 'present');
  await addAttendance(trainingOneId, applicants[1], membershipIds[1], 'late');
  await addAttendance(trainingOneId, applicants[2], membershipIds[2], 'excused', 'Sentetik mazeret');
  await addAttendance(trainingOneId, applicants[3], membershipIds[3], 'absent');
  await addAttendance(trainingTwoId, applicants[0], membershipIds[0], 'present');
  await addAttendance(trainingTwoId, applicants[1], membershipIds[1], 'present');
  await addAttendance(trainingTwoId, applicants[2], membershipIds[2], 'absent');
  await addAttendance(cancelledTrainingId, applicants[3], membershipIds[3], 'absent');

  const payoutStatuses = ['pending', 'approved', 'paid'];
  for (let index = 0; index < instructors.length; index += 1) {
    const instructor = instructors[index];
    await pool.query(
      'INSERT INTO training_staff (event_id, training_id, user_id, role_code) VALUES ($1::bigint, $2::bigint, $3, \u0027instructor\u0027)',
      [eventId, trainingOneId, instructor.userId],
    );
    await pool.query(
      'INSERT INTO instructor_payouts (' +
      'event_id, training_id, staff_user_id, role_code, planned_minutes, actual_minutes, hourly_rate_cents,' +
      'amount_cents, status, approved_at, paid_at)' +
      ' VALUES ($1::bigint, $2::bigint, $3, \u0027instructor\u0027, 60, $4, 30000, $5, $6,' +
      ' CASE WHEN $6 IN (\u0027approved\u0027,\u0027paid\u0027) THEN \u00272026-10-13 10:00:00+03\u0027::timestamptz END,' +
      ' CASE WHEN $6 = \u0027paid\u0027 THEN \u00272026-10-14 10:00:00+03\u0027::timestamptz END)',
      [eventId, trainingOneId, instructor.userId, index === 0 ? null : 30, index === 0 ? null : index === 1 ? 15000 : 20000, payoutStatuses[index]],
    );
  }

  const category = (await pool.query(
    'INSERT INTO event_budget_categories (event_id, name, kind) VALUES ($1::bigint, $2, \u0027expense\u0027) RETURNING id::text AS id',
    [eventId, 'Sentetik üretim'],
  )).rows[0].id;
  await pool.query(
    'INSERT INTO event_budget_items (event_id, category_id, direction, title, planned_amount_cents, actual_amount_cents, item_date, created_by)' +
    ' VALUES ($1::bigint, $2::bigint, \u0027income\u0027, \u0027Sentetik katkı\u0027, 50000, 40000, \u00272026-10-10\u0027, $3)',
    [eventId, category, org.userId],
  );
  await pool.query(
    'INSERT INTO event_budget_items (event_id, category_id, direction, title, planned_amount_cents, actual_amount_cents, item_date, created_by)' +
    ' VALUES ($1::bigint, $2::bigint, \u0027expense\u0027, \u0027Sentetik gider\u0027, 30000, 25000, \u00272026-10-10\u0027, $3)',
    [eventId, category, org.userId],
  );
  await pool.query(
    'INSERT INTO event_sponsors (event_id, name, support_type, cash_amount_cents, created_by) VALUES ($1::bigint, \u0027Sentetik nakit sponsor\u0027, \u0027cash\u0027, 150050, $2)',
    [eventId, org.userId],
  );
  await pool.query(
    'INSERT INTO event_catering_items (event_id, title, person_count, unit_amount_cents, item_date, created_by)' +
    ' VALUES ($1::bigint, \u0027Sentetik ikram\u0027, 2, 125000, \u00272026-10-10\u0027, $2)',
    [eventId, org.userId],
  );

  const teamOneId = (await pool.query(
    'INSERT INTO event_teams (event_id, generation, name, created_by) VALUES ($1::bigint, 1, \u0027Sentetik takım bir\u0027, $2) RETURNING id::text AS id',
    [eventId, org.userId],
  )).rows[0].id;
  const teamTwoId = (await pool.query(
    'INSERT INTO event_teams (event_id, generation, name, created_by) VALUES ($1::bigint, 1, \u0027Sentetik takım iki\u0027, $2) RETURNING id::text AS id',
    [eventId, org.userId],
  )).rows[0].id;
  await pool.query(
    'INSERT INTO event_team_memberships (event_id, team_id, user_id, role_type) VALUES' +
    ' ($1::bigint, $2::bigint, $3, \u0027programmer\u0027), ($1::bigint, $2::bigint, $4, \u0027designer\u0027),' +
    ' ($1::bigint, $5::bigint, $6, \u0027other\u0027)',
    [eventId, teamOneId, applicants[0].userId, applicants[1].userId, teamTwoId, applicants[2].userId],
  );
  const gameId = (await pool.query(
    'INSERT INTO event_games (event_id, team_id, slug) VALUES ($1::bigint, $2::bigint, $3) RETURNING id::text AS id',
    [eventId, teamOneId, 'sentetik-oyun-' + run],
  )).rows[0].id;
  const versionOne = (await pool.query(
    'INSERT INTO event_game_versions (event_id, game_id, version_number, submitted_by, submitted_at, submission_key, snapshot)' +
    ' VALUES ($1::bigint, $2::bigint, 1, $3, \u00272026-10-10 11:00:00+03\u0027, $4, \u0027{}\u0027::jsonb) RETURNING id::text AS id',
    [eventId, gameId, applicants[0].userId, 'submission-one-' + run],
  )).rows[0].id;
  const versionTwo = (await pool.query(
    'INSERT INTO event_game_versions (event_id, game_id, version_number, submitted_by, submitted_at, submission_key, snapshot)' +
    ' VALUES ($1::bigint, $2::bigint, 2, $3, \u00272026-10-10 12:00:00+03\u0027, $4, \u0027{}\u0027::jsonb) RETURNING id::text AS id',
    [eventId, gameId, applicants[0].userId, 'submission-two-' + run],
  )).rows[0].id;
  await pool.query(
    'UPDATE event_games SET pinned_version_id = $2::bigint, published_version_id = $2::bigint, published_at = \u00272026-10-10 12:30:00+03\u0027 WHERE id = $1::bigint',
    [gameId, versionTwo],
  );
  await pool.query(
    'INSERT INTO event_jury_assignments (event_id, jury_user_id, scope, game_id, assigned_by) VALUES ($1::bigint, $2, \u0027selected\u0027, $3::bigint, $4)',
    [eventId, jury.userId, gameId, org.userId],
  );
  await pool.query(
    'INSERT INTO event_jury_evaluations (event_id, game_id, pinned_version_id, jury_user_id, scores, private_note, status, submitted_at)' +
    ' VALUES ($1::bigint, $2::bigint, $3::bigint, $4, $5::jsonb, $6, \u0027submitted\u0027, clock_timestamp())',
    [eventId, gameId, versionTwo, jury.userId, JSON.stringify({ quality: 9 }), 'PRIVATE_JURY_NOTE_' + run],
  );
  await pool.query(
    'INSERT INTO event_public_votes (event_id, voter_user_id, game_id) VALUES ($1::bigint, $2, $3::bigint), ($1::bigint, $4, $3::bigint)',
    [eventId, applicants[0].userId, gameId, applicants[1].userId],
  );
  await pool.query(
    'INSERT INTO event_public_votes (event_id, voter_user_id, game_id, status, invalidated_reason, invalidated_at, invalidated_by)' +
    ' VALUES ($1::bigint, $2, $3::bigint, \u0027invalidated\u0027, \u0027Sentetik geçersiz oy\u0027, clock_timestamp(), $4)',
    [eventId, applicants[2].userId, gameId, org.userId],
  );
  const resultPayload = {
    results: [{
      gameId, slug: 'sentetik-oyun-' + run, title: 'Sentetik Sıralı Oyun', versionId: versionTwo,
      versionNumber: 2, teamId: teamOneId, teamName: 'Sentetik takım bir', members: [], score: '91.25',
      criterionAverages: { quality: '9.00' }, rank: 1, tied: false, evaluationCount: 1,
    }],
    awards: [{
      categoryKey: 'first_place', categoryLabel: 'Birincilik', kind: 'rank', gameId,
      gameSlug: 'sentetik-oyun-' + run, gameTitle: 'Sentetik Sıralı Oyun',
      teamName: 'Sentetik takım bir', reason: 'Sentetik sonuç gerekçesi', rank: 1,
    }],
  };
  const snapshot = await pool.query(
    'INSERT INTO event_result_snapshots (event_id, snapshot_number, status, results, awards, rubric_snapshot, finalized_by)' +
    ' VALUES ($1::bigint, 1, \u0027finalized\u0027, $2::jsonb, $3::jsonb, \u0027[]\u0027::jsonb, $4) RETURNING id::text AS id',
    [eventId, JSON.stringify(resultPayload.results), JSON.stringify(resultPayload.awards), org.userId],
  );
  await services.jury.publishEventResults(org, slug, snapshot.rows[0].id, {});
  const demoGameId = (await pool.query(
    'INSERT INTO event_games (event_id, slug, is_demo) VALUES ($1::bigint, $2, true) RETURNING id::text AS id',
    [eventId, 'sentetik-demo-' + run],
  )).rows[0].id;
  const demoVersionId = (await pool.query(
    'INSERT INTO event_game_versions (event_id, game_id, version_number, submitted_by, submitted_at, submission_key, snapshot)' +
    ' VALUES ($1::bigint, $2::bigint, 1, $3, \u00272026-10-10 13:00:00+03\u0027, $4, \u0027{}\u0027::jsonb) RETURNING id::text AS id',
    [eventId, demoGameId, applicants[0].userId, 'demo-submission-' + run],
  )).rows[0].id;
  await pool.query(
    'UPDATE event_games SET published_version_id = $2::bigint, published_at = \u00272026-10-10 13:30:00+03\u0027 WHERE id = $1::bigint',
    [demoGameId, demoVersionId],
  );

  const applicantPrincipal = applicants[0];
  const report = await services.reports.getEventReport(org, slug, new URLSearchParams());
  assert.equal(report.applications.total, 7);
  assert.equal(report.applications.accepted, 1);
  assert.equal(report.applications.rejected, 1);
  assert.equal(report.applications.waitlisted, 1);
  assert.equal(report.applications.repeats, 1);
  assert.equal(report.applications.statuses.length, 7);
  assert.equal(report.training.present, 3);
  assert.equal(report.training.late, 1);
  assert.equal(report.training.excused, 1);
  assert.equal(report.training.absent, 2);
  assert.equal(report.training.attendanceRate, 66.67);
  assert.equal(report.training.plannedMinutes, 180);
  assert.equal(report.training.realizedMinutes, 180);
  assert.equal(report.training.sessions.length, 2);
  assert.equal(report.payouts.pendingCents, 30000);
  assert.equal(report.payouts.approvedCents, 15000);
  assert.equal(report.payouts.paidCents, 20000);
  assert.equal(report.payouts.instructors.reduce((sum, row) => sum + row.totalCents, 0), 65000);
  assert.equal(report.budget.totalIncomeActualCents, 190050);
  assert.equal(report.budget.totalExpenseActualCents, 310000);
  assert.equal(report.budget.balanceActualCents, -119950);
  assert.equal(report.games.teamCount, 2);
  assert.equal(report.games.submittedTeamCount, 1);
  assert.equal(report.games.unsubmittedTeamCount, 1);
  assert.equal(report.games.versionCount, 2);
  assert.equal(report.games.publishedGameCount, 1);
  assert.deepEqual(report.jury, {
    assignedEvaluations: 1,
    completedEvaluations: 1,
    evaluatedGames: 1,
    validVotes: 2,
    invalidVotes: 1,
    resultsPublished: true,
    results: {
      rows: [{ title: 'Sentetik Sıralı Oyun', teamName: 'Sentetik takım bir', score: '91.25', rank: 1, tied: false }],
      awards: [{ categoryLabel: 'Birincilik', gameTitle: 'Sentetik Sıralı Oyun', teamName: 'Sentetik takım bir', kind: 'rank' }],
    },
  });

  const filtered = await services.reports.getEventReport(org, slug, new URLSearchParams('from=2026-10-10&to=2026-10-10&faculty=M%C3%BChendislik%20Fak%C3%BCltesi&category=%3DSUM%281%2B1%29'));
  assert.equal(filtered.applications.total, 1);
  assert.equal(filtered.training.present, 1);
  assert.equal(filtered.training.attendanceRate, 100);
  assert.equal(filtered.games.teamCount, 1);
  assert.equal(filtered.games.submittedTeamCount, 1);
  assert.equal(filtered.games.versionCount, 2);
  const departmentClassFilter = await services.reports.getEventReport(
    org,
    slug,
    new URLSearchParams('department=Bilgisayar%20M%C3%BChendisli%C4%9Fi&classYear=1'),
  );
  assert.equal(departmentClassFilter.applications.total, 1);

  const eventCsvBySection = {};
  for (const section of ['applications', 'training', 'payouts', 'budget', 'games', 'jury']) {
    const exported = await services.reports.exportEventReportCsv(org, slug, new URLSearchParams(), section);
    assert.ok(exported.startsWith('\uFEFF'), section + ' CSV has a UTF-8 BOM');
    assert.equal(exported.includes('NaN'), false, section + ' CSV has no NaN cells');
    eventCsvBySection[section] = exported;
  }
  const csv = eventCsvBySection.applications;
  assert.ok(csv.startsWith('\uFEFF'));
  assert.ok(csv.includes(';'));
  for (const label of ['Fakülte', 'Bölüm', 'Sınıf', 'Kategori']) {
    assert.ok(csv.includes('"' + label + '";"Kırılım";"Sayı"'), label + ' breakdown has a Turkish heading');
  }
  for (const label of ['faculty', 'department', 'classYear', 'category']) {
    assert.equal(csv.includes('"' + label + '"'), false, label + ' key is not exported');
  }
  assert.ok(csv.includes("'=SUM(1+1)"), 'formula-looking applicant category is prefixed');
  assert.equal(csv.includes('Özel Başvuran 1'), false);
  assert.equal(csv.includes('SYN1' + run), false);
  assert.equal(csv.includes('student1' + run + '@baun.edu.tr'), false);
  const filteredCsv = await services.reports.exportEventReportCsv(
    org,
    slug,
    new URLSearchParams('category=%3DSUM%281%2B1%29'),
    'applications',
  );
  assert.ok(filteredCsv.includes('"Başvuru sayısı";"1"'), 'CSV applies the same URL filter as the screen');
  const trainingCsv = eventCsvBySection.training;
  assert.ok(trainingCsv.includes('"66,67"'), 'training rates use a Turkish decimal comma');
  const budgetCsv = eventCsvBySection.budget;
  assert.ok(budgetCsv.includes('"-1199,50"'), 'negative TL amount remains a numeric CSV cell');
  assert.ok(eventCsvBySection.jury.includes('"91,25"'), 'jury CSV formats aggregate scores with a Turkish decimal comma');
  assert.ok(eventCsvBySection.jury.includes('"Birincilik"'), 'jury CSV includes an award winner');
  assert.equal(eventCsvBySection.jury.includes('PRIVATE_JURY_NOTE_' + run), false, 'jury CSV excludes private notes');

  const empty = await services.reports.getEventReport(org, emptySlug, new URLSearchParams());
  assert.equal(empty.applications.total, 0);
  assert.equal(empty.training.sessions.length, 0);
  assert.equal(empty.payouts.pendingCents, 0);
  assert.equal(empty.budget.totalIncomeActualCents, 0);
  assert.equal(empty.games.teamCount, 0);
  assert.equal(empty.jury.results, null, 'an unpublished result snapshot is hidden');

  const comparison = await services.reports.getOrganizerComparison(org, new URLSearchParams('year=2026'));
  assert.deepEqual(comparison.rows.map((row) => row.slug), [slug]);
  assert.equal(comparison.rows[0].applications, 7);
  assert.equal(comparison.rows[0].attendance_rate, 66.67);
  assert.equal(comparison.rows[0].training_minutes, 180);
  assert.equal(comparison.rows[0].team_count, 2);
  assert.equal(comparison.rows[0].submitted_team_count, 1);
  assert.equal(comparison.rows[0].valid_vote_count, 2);
  assert.equal(Number(comparison.rows[0].income_cents), 190050);
  assert.equal(Number(comparison.rows[0].expense_cents), 310000);
  assert.equal('event_id' in comparison.rows[0], false, 'internal event ID is not returned');
  const comparisonCsv = await services.reports.exportComparisonCsv(org, new URLSearchParams('year=2026'));
  assert.equal(comparisonCsv.includes('NaN'), false, 'comparison CSV headers are not sent through money formatting');
  assert.ok(comparisonCsv.includes('"Gelir (TL)";"Gider (TL)"'), 'comparison CSV keeps its Turkish money headers');
  assert.ok(comparisonCsv.includes('"66,67"'), 'comparison rates use a Turkish decimal comma');
  assert.ok(comparisonCsv.includes('"Oy"'), 'comparison CSV includes vote totals');

  const admin = { ...org, userId: 'synthetic-system-admin-' + run, globalRoles: ['system_admin'], eventMemberships: [] };
  const adminComparison = await services.reports.getOrganizerComparison(admin, new URLSearchParams());
  assert.ok(adminComparison.rows.some((row) => row.slug === slug));
  assert.ok(adminComparison.rows.some((row) => row.slug === otherSlug));

  await assert.rejects(
    () => services.reports.getEventReport(outsideOrg, slug, new URLSearchParams()),
    (error) => services.toJsonErrorResponse(error).status === 403,
  );
  await assert.rejects(
    () => services.reports.getEventReport(org, 'missing-' + run, new URLSearchParams()),
    (error) => services.toJsonErrorResponse(error).status === 404,
  );
  await assert.rejects(
    () => services.reports.getEventReport(org, slug, new URLSearchParams('from=2026-02-30')),
    (error) => services.toJsonErrorResponse(error).status === 400,
  );
  await assert.rejects(
    () => services.reports.getEventReport(org, slug, new URLSearchParams('classYear=99')),
    (error) => services.toJsonErrorResponse(error).status === 400,
  );

  const allReportJson = JSON.stringify(report);
  for (const applicant of applicants) {
    assert.equal(allReportJson.includes(applicant.email), false);
    assert.equal(allReportJson.includes(applicant.userId), false);
    assert.equal(allReportJson.includes('Özel Başvuran '), false);
  }
  assert.equal(allReportJson.includes('+90550000'), false);

});
