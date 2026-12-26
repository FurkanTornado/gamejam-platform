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
const parsedUrl = new URL(connectionString);
assert.equal(parsedUrl.hostname, '127.0.0.1');
assert.equal(parsedUrl.pathname, '/gamejam_g03_integration');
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
      announcements: require(join(root, 'src/lib/announcements/announcement-service.ts')),
      types: require(join(root, 'src/lib/announcements/announcement-types.ts')),
      merge: require(join(root, 'src/lib/forms/conflict-merge.ts')),
      toJsonErrorResponse: require(join(root, 'src/lib/errors/http-error.ts')).toJsonErrorResponse,
      closePool: () => require(join(root, 'src/lib/db/pool.ts')).getDatabasePool().end(),
    };
  } finally {
    Module._resolveFilename = resolve;
    if (previous) Module._extensions['.ts'] = previous;
    else delete Module._extensions['.ts'];
  }
}

test('W05 announcements: role targeting, DB time visibility, revocation, read ownership, concurrent dispatch, reminders', async (t) => {
  const services = loadServices();
  const pool = new Pool({ connectionString, max: 12 });
  const run = `ann-${Date.now().toString(36)}`;
  const users = [];
  const emails = [];
  const queueEvents = [];
  const slugA = `ann-ev-a-${run}`;
  const slugB = `ann-ev-b-${run}`;
  const evARes = await pool.query(
    `INSERT INTO events (slug, name, event_year, description, event_date, status)
     VALUES ($1, $2, 2026, 'Synthetic event A', '2026-11-09', 'published')
     RETURNING id::text AS id`,
    [slugA, `Sentetik A ${run}`],
  );
  const eventA = evARes.rows[0].id;
  const evBRes = await pool.query(
    `INSERT INTO events (slug, name, event_year, description, event_date, status)
     VALUES ($1, $2, 2026, 'Synthetic event B', '2026-11-10', 'published')
     RETURNING id::text AS id`,
    [slugB, `Sentetik B ${run}`],
  );
  const eventB = evBRes.rows[0].id;

  async function addUser(label) {
    const id = `${label}-${run}`;
    const email = `${label}.${run}@synthetic.test`;
    users.push(id);
    emails.push(email);
    await pool.query(
      `INSERT INTO "user" ("id", "name", "email", "emailVerified") VALUES ($1, $2, $3, true)`,
      [id, `Sentetik ${label}`, email],
    );
    await pool.query(
      `INSERT INTO user_profiles (user_id, display_name, account_status) VALUES ($1, $2, 'active')`,
      [id, `Sentetik ${label}`],
    );
    return {
      userId: id,
      email,
      name: `Sentetik ${label}`,
      displayName: `Sentetik ${label}`,
      accountStatus: 'active',
      sessionId: `sess-${id}`,
      globalRoles: [],
      eventMemberships: [],
    };
  }

  async function addRole(user, eventId, eventSlug, roleCode) {
    await pool.query(
      `INSERT INTO event_memberships (event_id, user_id, role_code, assigned_by)
       VALUES ($1::bigint, $2, $3, $4)`,
      [eventId, user.userId, roleCode, users[0]],
    );
    user.eventMemberships.push({
      id: `${eventId}-${user.userId}-${roleCode}`,
      eventId,
      eventSlug,
      eventName: eventSlug,
      roleCode,
      status: 'active',
    });
  }

  async function expectStatus(fn, expected, msg) {
    let err;
    try {
      await fn();
    } catch (caught) {
      err = caught;
    }
    assert.ok(err, msg || `expected status ${expected}`);
    assert.equal(services.toJsonErrorResponse(err).status, expected, `${msg}: ${err.message}`);
    return err;
  }

  const org = await addUser('org');
  await addRole(org, eventA, slugA, 'organizer');
  const orgB = await addUser('orgb');
  await addRole(orgB, eventB, slugB, 'organizer');
  const participant = await addUser('part');
  await addRole(participant, eventA, slugA, 'participant');
  const instructor = await addUser('inst');
  await addRole(instructor, eventA, slugA, 'instructor');
  const assistant = await addUser('asst');
  await addRole(assistant, eventA, slugA, 'assistant');
  const jury = await addUser('jury');
  await addRole(jury, eventA, slugA, 'jury');
  const outsider = await addUser('out');

  t.after(async () => {
    try {
      await pool.query(`DELETE FROM event_action_rate_limits WHERE event_id IN ($1::bigint, $2::bigint)`, [eventA, eventB]);
      await pool.query(`UPDATE events SET status = 'draft' WHERE id = ANY($1::bigint[])`, [queueEvents]);
      await pool.query(`DELETE FROM synthetic_local_mailbox_messages WHERE recipient_email = ANY($1::text[])`, [emails]);
      await pool.query(`DELETE FROM email_outbox WHERE recipient_email = ANY($1::text[])`, [emails]);
      await pool.query(`DELETE FROM event_announcement_reads WHERE event_id IN ($1::bigint, $2::bigint)`, [eventA, eventB]);
      await pool.query(`DELETE FROM event_reminder_settings WHERE event_id IN ($1::bigint, $2::bigint)`, [eventA, eventB]);
      await pool.query(`DELETE FROM event_memberships WHERE user_id = ANY($1::text[])`, [users]);
      await pool.query(`DELETE FROM audit_logs WHERE actor_user_id = ANY($1::text[])`, [users]);
      // Hide synthetic events so they never affect visitor/archive tests (history tables stay immutable).
      await pool.query(
        `UPDATE events SET status = 'draft', settings = jsonb_set(settings, '{visibility,public}', 'false'::jsonb)
         WHERE id IN ($1::bigint, $2::bigint)`,
        [eventA, eventB],
      );
    } finally {
      await pool.end();
      await services.closePool();
    }
  });

  // 1. Authorization matrix
  await expectStatus(() => services.announcements.createAnnouncement(participant, slugA, {
    title: 'Yetkisiz', body: 'Deneme', targetRoles: ['participant'], mode: 'published',
  }), 403, 'participant cannot create announcement');
  await expectStatus(() => services.announcements.createAnnouncement(orgB, slugA, {
    title: 'Başka etkinlik', body: 'Deneme', targetRoles: ['participant'], mode: 'published',
  }), 403, 'organizer of event B cannot create announcement in event A');
  await expectStatus(() => services.announcements.getMemberAnnouncements(outsider, slugA), 404,
    'non-member gets 404 on announcements');

  // 2. Role targeting + published immutability
  const instAnn = await services.announcements.createAnnouncement(org, slugA, {
    title: 'Eğitmen duyurusu',
    body: 'Yalnız eğitmen ve yardımcı görür.',
    targetRoles: ['instructor', 'assistant'],
    mode: 'published',
  });
  assert.equal((await services.announcements.getMemberAnnouncements(instructor, slugA)).items.some((i) => i.id === instAnn.id), true);
  assert.equal((await services.announcements.getMemberAnnouncements(assistant, slugA)).items.some((i) => i.id === instAnn.id), true);
  assert.equal((await services.announcements.getMemberAnnouncements(participant, slugA)).items.some((i) => i.id === instAnn.id), false);
  assert.equal((await services.announcements.getMemberAnnouncements(jury, slugA)).items.some((i) => i.id === instAnn.id), false);

  // Published text cannot be changed (service + SQL trigger!)
  await expectStatus(() => services.announcements.updateUnpublishedAnnouncement(org, slugA, instAnn.id, {
    revision: 1, title: 'Değişti', body: 'Değişti', targetRoles: ['instructor'], mode: 'published',
  }), 409, 'published announcement text cannot be updated');

  const sqlMutate = await pool
    .query(`UPDATE event_announcements SET title = 'SQL bypass' WHERE id = $1::bigint`, [instAnn.id])
    .then(() => null, (e) => e);
  assert.ok(sqlMutate, 'SQL trigger must block modifying published announcement text');

  // 3. Scheduled visibility strictly uses DB time (before -> hidden, after -> visible)
  const futureAnn = await services.announcements.createAnnouncement(org, slugA, {
    title: 'Gelecek duyuru',
    body: 'Henüz görünmemeli.',
    targetRoles: ['participant'],
    mode: 'scheduled',
    scheduledFor: '2999-05-10T14:30',
  });
  assert.equal((await services.announcements.getMemberAnnouncements(participant, slugA)).items.some((i) => i.id === futureAnn.id), false,
    'future scheduled announcement must not appear before DB time');

  // Optimistic locking conflict (409)
  await services.announcements.updateUnpublishedAnnouncement(org, slugA, futureAnn.id, {
    revision: 1, title: 'Gelecek duyuru v2', body: 'Güncellendi', targetRoles: ['participant'], mode: 'scheduled', scheduledFor: '2999-05-10T15:00',
  });
  await expectStatus(() => services.announcements.updateUnpublishedAnnouncement(org, slugA, futureAnn.id, {
    revision: 1, title: 'Eski ekran', body: 'Çakışma', targetRoles: ['participant'], mode: 'draft',
  }), 409, 'stale revision returns 409');

  // Move scheduled_for to past in DB to simulate time passing without sleep
  await pool.query(`UPDATE event_announcements SET scheduled_for = clock_timestamp() - interval '1 minute' WHERE id = $1::bigint`, [futureAnn.id]);
  assert.equal((await services.announcements.getMemberAnnouncements(participant, slugA)).items.some((i) => i.id === futureAnn.id), true,
    'scheduled announcement becomes visible once DB time arrives');

  // 4. Read receipt ownership: member cannot mark an announcement not targeted to them
  await expectStatus(() => services.announcements.markAnnouncementRead(participant, slugA, instAnn.id), 404,
    'member cannot mark untargeted announcement read');
  await services.announcements.markAnnouncementRead(participant, slugA, futureAnn.id);
  const partView = await services.announcements.getMemberAnnouncements(participant, slugA);
  assert.equal(partView.items.find((i) => i.id === futureAnn.id)?.isRead, true);
  assert.equal(partView.unreadCount, 0);

  // 5. Concurrent dispatch produces exactly ONE outbox email per recipient per announcement
  const [d1, d2] = await Promise.all([
    services.announcements.dispatchEventNotificationsAsOrganizer(org, slugA),
    services.announcements.dispatchEventNotificationsAsOrganizer(org, slugA),
  ]);
  assert.ok(d1.outbox.sent + d2.outbox.sent >= 1);
  const outboxCount = await pool.query(
    `SELECT count(*)::int AS n FROM email_outbox WHERE event_id = $1::bigint AND deduplication_key = $2`,
    [eventA, `announcement:${eventA}:${instAnn.id}:${instructor.userId}`],
  );
  assert.equal(outboxCount.rows[0].n, 1, 'concurrent dispatch must never create duplicate outbox rows');

  // No email leaked to member view
  assert.equal(JSON.stringify(partView).includes(org.email), false, 'member view must not expose organizer email');

  // 6. Withdraw with reason removes announcement from member view and keeps immutable history
  await expectStatus(() => services.announcements.withdrawPublishedAnnouncement(org, slugA, futureAnn.id, {
    revision: 2, reason: '   ',
  }), 400, 'withdraw requires non-empty reason');
  await services.announcements.withdrawPublishedAnnouncement(org, slugA, futureAnn.id, {
    revision: 2, reason: 'Tarih güncelleneceği için geri çekildi.',
  });
  assert.equal((await services.announcements.getMemberAnnouncements(participant, slugA)).items.some((i) => i.id === futureAnn.id), false,
    'withdrawn announcement disappears from member view');
  const histDel = await pool.query(`DELETE FROM event_announcement_history WHERE event_id = $1::bigint`, [eventA]).then(() => null, (e) => e);
  assert.ok(histDel, 'announcement history is SQL-immutable');

  // 7. Revoked membership immediately loses access on next request
  await pool.query(
    `UPDATE event_memberships SET status = 'revoked', revoked_at = clock_timestamp()
     WHERE event_id = $1::bigint AND user_id = $2`,
    [eventA, instructor.userId],
  );
  await expectStatus(() => services.announcements.getMemberAnnouncements(instructor, slugA), 404,
    'revoked member immediately loses announcement access');

  // 8. Reminder template validation & safe single-pass substitution
  await expectStatus(() => services.announcements.updateReminderSetting(org, slugA, {
    reminderType: 'training_start',
    enabled: true,
    leadMinutes: 120,
    subjectTemplate: 'Merhaba {yasak_alan}',
    bodyTemplate: 'İçerik',
    revision: 0,
  }), 400, 'unknown reminder template placeholder must be rejected');

  const rendered = services.types.renderReminderTemplate('{etkinlik} — {tarih}', {
    etkinlik: '{tarih}',
    tarih: '2026-10-17',
  });
  assert.equal(rendered, '{tarih} — 2026-10-17', 'template renderer must perform single-pass replacement');

  // Invalid IDs / malformed inputs return 400, never 500
  await expectStatus(() => services.announcements.markAnnouncementRead(participant, slugA, 'abc'), 400, 'invalid announcement id returns 400');
  await expectStatus(() => services.announcements.createAnnouncement(org, slugA, {
    title: 'Kötü tarih', body: 'Deneme', targetRoles: ['participant'], mode: 'scheduled', scheduledFor: '2026-02-31T10:00',
  }), 400, 'invalid calendar date returns 400');

  async function makeQueueEvent(label, count) {
    const slug = `ann-q-${label}-${run}`;
    const eventId = (await pool.query(
      `INSERT INTO events (slug, name, event_year, description, event_date, status)
       VALUES ($1, $2, 2026, 'Synthetic queue event', '2026-11-11', 'published') RETURNING id::text AS id`,
      [slug, `Kuyruk ${label} ${run}`],
    )).rows[0].id;
    queueEvents.push(eventId);
    const organizer = await addUser(`q${label}org`);
    await addRole(organizer, eventId, slug, 'organizer');
    const members = [];
    for (let i = 0; i < count; i += 1) {
      const member = await addUser(`q${label}m${i}`);
      await addRole(member, eventId, slug, 'participant');
      members.push(member);
    }
    const publish = () => services.announcements.createAnnouncement(organizer, slug, {
      title: 'Kuyruk duyurusu', body: 'Sentetik metin', targetRoles: ['participant'], mode: 'published',
    });
    const dispatch = () => services.announcements.dispatchEventNotificationsAsOrganizer(organizer, slug);
    const statuses = async () => Object.fromEntries((await pool.query(
      `SELECT status, count(*)::int AS n FROM email_outbox WHERE event_id = $1::bigint GROUP BY status`,
      [eventId],
    )).rows.map((r) => [r.status, r.n]));
    return { slug, eventId, organizer, members, publish, dispatch, statuses };
  }

  await t.test('withdrawn announcement cancels every unsent message', async () => {
    const q = await makeQueueEvent('w', 49);
    const ann = await q.publish();
    assert.equal((await q.dispatch()).outbox.sent, 20);
    const second = await q.dispatch();
    assert.equal(second.outbox.sent, 20);
    const withdrawn = await services.announcements.withdrawPublishedAnnouncement(q.organizer, q.slug, ann.id, {
      revision: 1, reason: 'Sentetik geri çekme',
    });
    assert.equal(withdrawn.cancelledMessages, 9);
    assert.deepEqual(await q.statuses(), { sent: 40, cancelled: 9 }, 'cancelled at the moment of withdrawal');
    assert.equal((await q.dispatch()).outbox.sent, 0, 'nothing may be sent after withdrawal');
    assert.deepEqual(await q.statuses(), { sent: 40, cancelled: 9 });
    assert.equal(second.remaining, 9, 'dispatch reports how many messages still wait');
  });

  await t.test('queued messages for revoked or suspended people are not sent', async () => {
    const q = await makeQueueEvent('r', 23);
    await q.publish();
    assert.equal((await q.dispatch()).outbox.sent, 20);
    const waiting = (await pool.query(
      `SELECT recipient_email FROM email_outbox WHERE event_id = $1::bigint AND status = 'pending' ORDER BY id`,
      [q.eventId],
    )).rows.map((r) => q.members.find((m) => m.email === r.recipient_email));
    await pool.query(
      `UPDATE event_memberships SET status = 'revoked', revoked_at = clock_timestamp()
       WHERE event_id = $1::bigint AND user_id = $2`, [q.eventId, waiting[0].userId]);
    await pool.query(`UPDATE user_profiles SET account_status = 'inactive', deactivated_at = clock_timestamp() WHERE user_id = $1`, [waiting[1].userId]);
    assert.equal((await q.dispatch()).outbox.sent, 1);
    assert.deepEqual(await q.statuses(), { sent: 21, cancelled: 2 });
  });

  await t.test('queued reminder is not sent after membership ends', async () => {
    const q = await makeQueueEvent('t', 22);
    await pool.query(
      `INSERT INTO training_sessions (event_id, title, starts_at, location, planned_minutes, created_by)
       VALUES ($1::bigint, 'Sentetik', clock_timestamp() + interval '30 minutes', 'Salon', 60, $2)`,
      [q.eventId, q.organizer.userId]);
    await services.announcements.updateReminderSetting(q.organizer, q.slug, {
      reminderType: 'training_start', enabled: true, leadMinutes: 120,
      subjectTemplate: '{etkinlik}', bodyTemplate: '{baslik}', revision: 0,
    });
    assert.equal((await q.dispatch()).outbox.sent, 20);
    await pool.query(
      `UPDATE event_memberships SET status = 'revoked', revoked_at = clock_timestamp()
       WHERE event_id = $1::bigint AND role_code = 'participant'`, [q.eventId]);
    assert.equal((await q.dispatch()).outbox.sent, 0);
    assert.deepEqual(await q.statuses(), { sent: 20, cancelled: 2 });
  });

  await t.test('concurrent dispatch and withdrawal leave nothing to send', async () => {
    const q = await makeQueueEvent('c', 45);
    const ann = await q.publish();
    await q.dispatch();
    await Promise.all([
      q.dispatch(),
      services.announcements.withdrawPublishedAnnouncement(q.organizer, q.slug, ann.id, {
        revision: 1, reason: 'Sentetik eş zamanlı geri çekme',
      }),
      q.dispatch(),
    ]);
    assert.equal((await q.dispatch()).outbox.sent, 0);
    const counts = await q.statuses();
    assert.equal(counts.pending ?? 0, 0);
    assert.equal(counts.sent + counts.cancelled, 45);
  });

  await t.test('conflict merge keeps only the fields this editor changed', () => {
    const base = { title: 'A', body: 'B', roles: ['participant'] };
    const mine = { title: 'A', body: 'Benim metnim', roles: ['participant'] };
    const current = { title: 'Onların başlığı', body: 'B', roles: ['jury'] };
    assert.deepEqual(services.merge.mergeDraft(base, mine, current),
      { title: 'Onların başlığı', body: 'Benim metnim', roles: ['jury'] });
    assert.deepEqual(services.merge.differingFields(mine, current), ['title', 'body', 'roles']);
  });
});
