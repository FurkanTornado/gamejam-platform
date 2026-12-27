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
      jurySvc: require(join(root, 'src/lib/jury/jury-service.ts')),
      juryMath: require(join(root, 'src/lib/jury/jury-math.ts')),
      votingSvc: require(join(root, 'src/lib/voting/voting-service.ts')),
      outboxSvc: require(join(root, 'src/lib/applications/outbox-service.ts')),
      gameAccess: require(join(root, 'src/lib/games/game-access.ts')),
      gameSvc: require(join(root, 'src/lib/games/game-service.ts')),
      closePool: () => require(join(root, 'src/lib/db/pool.ts')).getDatabasePool().end(),
    };
  } finally {
    Module._resolveFilename = resolve;
    if (previous) Module._extensions['.ts'] = previous;
    else delete Module._extensions['.ts'];
  }
}

const mods = loadModules();
const pool = new Pool({ connectionString });

async function makeUser(prefix, displayName = null) {
  const id = `${prefix}-${randomUUID().slice(0, 8)}`;
  const email = `${id}@example.test`;
  await pool.query(
    `INSERT INTO "user"(id, name, email, "emailVerified") VALUES ($1, $2, $3, true)`,
    [id, displayName ?? id, email],
  );
  await pool.query(
    `INSERT INTO user_profiles(user_id, display_name, account_status) VALUES ($1, $2, 'active')`,
    [id, displayName ?? id],
  );
  return { id, email, name: displayName ?? id };
}

async function addRole(eventId, userId, roleCode) {
  await pool.query(
    `INSERT INTO event_memberships(event_id, user_id, role_code, status)
     VALUES ($1::bigint, $2, $3, 'active')
     ON CONFLICT (event_id, user_id, role_code) DO UPDATE SET status = 'active'`,
    [eventId, userId, roleCode],
  );
}

function principalFor(user, eventMemberships = [], globalRoles = []) {
  return {
    userId: user.id,
    email: user.email,
    name: user.name,
    displayName: user.name,
    accountStatus: 'active',
    sessionId: `sess-${user.id}`,
    globalRoles,
    eventMemberships,
  };
}

async function setupScenario() {
  const slug = `jury-test-${randomUUID().slice(0, 8)}`;
  const ev = await pool.query(
    `INSERT INTO events(slug, name, event_year, event_date, location, description, status)
     VALUES ($1, $2, 2026, CURRENT_DATE, 'Test', 'Sentetik test', 'published')
     RETURNING id::text AS id, slug`,
    [slug, `Jüri Test Etkinliği ${slug}`],
  );
  const eventId = ev.rows[0].id;

  const org = await makeUser('org', 'Organizatör Bir');
  const otherOrg = await makeUser('org2', 'Başka Organizatör');
  const juryA = await makeUser('juryA', 'Jüri Ayşe');
  const juryB = await makeUser('juryB', 'Jüri Burak');
  const member1 = await makeUser('mem1', 'Katılımcı Deniz');
  const member2 = await makeUser('mem2', 'Katılımcı Efe');
  const member3 = await makeUser('mem3', 'Katılımcı Gökçe');
  const solo = await makeUser('solo', 'Takımsız Üye');
  const inst = await makeUser('inst', 'Eğitmen Can');
  const asst = await makeUser('asst', 'Yardımcı Ela');

  await addRole(eventId, org.id, 'organizer');
  await addRole(eventId, juryA.id, 'jury');
  await addRole(eventId, juryB.id, 'jury');
  await addRole(eventId, member1.id, 'participant');
  await addRole(eventId, member2.id, 'participant');
  await addRole(eventId, member3.id, 'participant');
  await addRole(eventId, solo.id, 'participant');
  await addRole(eventId, inst.id, 'instructor');
  await addRole(eventId, asst.id, 'assistant');
  // Make juryB also a participant on team 3 to test own-team conflict!
  await addRole(eventId, juryB.id, 'participant');

  const otherEv = await pool.query(
    `INSERT INTO events(slug, name, event_year, event_date, location, description, status)
     VALUES ($1, $2, 2026, CURRENT_DATE, 'Test', 'Sentetik', 'published')
     RETURNING id::text AS id`,
    [`other-${randomUUID().slice(0, 8)}`, `Başka Etkinlik ${slug}`],
  );
  await addRole(otherEv.rows[0].id, otherOrg.id, 'organizer');

  await pool.query(
    `INSERT INTO event_jam_settings(event_id, starts_at, ends_at)
     VALUES ($1::bigint, clock_timestamp() - interval '3 days', clock_timestamp() - interval '1 hour')`,
    [eventId],
  );

  const makeTeamAndGame = async (teamName, title, gameSlug, members, published = true) => {
    const t = await pool.query(
      `INSERT INTO event_teams(event_id, generation, name, created_by)
       VALUES ($1::bigint, 1, $2, $3) RETURNING id::text AS id`,
      [eventId, teamName, org.id],
    );
    const teamId = t.rows[0].id;
    for (const m of members) {
      await pool.query(
        `INSERT INTO event_team_memberships(event_id, team_id, user_id, role_type)
         VALUES ($1::bigint, $2::bigint, $3, 'programmer')`,
        [eventId, teamId, m.id],
      );
    }
    const g = await pool.query(
      `INSERT INTO event_games(event_id, team_id, slug, is_demo)
       VALUES ($1::bigint, $2::bigint, $3, false) RETURNING id::text AS id`,
      [eventId, teamId, gameSlug],
    );
    const gameId = g.rows[0].id;
    const v1 = await pool.query(
      `INSERT INTO event_game_versions(event_id, game_id, version_number, submitted_by, submission_key, snapshot)
       VALUES ($1::bigint, $2::bigint, 1, $3, $4, $5::jsonb) RETURNING id::text AS id`,
      [eventId, gameId, members[0].id, `sub-${randomUUID().slice(0, 8)}-1`, JSON.stringify({ title, shortDescription: 'Açıklama', members: members.map(m => ({ userId: m.id, name: m.name, roleType: 'programmer' })) })],
    );
    const v2 = await pool.query(
      `INSERT INTO event_game_versions(event_id, game_id, version_number, submitted_by, submission_key, snapshot)
       VALUES ($1::bigint, $2::bigint, 2, $3, $4, $5::jsonb) RETURNING id::text AS id`,
      [eventId, gameId, members[0].id, `sub-${randomUUID().slice(0, 8)}-2`, JSON.stringify({ title: `${title} v2`, shortDescription: 'Açıklama v2', members: members.map(m => ({ userId: m.id, name: m.name, roleType: 'programmer' })) })],
    );
    await pool.query(
      `UPDATE event_games
       SET pinned_version_id = $2::bigint,
           published_version_id = CASE WHEN $3::boolean THEN $2::bigint ELSE NULL END,
           published_at = CASE WHEN $3::boolean THEN clock_timestamp() ELSE NULL END
       WHERE id = $1::bigint`,
      [gameId, v1.rows[0].id, published],
    );
    return { teamId, gameId, slug: gameSlug, v1Id: v1.rows[0].id, v2Id: v2.rows[0].id };
  };

  const g1 = await makeTeamAndGame('Takım Alfa', 'Alfa Oyunu', `alfa-${randomUUID().slice(0, 6)}`, [member1]);
  const g2 = await makeTeamAndGame('Takım Beta', 'Beta Oyunu', `beta-${randomUUID().slice(0, 6)}`, [member2]);
  const g3 = await makeTeamAndGame('Takım Gama', 'Gama Oyunu', `gama-${randomUUID().slice(0, 6)}`, [member3, juryB]);

  return {
    eventId,
    slug,
    org,
    otherOrg,
    juryA,
    juryB,
    member1,
    member2,
    member3,
    solo,
    inst,
    asst,
    g1,
    g2,
    g3,
  };
}

