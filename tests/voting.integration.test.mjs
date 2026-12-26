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
      votingSvc: require(join(root, 'src/lib/voting/voting-service.ts')),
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

async function makeUser(prefix) {
  const id = `${prefix}-${randomUUID().slice(0, 8)}`;
  const email = `${id}@example.test`;
  await pool.query(`INSERT INTO "user"(id, name, email, "emailVerified") VALUES ($1, $1, $2, true)`, [id, email]);
  await pool.query(`INSERT INTO user_profiles(user_id, display_name, account_status) VALUES ($1, $1, 'active')`, [id]);
  return { id, email, name: id };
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

async function setupVotingEvent() {
  const slug = `vote-test-${randomUUID().slice(0, 8)}`;
  const ev = await pool.query(
    `INSERT INTO events(slug, name, event_year, event_date, location, description, status)
     VALUES ($1, $2, 2026, CURRENT_DATE, 'Test', 'Sentetik', 'published')
     RETURNING id::text AS id`,
    [slug, `Oylama Testi ${slug}`],
  );
  const eventId = ev.rows[0].id;
  const org = await makeUser('vorg');
  const owner1 = await makeUser('vown1');
  const voter = await makeUser('vvoter');
  const voter2 = await makeUser('vvoter2');

  await pool.query(`INSERT INTO event_memberships(event_id, user_id, role_code, status) VALUES ($1::bigint, $2, 'organizer', 'active')`, [eventId, org.id]);
  await pool.query(`INSERT INTO event_memberships(event_id, user_id, role_code, status) VALUES ($1::bigint, $2, 'participant', 'active')`, [eventId, owner1.id]);

  const t1 = await pool.query(`INSERT INTO event_teams(event_id, generation, name, created_by) VALUES ($1::bigint, 1, 'Takım 1', $2) RETURNING id::text AS id`, [eventId, org.id]);
  await pool.query(`INSERT INTO event_team_memberships(event_id, team_id, user_id, role_type) VALUES ($1::bigint, $2::bigint, $3, 'programmer')`, [eventId, t1.rows[0].id, owner1.id]);

  const makeGame = async (title, teamId, published, isDemo = false) => {
    const g = await pool.query(
      `INSERT INTO event_games(event_id, team_id, slug, is_demo) VALUES ($1::bigint, $2::bigint, $3, $4) RETURNING id::text AS id`,
      [eventId, isDemo ? null : teamId, `vg-${randomUUID().slice(0, 8)}`, isDemo],
    );
    const v = await pool.query(
      `INSERT INTO event_game_versions(event_id, game_id, version_number, submitted_by, submission_key, snapshot)
       VALUES ($1::bigint, $2::bigint, 1, $3, $4, $5::jsonb) RETURNING id::text AS id`,
      [eventId, g.rows[0].id, owner1.id, `vote-key-${randomUUID().slice(0, 8)}`, JSON.stringify({ title })],
    );
    if (published) {
      await pool.query(`UPDATE event_games SET published_version_id = $2::bigint, published_at = clock_timestamp() WHERE id = $1::bigint`, [g.rows[0].id, v.rows[0].id]);
    }
    return g.rows[0].id;
  };

  const g1 = await makeGame('Oyun 1', t1.rows[0].id, true);
  const g2 = await makeGame('Oyun 2', null, true);
  const gUnpub = await makeGame('Taslak Oyun', null, false);
  const gDemo = await makeGame('Demo Oyun', null, true, true);

  return { eventId, slug, org, owner1, voter, voter2, g1, g2, gUnpub, gDemo };
}

test('AC-24 voting windows, own-team block, 20 concurrent votes, move, invalidate, and privacy', async () => {
  const { votingSvc } = mods;
  const s = await setupVotingEvent();
  const orgP = principalFor(s.org);
  const voterP = principalFor(s.voter);
  const ownerP = principalFor(s.owner1);
  const hdrs = new Headers({ 'x-forwarded-for': '203.0.113.10' });

  // Not configured -> rejected
  await assert.rejects(() => votingSvc.castOrMoveVote(voterP, s.slug, { gameId: s.g1 }, hdrs), (e) => e.code === 'CONFLICT');

  // Future window -> rejected
  await votingSvc.saveVotingSettings(orgP, s.slug, {
    startsAt: new Date(Date.now() + 3600_000).toISOString(),
    endsAt: new Date(Date.now() + 7200_000).toISOString(),
  });
  await assert.rejects(() => votingSvc.castOrMoveVote(voterP, s.slug, { gameId: s.g1 }, hdrs), (e) => e.code === 'CONFLICT');

  // Ended window -> rejected
  await votingSvc.saveVotingSettings(orgP, s.slug, {
    startsAt: new Date(Date.now() - 7200_000).toISOString(),
    endsAt: new Date(Date.now() - 3600_000).toISOString(),
  });
  await assert.rejects(() => votingSvc.castOrMoveVote(voterP, s.slug, { gameId: s.g1 }, hdrs), (e) => e.code === 'CONFLICT');

  // Open window!
  await votingSvc.saveVotingSettings(orgP, s.slug, {
    startsAt: new Date(Date.now() - 600_000).toISOString(),
    endsAt: new Date(Date.now() + 3600_000).toISOString(),
  });

  // Unpublished & demo games rejected
  await assert.rejects(() => votingSvc.castOrMoveVote(voterP, s.slug, { gameId: s.gUnpub }, hdrs), (e) => e.code === 'NOT_FOUND');
  await assert.rejects(() => votingSvc.castOrMoveVote(voterP, s.slug, { gameId: s.gDemo }, hdrs), (e) => e.code === 'NOT_FOUND');

  // Own team rejected
  await assert.rejects(() => votingSvc.castOrMoveVote(ownerP, s.slug, { gameId: s.g1 }, hdrs), (e) => e.code === 'FORBIDDEN');

  // AC-24: 20 concurrent vote requests from same user -> EXACTLY 1 valid vote row!
  const results = await Promise.all(
    Array.from({ length: 20 }, (_, i) =>
      votingSvc.castOrMoveVote(voterP, s.slug, { gameId: i % 2 === 0 ? s.g1 : s.g2 }, hdrs),
    ),
  );
  assert.equal(results.length, 20);
  const countRes = await pool.query(
    `SELECT count(*)::int AS cnt FROM event_public_votes WHERE event_id = $1::bigint AND voter_user_id = $2 AND status = 'valid'`,
    [s.eventId, s.voter.id],
  );
  assert.equal(countRes.rows[0].cnt, 1);

  // Verify raw IP is NOT stored in DB, only 64-char hex HMAC
  const ipRow = await pool.query(
    `SELECT ip_hmac, ip_hmac_expires_at FROM event_public_votes WHERE event_id = $1::bigint AND voter_user_id = $2`,
    [s.eventId, s.voter.id],
  );
  assert.match(ipRow.rows[0].ip_hmac, /^[a-f0-9]{64}$/);
  assert.ok(!ipRow.rows[0].ip_hmac.includes('203.0.113.10'));
  assert.ok(ipRow.rows[0].ip_hmac_expires_at);

  // Repeat vote for g1 is harmless & idempotent
  await votingSvc.castOrMoveVote(voterP, s.slug, { gameId: s.g1 }, hdrs);
  const repeat = await votingSvc.castOrMoveVote(voterP, s.slug, { gameId: s.g1 }, hdrs);
  assert.equal(repeat.repeated, true);

  // Privacy before publish: vote counts hidden from public/participant!
  const pubBefore = await votingSvc.getPublicVotingPageData(s.slug, voterP);
  assert.equal(pubBefore.resultsPublished, false);
  for (const g of pubBefore.games) {
    assert.equal(g.voteCount, null);
  }
  assert.ok(!JSON.stringify(pubBefore).includes(s.voter2.id));

  // Unpublish g1 -> not counted in organizer valid list, voter can move to g2!
  await pool.query(`UPDATE event_games SET published_version_id = NULL, published_at = NULL WHERE id = $1::bigint`, [s.g1]);
  const orgOverviewUnpub = await votingSvc.getOrganizerVotingOverview(orgP, s.slug);
  assert.ok(!orgOverviewUnpub.games.some((g) => g.gameId === s.g1));
  const moved = await votingSvc.castOrMoveVote(voterP, s.slug, { gameId: s.g2 }, hdrs);
  assert.equal(moved.moved, true);

  // Invalidate suspicious vote -> row preserved, delete blocked by SQL trigger!
  const voteId = moved.voteId;
  await votingSvc.invalidatePublicVote(orgP, s.slug, voteId, { reason: 'Şüpheli tekrarlı davranış' });
  await assert.rejects(() => pool.query(`DELETE FROM event_public_votes WHERE id = $1::bigint`, [voteId]));
  const afterInv = await votingSvc.getOrganizerVotingOverview(orgP, s.slug);
  assert.equal(afterInv.games.find((g) => g.gameId === s.g2)?.voteCount, 0);
  const invRow = afterInv.votes.find((v) => v.id === voteId);
  assert.equal(invRow.status, 'invalidated');
  assert.equal(invRow.invalidatedReason, 'Şüpheli tekrarlı davranış');

  // Item 4: Invalidated voter CANNOT vote again until organizer reinstates with reason!
  await assert.rejects(
    () => votingSvc.castOrMoveVote(voterP, s.slug, { gameId: s.g2 }, hdrs),
    (e) => e.code === 'FORBIDDEN',
  );
  // Direct SQL insert also blocked while voter is barred
  await assert.rejects(() =>
    pool.query(
      `INSERT INTO event_public_votes(event_id, voter_user_id, game_id, status) VALUES ($1::bigint, $2, $3::bigint, 'valid')`,
      [s.eventId, s.voter.id, s.g2],
    ),
  );
  // Item 10: lone surrogate rejected in invalidate/reinstate reasons
  await assert.rejects(
    () => votingSvc.reinstateVoterRight(orgP, s.slug, voteId, { reason: 'Bad\ud800reason' }),
    (e) => e.code === 'VALIDATION_ERROR',
  );
  // Organizer reinstates voter with reason -> history logs 'reinstated', voter can vote again!
  await votingSvc.reinstateVoterRight(orgP, s.slug, voteId, { reason: 'Hatalı inceleme, hak iade edildi' });
  const histRes = await pool.query(
    `SELECT action, reason FROM event_public_vote_history WHERE vote_id = $1::bigint ORDER BY id DESC LIMIT 1`,
    [voteId],
  );
  assert.equal(histRes.rows[0].action, 'reinstated');
  assert.equal(histRes.rows[0].reason, 'Hatalı inceleme, hak iade edildi');
  const revote = await votingSvc.castOrMoveVote(voterP, s.slug, { gameId: s.g2 }, hdrs);
  assert.equal(revote.voted, true);
  assert.notEqual(revote.voteId, voteId);
  // Old invalidated vote stays immutable
  const oldVoteCheck = await pool.query(`SELECT status FROM event_public_votes WHERE id = $1::bigint`, [voteId]);
  assert.equal(oldVoteCheck.rows[0].status, 'invalidated');
});

test.after(async () => {
  await pool.end().catch(() => undefined);
  await mods.closePool().catch(() => undefined);
});