test('AC-15 rubric validation, AC-14 ownership/immutability, stale tab 409, and pin lock', async () => {
  const { jurySvc, gameAccess, gameSvc } = mods;

  const s = await setupScenario();
  const orgP = principalFor(s.org, [{
    id: 'mem-org',
    eventId: s.eventId,
    eventSlug: s.slug,
    eventName: 'Test',
    roleCode: 'organizer',
    status: 'active',
  }]);
  const juryAP = principalFor(s.juryA);
  const juryBP = principalFor(s.juryB);

  // AC-15: invalid rubrics rejected
  for (const bad of [
    [],
    [{ name: 'Negatif', minScore: -1, maxScore: 10, weight: 100 }],
    [{ name: 'Ters', minScore: 10, maxScore: 5, weight: 100 }],
    [{ name: 'Eşit', minScore: 5, maxScore: 5, weight: 100 }],
    [{ name: 'Boş ağırlık', minScore: 0, maxScore: 10 }],
    [{ name: 'Sıfır ağırlık', minScore: 0, maxScore: 10, weight: 0 }],
    [{ name: 'Yanlış toplam', minScore: 0, maxScore: 10, weight: 99 }],
    [{ name: 'Fazla toplam', minScore: 0, maxScore: 10, weight: 101 }],
  ]) {
    await assert.rejects(
      () => jurySvc.saveOrganizerRubric(orgP, s.slug, { criteria: bad }),
      (err) => err.code === 'VALIDATION_ERROR',
    );
  }

  // Valid rubric summing to 100
  await jurySvc.saveOrganizerRubric(orgP, s.slug, {
    criteria: [
      { key: 'oynanis', name: 'Oynanış', description: 'Mekanik', minScore: 0, maxScore: 10, weight: 60 },
      { key: 'yaraticilik', name: 'Yaratıcılık', description: 'Tema', minScore: 0, maxScore: 20, weight: 40 },
    ],
  });

  // Assign juryA to all, juryB to g1 only (trying to assign juryB to own team g3 must fail!)
  await jurySvc.assignJuryMember(orgP, s.slug, { juryUserId: s.juryA.id, scope: 'all' });
  await jurySvc.assignJuryMember(orgP, s.slug, { juryUserId: s.juryB.id, scope: 'selected', gameId: s.g1.gameId });
  await assert.rejects(
    () => jurySvc.assignJuryMember(orgP, s.slug, { juryUserId: s.juryB.id, scope: 'selected', gameId: s.g3.gameId }),
    (err) => err.code === 'CONFLICT',
  );

  // Also test unpublished pinned game preview token strictly checks jury assignment!
  const gUnpub = await pool.query(
    `INSERT INTO event_games(event_id, team_id, slug, is_demo) VALUES ($1::bigint, NULL, $2, false) RETURNING id::text AS id`,
    [s.eventId, `unpub-${randomUUID().slice(0, 6)}`],
  );
  const uv1 = await pool.query(
    `INSERT INTO event_game_versions(event_id, game_id, version_number, submitted_by, submission_key, snapshot)
     VALUES ($1::bigint, $2::bigint, 1, $3, $4, '{"title":"Gizli Oyun"}'::jsonb) RETURNING id::text AS id`,
    [s.eventId, gUnpub.rows[0].id, s.member1.id, `sub-unpub-${gUnpub.rows[0].id}-1`],
  );
  const uv2 = await pool.query(
    `INSERT INTO event_game_versions(event_id, game_id, version_number, submitted_by, submission_key, snapshot)
     VALUES ($1::bigint, $2::bigint, 2, $3, $4, '{"title":"Gizli Oyun v2"}'::jsonb) RETURNING id::text AS id`,
    [s.eventId, gUnpub.rows[0].id, s.member1.id, `sub-unpub-${gUnpub.rows[0].id}-2`],
  );
  await pool.query(`UPDATE event_games SET pinned_version_id = $2::bigint WHERE id = $1::bigint`, [gUnpub.rows[0].id, uv1.rows[0].id]);

  // Jury preview token: allowed ONLY for pinned v1 of assigned unpublished game!
  const token = await gameAccess.createGamePreviewToken(juryAP, uv1.rows[0].id);
  assert.ok(token.includes('.'));
  const authOk = await gameAccess.authorizeGameVersionPath(uv1.rows[0].id, token);
  assert.equal(authOk.public, false);
  assert.equal(authOk.userId, s.juryA.id);
  await assert.rejects(() => gameAccess.createGamePreviewToken(juryAP, uv2.rows[0].id), (err) => err.code === 'FORBIDDEN');
  await assert.rejects(() => gameAccess.createGamePreviewToken(juryBP, uv1.rows[0].id), (err) => err.code === 'FORBIDDEN');
  await assert.rejects(() => gameAccess.createGamePreviewToken(juryBP, s.g2.v1Id), (err) => err.code === 'FORBIDDEN');

  // Draft save, stale tab 409, and rubric lock after first evaluation
  const draft1 = await jurySvc.saveJuryEvaluation(juryAP, s.slug, s.g1.gameId, {
    scores: { oynanis: 8, yaraticilik: 10 },
    teamFeedback: 'Güzel mekanik',
    privateNote: 'Gizli not A',
    submit: false,
    expectedRevision: 0,
  });
  assert.equal(draft1.revision, 1);

  // Stale tab check
  await assert.rejects(
    () => jurySvc.saveJuryEvaluation(juryAP, s.slug, s.g1.gameId, {
      scores: { oynanis: 9, yaraticilik: 12 },
      teamFeedback: 'Eski sekme metni',
      privateNote: '',
      submit: false,
      expectedRevision: 0,
    }),
    (err) => err instanceof jurySvc.EvaluationConflictError && err.currentRevision === 1,
  );

  // Rubric is now locked (service & SQL trigger)
  await assert.rejects(
    () => jurySvc.saveOrganizerRubric(orgP, s.slug, {
      criteria: [{ key: 'tek', name: 'Tek', description: '', minScore: 0, maxScore: 10, weight: 100 }],
    }),
    (err) => err.code === 'CONFLICT',
  );
  await assert.rejects(() =>
    pool.query(`DELETE FROM event_jury_rubrics WHERE event_id = $1::bigint`, [s.eventId]),
  );

  // Pin lock guard: cannot re-pin g1 after evaluation started (service & SQL trigger)
  await assert.rejects(
    () => gameSvc.pinJuryVersions(orgP, s.slug, 'Sürüm değiştirme denemesi', s.g1.teamId, s.g1.v2Id),
    (err) => err.code === 'CONFLICT',
  );
  await assert.rejects(() =>
    pool.query(`UPDATE event_games SET pinned_version_id = $2::bigint WHERE id = $1::bigint`, [s.g1.gameId, s.g1.v2Id]),
  );

  // Submit juryA evaluation
  const submitted = await jurySvc.saveJuryEvaluation(juryAP, s.slug, s.g1.gameId, {
    scores: { oynanis: 8, yaraticilik: 10 },
    teamFeedback: 'Harika iş',
    privateNote: 'Yalnız organizatör görür',
    submit: true,
    expectedRevision: 1,
  });
  assert.equal(submitted.status, 'submitted');

  // AC-14: juryB CANNOT modify juryA's evaluation, unassigned game, or own team
  await assert.rejects(
    () => jurySvc.saveJuryEvaluation(juryBP, s.slug, s.g1.gameId, {
      juryUserId: s.juryA.id,
      scores: { oynanis: 1, yaraticilik: 1 },
      submit: true,
      expectedRevision: 2,
    }),
    (err) => err.code === 'FORBIDDEN',
  );
  await assert.rejects(
    () => jurySvc.saveJuryEvaluation(juryBP, s.slug, s.g1.gameId, {
      evaluationId: submitted.id,
      scores: { oynanis: 1, yaraticilik: 1 },
      submit: true,
      expectedRevision: 2,
    }),
    (err) => err.code === 'FORBIDDEN',
  );
  await assert.rejects(
    () => jurySvc.saveJuryEvaluation(juryBP, s.slug, s.g2.gameId, {
      scores: { oynanis: 5, yaraticilik: 5 },
      submit: true,
      expectedRevision: 0,
    }),
    (err) => err.code === 'FORBIDDEN',
  );
  await assert.rejects(
    () => jurySvc.saveJuryEvaluation(juryBP, s.slug, s.g3.gameId, {
      scores: { oynanis: 10, yaraticilik: 20 },
      submit: true,
      expectedRevision: 0,
    }),
    (err) => err.code === 'FORBIDDEN',
  );

  // Submitted evaluation immutable for jury & SQL
  await assert.rejects(
    () => jurySvc.saveJuryEvaluation(juryAP, s.slug, s.g1.gameId, {
      scores: { oynanis: 2, yaraticilik: 2 },
      submit: false,
      expectedRevision: 2,
    }),
    (err) => err.code === 'CONFLICT',
  );
  await assert.rejects(() =>
    pool.query(`UPDATE event_jury_evaluations SET team_feedback = 'hack' WHERE id = $1::bigint`, [submitted.id]),
  );

  // Organizer can reopen with reason and history preserves old state
  await jurySvc.reopenJuryEvaluation(orgP, s.slug, submitted.id, { reason: 'Puan düzeltme talebi' });
  const hist = await pool.query(
    `SELECT action, reason, before_status FROM event_jury_evaluation_history WHERE evaluation_id = $1::bigint ORDER BY id DESC LIMIT 1`,
    [submitted.id],
  );
  assert.equal(hist.rows[0].action, 'reopened');
  assert.equal(hist.rows[0].before_status, 'submitted');
  assert.equal(hist.rows[0].reason, 'Puan düzeltme talebi');

  // Permission matrix checks across non-organizers
  for (const denied of [s.solo, s.member1, s.inst, s.asst, s.juryA, s.otherOrg]) {
    await assert.rejects(
      () => jurySvc.getOrganizerJuryOverview(principalFor(denied), s.slug),
      (err) => err.code === 'FORBIDDEN' || err.code === 'NOT_FOUND',
    );
  }
});

test('scoring math, tie-breaking, missing jury exclusion, pre-publish gating, outbox, and immutable snapshots', async () => {
  const { juryMath, jurySvc } = mods;

  // Exact hand-calculated tie-break test (weight 60 vs 40)
  const criteria = [
    { key: 'a', name: 'A', description: '', minScore: 0, maxScore: 10, weight: 60 },
    { key: 'b', name: 'B', description: '', minScore: 0, maxScore: 20, weight: 40 },
  ];
  // Game 1: a=8 (80 norm), b=10 (50 norm) -> 80*0.6 + 50*0.4 = 48 + 20 = 68.00
  // Game 2: a=6 (60 norm), b=16 (80 norm) -> 60*0.6 + 80*0.4 = 36 + 32 = 68.00 (tied total! Game 1 wins on higher-weight 'a'!)
  // Game 3: exact tie with Game 1 -> shared rank 1, 1, 3!
  const { ranked, unrankedGameIds } = juryMath.computeRankedScores(criteria, [
    { gameId: '1', slug: 'one', evaluations: [{ juryUserId: 'j1', scores: { a: 8, b: 10 } }] },
    { gameId: '2', slug: 'two', evaluations: [{ juryUserId: 'j1', scores: { a: 6, b: 16 } }] },
    { gameId: '3', slug: 'three', evaluations: [{ juryUserId: 'j1', scores: { a: 8, b: 10 } }] },
    { gameId: '4', slug: 'four', evaluations: [] },
  ]);
  assert.deepEqual(unrankedGameIds, ['4']);
  assert.equal(ranked[0].finalScoreFixed, '68.00');
  assert.equal(ranked[0].rank, 1);
  assert.equal(ranked[0].tied, true);
  assert.equal(ranked[1].rank, 1);
  assert.equal(ranked[1].tied, true);
  assert.equal(ranked[2].gameId, '2');
  assert.equal(ranked[2].rank, 3);
  assert.equal(ranked[2].tied, false);

  // Full snapshot lifecycle in DB
  const s = await setupScenario();
  const orgP = principalFor(s.org, [{
    id: 'mem-org',
    eventId: s.eventId,
    eventSlug: s.slug,
    eventName: 'Test',
    roleCode: 'organizer',
    status: 'active',
  }]);
  const juryAP = principalFor(s.juryA);
  const juryBP = principalFor(s.juryB);

  await jurySvc.saveOrganizerRubric(orgP, s.slug, { criteria });
  await jurySvc.assignJuryMember(orgP, s.slug, { juryUserId: s.juryA.id, scope: 'all' });
  await jurySvc.assignJuryMember(orgP, s.slug, { juryUserId: s.juryB.id, scope: 'selected', gameId: s.g1.gameId });

  // Submit juryA on g1, g2, g3; leave juryB missing on g1
  for (const [g, sc] of [[s.g1, { a: 9, b: 18 }], [s.g2, { a: 6, b: 12 }], [s.g3, { a: 5, b: 10 }]]) {
    await jurySvc.saveJuryEvaluation(juryAP, s.slug, g.gameId, {
      scores: sc,
      teamFeedback: `Geri bildirim ${g.slug}`,
      privateNote: `GIZLI_NOT_${g.slug}`,
      submit: true,
      expectedRevision: 0,
    });
  }

  // Finalize MUST fail while juryB is missing on g1
  await assert.rejects(() => jurySvc.finalizeEventResults(orgP, s.slug), (err) => err.code === 'CONFLICT');

  // Exclude juryB with reason -> now finalize succeeds!
  await jurySvc.excludeJuryFromGame(orgP, s.slug, {
    gameId: s.g1.gameId,
    juryUserId: s.juryB.id,
    reason: 'Sağlık mazereti',
  });

  const snap1 = await jurySvc.finalizeEventResults(orgP, s.slug);

  // Snapshot payload is immutable even in SQL!
  await assert.rejects(() =>
    pool.query(`UPDATE event_result_snapshots SET results = '[]'::jsonb WHERE id = $1::bigint`, [snap1.id]),
  );

  // Before publish: public API & winner check leak NOTHING!
  const beforePub = await jurySvc.getPublicResultsForEvent(s.slug, principalFor(s.member1));
  assert.equal(beforePub.published, false);
  assert.equal(beforePub.snapshot, undefined);
  assert.equal(await jurySvc.getPublishedWinnerForGameSlug(s.g1.slug), null);

  // Revoke before publish works!
  await jurySvc.revokeEventResults(orgP, s.slug, snap1.id, { reason: 'Özel ödül eklenecek' });

  // Add special award and finalize again
  await jurySvc.saveAwardDefinition(orgP, s.slug, {
    kind: 'special',
    label: 'En İyi Sanat',
    gameId: s.g2.gameId,
    reason: 'Görsel bütünlük',
  });
  const snap2 = await jurySvc.finalizeEventResults(orgP, s.slug);

  // Schedule future publish: STILL invisible!
  const futureIso = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  await jurySvc.publishEventResults(orgP, s.slug, snap2.id, { publishAt: futureIso });
  const beforeSchedule = await jurySvc.getPublicResultsForEvent(s.slug, principalFor(s.member1));
  assert.equal(beforeSchedule.published, false);
  assert.equal(await jurySvc.getPublishedWinnerForGameSlug(s.g1.slug), null);

  // Revoke scheduled (not-yet-visible) snapshot, finalize, publish immediately!
  await jurySvc.revokeEventResults(orgP, s.slug, snap2.id, { reason: 'Hemen yayımlanacak' });
  const snap3 = await jurySvc.finalizeEventResults(orgP, s.slug);
  const pub = await jurySvc.publishEventResults(orgP, s.slug, snap3.id, {});
  assert.equal(pub.visibleNow, true);
  assert.ok(pub.queuedEmails >= 3);

  // After publish: results visible, winner showcase unlocked ONLY for rank 1, team sees feedback NOT private note!
  const afterPub = await jurySvc.getPublicResultsForEvent(s.slug, principalFor(s.member1));
  assert.equal(afterPub.published, true);
  assert.equal(afterPub.snapshot.results[0].slug, s.g1.slug);
  assert.equal(afterPub.snapshot.results[0].rank, 1);
  assert.equal(afterPub.teamFeedback.length, 1);
  assert.ok(afterPub.teamFeedback[0].feedback.includes(s.g1.slug));
  assert.ok(!JSON.stringify(afterPub).includes('GIZLI_NOT_'));

  const winner = await jurySvc.getPublishedWinnerForGameSlug(s.g1.slug);
  assert.ok(winner && winner.rank === 1);
  assert.equal(await jurySvc.getPublishedWinnerForGameSlug(s.g2.slug), null);

  // Outbox has exactly 1 email per team member for snap3
  const outboxRes = await pool.query(
    `SELECT count(*)::int AS cnt FROM email_outbox WHERE event_id = $1::bigint AND message_type = 'results_published'`,
    [s.eventId],
  );
  assert.equal(outboxRes.rows[0].cnt, pub.queuedEmails);

  // Visible published snapshot cannot be revoked, only corrected with reason!
  await assert.rejects(
    () => jurySvc.revokeEventResults(orgP, s.slug, snap3.id, { reason: 'Olmamalı' }),
    (err) => err.code === 'CONFLICT',
  );
  const corr = await jurySvc.correctEventResults(orgP, s.slug, snap3.id, {
    reason: 'Ödül başlığı düzeltmesi',
    publishImmediately: true,
  });
  assert.ok(corr.snapshotNumber > 3);
  const oldStatus = await pool.query(`SELECT status FROM event_result_snapshots WHERE id = $1::bigint`, [snap3.id]);
  assert.equal(oldStatus.rows[0].status, 'superseded');
});

test('published demo winner lookup and shared first-place destination stay public and isolated', async () => {
  const { jurySvc } = mods;
  const eventSlug = `demo-winner-${randomUUID().slice(0, 8)}`;
  const event = await pool.query(
    `INSERT INTO events(slug, name, event_year, event_date, location, description, status)
     VALUES ($1, $2, EXTRACT(YEAR FROM CURRENT_DATE)::int, CURRENT_DATE, 'Test', 'Sentetik demo sonucu', 'published')
     RETURNING id::text AS id`,
    [eventSlug, `Demo Kazanan Testi ${eventSlug}`],
  );
  const eventId = event.rows[0].id;
  const organizer = await makeUser('demoWinnerOrganizer');

  async function makeDemoGame(slug, title) {
    const game = await pool.query(
      `INSERT INTO event_games(event_id, slug, is_demo)
       VALUES ($1::bigint, $2, true) RETURNING id::text AS id`,
      [eventId, slug],
    );
    const version = await pool.query(
      `INSERT INTO event_game_versions(event_id, game_id, version_number, submitted_by, submission_key, snapshot)
       VALUES ($1::bigint, $2::bigint, 1, $3, $4, $5::jsonb) RETURNING id::text AS id`,
      [eventId, game.rows[0].id, organizer.id, `demo-win-${randomUUID().slice(0, 10)}`, JSON.stringify({ title })],
    );
    await pool.query(
      `UPDATE event_games SET published_version_id = $2::bigint, published_at = clock_timestamp()
       WHERE event_id = $1::bigint AND id = $3::bigint`,
      [eventId, version.rows[0].id, game.rows[0].id],
    );
    return { gameId: game.rows[0].id, versionId: version.rows[0].id, slug, title };
  }

  const first = await makeDemoGame(`demo-first-${randomUUID().slice(0, 5)}`, 'Demo Birinci');
  const second = await makeDemoGame(`demo-second-${randomUUID().slice(0, 5)}`, 'Demo İkinci');
  const shared = await makeDemoGame(`demo-shared-${randomUUID().slice(0, 5)}`, 'Demo Paylaşılan');
  const results = [
    { ...first, versionNumber: 1, teamId: null, teamName: 'Sentetik Takım A', members: [], score: '95.00', criterionAverages: { design: '95.00' }, rank: 1, tied: true, evaluationCount: 2 },
    { ...second, versionNumber: 1, teamId: null, teamName: 'Sentetik Takım B', members: [], score: '80.00', criterionAverages: { design: '80.00' }, rank: 2, tied: false, evaluationCount: 2 },
    { ...shared, versionNumber: 1, teamId: null, teamName: 'Sentetik Takım C', members: [], score: '95.00', criterionAverages: { design: '95.00' }, rank: 1, tied: true, evaluationCount: 2 },
  ];
  const scheduledResults = results.map((game, index) => ({
    ...game,
    rank: index + 1,
    tied: false,
  }));
  await pool.query(
    `INSERT INTO event_result_snapshots(
       event_id, snapshot_number, status, results, awards, peoples_choice_summary,
       rubric_snapshot, finalized_by, publish_at, published_by, published_at
     ) VALUES (
       $1::bigint, 1, 'published', $2::jsonb, '[]'::jsonb, '[]'::jsonb,
       $3::jsonb, $4, clock_timestamp() + interval '1 day', $4, clock_timestamp()
     )`,
    [eventId, JSON.stringify(scheduledResults), JSON.stringify([{ key: 'design', name: 'Tasarım', weight: 100 }]), organizer.id],
  );
  const beforeScheduledPublish = await jurySvc.getLatestPublishedWinnerDestination();
  assert.notEqual(beforeScheduledPublish, `/games/${first.slug}`);
  assert.equal(await jurySvc.getPublishedWinnerForGameSlug(first.slug), null);

  await pool.query(
    `UPDATE event_result_snapshots
     SET status = 'revoked', revoked_by = $2, revoked_at = clock_timestamp(), revoke_reason = 'Sentetik zaman kontrolü'
     WHERE event_id = $1::bigint AND snapshot_number = 1`,
    [eventId, organizer.id],
  );
  await pool.query(
    `INSERT INTO event_result_snapshots(
       event_id, snapshot_number, status, results, awards, peoples_choice_summary,
       rubric_snapshot, finalized_by, publish_at, published_by, published_at
     ) VALUES (
       $1::bigint, 2, 'published', $2::jsonb, '[]'::jsonb, '[]'::jsonb,
       $3::jsonb, $4, clock_timestamp(), $4, clock_timestamp()
     )`,
    [eventId, JSON.stringify(results), JSON.stringify([{ key: 'design', name: 'Tasarım', weight: 100 }]), organizer.id],
  );

  const demoWinner = await jurySvc.getPublishedWinnerForGameSlug(first.slug);
  assert.ok(demoWinner && demoWinner.rank === 1);
  assert.equal(demoWinner.tied, true);
  assert.equal(await jurySvc.getPublishedWinnerForGameSlug(second.slug), null);
  assert.equal(await jurySvc.getLatestPublishedWinnerDestination(), `/events/${eventSlug}/results`);
});

test('correction prep/publish/schedule/revoke atomicity, voting lock, outbox dispatch, public payload sanitization, and unicode', async () => {
  const { jurySvc, votingSvc, outboxSvc } = mods;
  const s = await setupScenario();
  const orgP = principalFor(s.org, [{
    id: 'mem-org-reg',
    eventId: s.eventId,
    eventSlug: s.slug,
    eventName: 'Test',
    roleCode: 'organizer',
    status: 'active',
  }]);
  const juryAP = principalFor(s.juryA);
  const criteria = [
    { key: 'a', name: 'A', description: '', minScore: 0, maxScore: 10, weight: 60 },
    { key: 'b', name: 'B', description: '', minScore: 0, maxScore: 20, weight: 40 },
  ];

  // Item 10: lone surrogate rejected in award/rubric texts
  await assert.rejects(
    () => jurySvc.saveOrganizerRubric(orgP, s.slug, {
      criteria: [{ key: 'a', name: 'Bad\ud800Name', description: '', minScore: 0, maxScore: 10, weight: 100 }],
    }),
    (err) => err.code === 'VALIDATION_ERROR',
  );
  await assert.rejects(
    () => jurySvc.saveAwardDefinition(orgP, s.slug, {
      kind: 'special',
      label: 'Bad\ud800Award',
      gameId: s.g1.gameId,
      reason: 'Gerekçe',
    }),
    (err) => err.code === 'VALIDATION_ERROR',
  );

  await jurySvc.saveOrganizerRubric(orgP, s.slug, { criteria });
  await jurySvc.assignJuryMember(orgP, s.slug, { juryUserId: s.juryA.id, scope: 'all' });
  for (const [g, sc] of [[s.g1, { a: 9, b: 18 }], [s.g2, { a: 6, b: 12 }], [s.g3, { a: 5, b: 10 }]]) {
    await jurySvc.saveJuryEvaluation(juryAP, s.slug, g.gameId, {
      scores: sc,
      teamFeedback: 'İyi iş',
      privateNote: '',
      submit: true,
      expectedRevision: 0,
    });
  }

  // Item 3: Cannot finalize while voting window is open/active
  await votingSvc.saveVotingSettings(orgP, s.slug, {
    startsAt: new Date(Date.now() - 3600_000).toISOString(),
    endsAt: new Date(Date.now() + 3600_000).toISOString(),
  });
  await assert.rejects(
    () => jurySvc.finalizeEventResults(orgP, s.slug),
    (err) => err.code === 'CONFLICT',
  );

  // Close voting window -> now finalize succeeds
  await votingSvc.saveVotingSettings(orgP, s.slug, {
    startsAt: new Date(Date.now() - 7200_000).toISOString(),
    endsAt: new Date(Date.now() - 60_000).toISOString(),
  });
  const snap1 = await jurySvc.finalizeEventResults(orgP, s.slug);

  // Item 3: Cannot reopen or modify voting hours while finalized snapshot exists
  await assert.rejects(
    () => votingSvc.saveVotingSettings(orgP, s.slug, {
      startsAt: new Date(Date.now() - 3600_000).toISOString(),
      endsAt: new Date(Date.now() + 3600_000).toISOString(),
    }),
    (err) => err.code === 'CONFLICT',
  );

  // Revoking finalized snapshot unlocks voting settings again
  await jurySvc.revokeEventResults(orgP, s.slug, snap1.id, { reason: 'Oylama uzatılacak' });
  await votingSvc.saveVotingSettings(orgP, s.slug, {
    startsAt: new Date(Date.now() - 7200_000).toISOString(),
    endsAt: new Date(Date.now() - 10_000).toISOString(),
  });

  // Finalize & schedule future publish (Item 7)
  const snap2 = await jurySvc.finalizeEventResults(orgP, s.slug);
  const soonIso = new Date(Date.now() + 1200).toISOString();
  await jurySvc.publishEventResults(orgP, s.slug, snap2.id, { publishAt: soonIso });

  // Item 3: Voting settings locked while published snapshot exists
  await assert.rejects(
    () => votingSvc.saveVotingSettings(orgP, s.slug, {
      startsAt: new Date(Date.now() - 3600_000).toISOString(),
      endsAt: new Date(Date.now() + 3600_000).toISOString(),
    }),
    (err) => err.code === 'CONFLICT',
  );

  // Before publishAt: zero outbox emails even after dispatch!
  await outboxSvc.dispatchLocalSyntheticOutboxBatch({ eventId: s.eventId });
  const preOutbox = await pool.query(
    `SELECT count(*)::int AS cnt FROM email_outbox WHERE event_id = $1::bigint AND message_type = 'results_published'`,
    [s.eventId],
  );
  assert.equal(preOutbox.rows[0].cnt, 0);

  // Wait for DB clock to pass soonIso
  await new Promise((r) => setTimeout(r, 1800));

  // Item 7: Outbox dispatch enqueues results_published once per member
  await outboxSvc.dispatchLocalSyntheticOutboxBatch({ eventId: s.eventId });
  await outboxSvc.dispatchLocalSyntheticOutboxBatch({ eventId: s.eventId });
  const postOutbox = await pool.query(
    `SELECT count(*)::int AS cnt FROM email_outbox WHERE event_id = $1::bigint AND message_type = 'results_published'`,
    [s.eventId],
  );
  assert.ok(postOutbox.rows[0].cnt >= 3);
  const dupOutbox = await pool.query(
    `SELECT recipient_email, count(*)::int AS cnt FROM email_outbox
     WHERE event_id = $1::bigint AND message_type = 'results_published'
     GROUP BY recipient_email HAVING count(*) > 1`,
    [s.eventId],
  );
  assert.equal(dupOutbox.rowCount, 0);

  // Item 8: Public results payload must NOT expose internal IDs (snapshot.id, teamId, versionId, gameId)
  const pubRes = await jurySvc.getPublicResultsForEvent(s.slug, principalFor(s.member1));
  assert.equal(pubRes.published, true);
  assert.equal('id' in pubRes.snapshot, false);
  for (const r of pubRes.snapshot.results) {
    assert.equal('teamId' in r, false);
    assert.equal('versionId' in r, false);
    assert.equal('gameId' in r, false);
  }
  for (const a of pubRes.snapshot.awards) {
    assert.equal('gameId' in a, false);
  }
  for (const p of pubRes.snapshot.peoplesChoiceSummary) {
    assert.equal('gameId' in p, false);
  }

  // Item 2: Non-correction finalized snapshot while published exists MUST fail in DB
  await assert.rejects(() =>
    pool.query(
      `INSERT INTO event_result_snapshots(event_id, snapshot_number, status, results, awards, rubric_snapshot, finalized_by)
       VALUES ($1::bigint, 99, 'finalized', '[]'::jsonb, '[]'::jsonb, '[]'::jsonb, $2)`,
      [s.eventId, s.org.id],
    ),
  );

  // Item 2: Prepared correction keeps old snapshot published & visible!
  const prep1 = await jurySvc.correctEventResults(orgP, s.slug, snap2.id, {
    reason: 'Hazırlanan düzeltme',
    publishImmediately: false,
  });
  const afterPrep = await pool.query(
    `SELECT id::text AS id, status FROM event_result_snapshots WHERE id IN ($1::bigint, $2::bigint)`,
    [snap2.id, prep1.id],
  );
  assert.equal(afterPrep.rows.find((r) => r.id === snap2.id).status, 'published');
  assert.equal(afterPrep.rows.find((r) => r.id === prep1.id).status, 'finalized');
  assert.equal((await jurySvc.getPublicResultsForEvent(s.slug, null)).snapshot.snapshotNumber, snap2.snapshotNumber);

  // Item 2: Revoking unseen prepared correction leaves old published snapshot intact!
  await jurySvc.revokeEventResults(orgP, s.slug, prep1.id, { reason: 'İptal edildi' });
  assert.equal((await jurySvc.getPublicResultsForEvent(s.slug, null)).snapshot.snapshotNumber, snap2.snapshotNumber);
  assert.equal((await pool.query(`SELECT status FROM event_result_snapshots WHERE id = $1::bigint`, [snap2.id])).rows[0].status, 'published');

  // Item 2: Publishing a prepared correction immediately atomically supersedes old snapshot!
  const prep2 = await jurySvc.correctEventResults(orgP, s.slug, snap2.id, {
    reason: 'Yayına alınacak düzeltme',
    publishImmediately: false,
  });
  await jurySvc.publishEventResults(orgP, s.slug, prep2.id, {});
  const afterPub2 = await pool.query(
    `SELECT id::text AS id, status FROM event_result_snapshots WHERE id IN ($1::bigint, $2::bigint)`,
    [snap2.id, prep2.id],
  );
  assert.equal(afterPub2.rows.find((r) => r.id === snap2.id).status, 'superseded');
  assert.equal(afterPub2.rows.find((r) => r.id === prep2.id).status, 'published');

  // Item 2: Future-scheduled correction shows old until publish_at, then new!
  const prep3 = await jurySvc.correctEventResults(orgP, s.slug, prep2.id, {
    reason: 'İleri tarihli düzeltme',
    publishImmediately: false,
  });
  const futureCorr = new Date(Date.now() + 1400).toISOString();
  await jurySvc.publishEventResults(orgP, s.slug, prep3.id, { publishAt: futureCorr });
  const beforeSwitch = await jurySvc.getPublicResultsForEvent(s.slug, null);
  assert.equal(beforeSwitch.snapshot.snapshotNumber, prep2.snapshotNumber);

  // Direct SQL cannot revoke visible old snapshot while future correction is pending
  await assert.rejects(() =>
    pool.query(
      `UPDATE event_result_snapshots SET status = 'revoked', revoked_at = clock_timestamp(), revoke_reason = 'Yasak' WHERE id = $1::bigint`,
      [prep2.id],
    ),
  );

  // Wait for DB clock to reach futureCorr -> now prep3 is visible!
  await new Promise((r) => setTimeout(r, 1900));
  const afterSwitch = await jurySvc.getPublicResultsForEvent(s.slug, null);
  assert.equal(afterSwitch.snapshot.snapshotNumber, prep3.snapshotNumber);

  // Item 2: Visible published snapshot cannot be revoked via service OR direct SQL
  await assert.rejects(
    () => jurySvc.revokeEventResults(orgP, s.slug, prep3.id, { reason: 'Olmamalı' }),
    (err) => err.code === 'CONFLICT',
  );
  await assert.rejects(() =>
    pool.query(
      `UPDATE event_result_snapshots SET status = 'revoked', revoked_at = clock_timestamp(), revoke_reason = 'Yasak' WHERE id = $1::bigint`,
      [prep3.id],
    ),
  );
});

test('draft event visibility guard hides event name from non-members', async () => {
  const { jurySvc, votingSvc } = mods;
  const slug = `draft-vis-${randomUUID().slice(0, 8)}`;
  const secretName = `Gizli Taslak Etkinlik ${slug}`;
  const ev = await pool.query(
    `INSERT INTO events(slug, name, event_year, event_date, location, description, status)
     VALUES ($1, $2, 2026, CURRENT_DATE, 'Test', 'Gizli', 'draft')
     RETURNING id::text AS id`,
    [slug, secretName],
  );
  const member = await makeUser('dmem', 'Üye');
  const outsider = await makeUser('dout', 'Yabancı');
  await addRole(ev.rows[0].id, member.id, 'participant');

  assert.equal(await jurySvc.getPublicResultsForEvent(slug, null), null);
  assert.equal(await jurySvc.getPublicResultsForEvent(slug, principalFor(outsider)), null);
  assert.ok(await jurySvc.getPublicResultsForEvent(slug, principalFor(member)));

  assert.equal(await votingSvc.getPublicVotingPageData(slug, null), null);
  assert.equal(await votingSvc.getPublicVotingPageData(slug, principalFor(outsider)), null);
  assert.ok(await votingSvc.getPublicVotingPageData(slug, principalFor(member)));

  // Non-public published event: hidden from outsiders, accessible to active members
  await pool.query(
    `UPDATE events SET status = 'published', settings = jsonb_set(settings, '{visibility,public}', 'false'::jsonb) WHERE id = $1::bigint`,
    [ev.rows[0].id],
  );
  assert.equal(await jurySvc.getPublicResultsForEvent(slug, null), null);
  assert.equal(await jurySvc.getPublicResultsForEvent(slug, principalFor(outsider)), null);
  assert.ok(await jurySvc.getPublicResultsForEvent(slug, principalFor(member)));
});

test.after(async () => {
  await pool.end().catch(() => undefined);
  await mods.closePool().catch(() => undefined);
});
