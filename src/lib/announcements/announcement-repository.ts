import type { Pool, PoolClient } from 'pg';
import type { EventRoleCode } from '@/lib/auth/roles';
import { enqueueOutboxEmail } from '@/lib/applications/outbox-repository';
import {
  DEFAULT_REMINDER_TEMPLATES,
  REMINDER_TYPES,
  REMINDER_TYPE_LABELS,
  formatIstanbulDateTime,
  renderReminderTemplate,
  type AnnouncementStatus,
  type MemberAnnouncementItem,
  type OrganizerAnnouncementRecord,
  type ReminderSettingRecord,
  type ReminderType,
} from './announcement-types';

type Db = Pick<Pool, 'query'> | Pick<PoolClient, 'query'>;

export async function listOrganizerAnnouncements(
  db: Db,
  eventId: string,
): Promise<OrganizerAnnouncementRecord[]> {
  const result = await db.query<{
    id: string;
    title: string;
    body: string;
    targetRoles: EventRoleCode[];
    status: AnnouncementStatus;
    effectiveStatus: AnnouncementStatus;
    scheduledFor: string | null;
    publishedAt: string | null;
    withdrawnAt: string | null;
    withdrawReason: string;
    cancelledAt: string | null;
    revision: number;
    createdByName: string;
    createdAt: string;
    updatedAt: string;
    readCount: number;
    history: OrganizerAnnouncementRecord['history'];
  }>(
    `SELECT
       a.id::text AS id,
       a.title,
       a.body,
       a.target_roles AS "targetRoles",
       a.status,
       CASE
         WHEN a.status = 'scheduled' AND a.scheduled_for <= clock_timestamp() THEN 'published'
         ELSE a.status
       END AS "effectiveStatus",
       a.scheduled_for::text AS "scheduledFor",
       COALESCE(a.published_at, CASE WHEN a.status = 'scheduled' AND a.scheduled_for <= clock_timestamp() THEN a.scheduled_for ELSE NULL END)::text AS "publishedAt",
       a.withdrawn_at::text AS "withdrawnAt",
       a.withdraw_reason AS "withdrawReason",
       a.cancelled_at::text AS "cancelledAt",
       a.revision,
       u.name AS "createdByName",
       a.created_at::text AS "createdAt",
       a.updated_at::text AS "updatedAt",
       (SELECT count(*)::int FROM event_announcement_reads r WHERE r.event_id = a.event_id AND r.announcement_id = a.id) AS "readCount",
       COALESCE(
         (SELECT json_agg(
            json_build_object(
              'id', h.id::text,
              'action', h.action,
              'actorName', hu.name,
              'reason', h.reason,
              'cancelledMessages', (h.after_data ->> 'cancelledMessages')::int,
              'createdAt', h.created_at::text
            ) ORDER BY h.created_at DESC, h.id DESC
          )
          FROM event_announcement_history h
          JOIN "user" hu ON hu.id = h.actor_user_id
          WHERE h.event_id = a.event_id AND h.announcement_id = a.id),
         '[]'::json
       ) AS history
     FROM event_announcements a
     JOIN "user" u ON u.id = a.created_by
     WHERE a.event_id = $1::bigint
     ORDER BY a.created_at DESC, a.id DESC`,
    [eventId],
  );
  return result.rows;
}

/** Cancels every not-yet-sent message of one announcement. Caller holds the events row lock. */
export async function cancelAnnouncementOutbox(
  client: PoolClient,
  eventId: string,
  announcementId: string,
): Promise<number> {
  const result = await client.query(
    `UPDATE email_outbox
     SET status = 'cancelled', last_error = 'Duyuru geri çekildi.', updated_at = CURRENT_TIMESTAMP
     WHERE event_id = $1::bigint
       AND message_type = 'event_announcement'
       AND status IN ('pending', 'retry_scheduled')
       AND deduplication_key LIKE $2`,
    [eventId, `announcement:${eventId}:${announcementId}:%`],
  );
  return result.rowCount ?? 0;
}

/**
 * Run right before delivery: queued announcements and reminders are cancelled when the
 * recipient's account or membership ended, or the reason for the message no longer exists.
 */
export async function cancelIneligibleOutboxRows(client: PoolClient, eventId: string | null): Promise<void> {
  await client.query(
    `UPDATE email_outbox o
     SET status = 'cancelled',
         last_error = 'Alıcı veya ileti artık uygun değil.',
         updated_at = CURRENT_TIMESTAMP
     WHERE o.status IN ('pending', 'retry_scheduled')
       AND ($1::bigint IS NULL OR o.event_id = $1::bigint)
       AND (o.message_type = 'event_announcement' OR starts_with(o.message_type, 'reminder_'))
       AND NOT (
         EXISTS (
           SELECT 1 FROM user_profiles p
           WHERE p.user_id = o.recipient_user_id AND p.account_status = 'active'
         )
         AND CASE o.message_type
           WHEN 'event_announcement' THEN EXISTS (
             SELECT 1
             FROM event_announcements a
             JOIN event_memberships m
               ON m.event_id = a.event_id AND m.user_id = o.recipient_user_id
              AND m.status = 'active' AND m.role_code = ANY(a.target_roles)
             WHERE a.event_id = o.event_id
               AND a.status IN ('published', 'scheduled')
               AND starts_with(o.deduplication_key, 'announcement:' || a.event_id || ':' || a.id || ':')
           )
           WHEN 'reminder_application_deadline' THEN EXISTS (
             SELECT 1 FROM event_applications ap
             WHERE ap.id = o.application_id AND ap.application_status = 'draft'
           )
           WHEN 'reminder_participation_deadline' THEN EXISTS (
             SELECT 1 FROM participation_invitations i
             WHERE i.application_id = o.application_id AND i.status = 'pending'
           )
           WHEN 'reminder_training_start' THEN EXISTS (
             SELECT 1 FROM event_memberships m
             WHERE m.event_id = o.event_id AND m.user_id = o.recipient_user_id
               AND m.status = 'active' AND m.role_code IN ('participant', 'instructor', 'assistant')
           )
           WHEN 'reminder_game_submission_deadline' THEN EXISTS (
             SELECT 1
             FROM event_memberships m
             JOIN event_team_memberships tm
               ON tm.event_id = m.event_id AND tm.user_id = m.user_id AND tm.active = true
             WHERE m.event_id = o.event_id AND m.user_id = o.recipient_user_id
               AND m.status = 'active' AND m.role_code = 'participant'
           )
           ELSE true
         END
       )`,
    [eventId],
  );
}

/**
 * Returns ONLY announcements visible to this user at current DB time,
 * matching active event memberships directly in PostgreSQL.
 */
export async function listVisibleAnnouncementsForMember(
  db: Db,
  eventId: string,
  userId: string,
): Promise<{ items: MemberAnnouncementItem[]; unreadCount: number }> {
  const result = await db.query<MemberAnnouncementItem>(
    `SELECT
       a.id::text AS id,
       a.title,
       a.body,
       a.target_roles AS "targetRoles",
       COALESCE(a.published_at, a.scheduled_for)::text AS "publishedAt",
       (r.user_id IS NOT NULL) AS "isRead",
       r.read_at::text AS "readAt"
     FROM event_announcements a
     LEFT JOIN event_announcement_reads r
       ON r.event_id = a.event_id
      AND r.announcement_id = a.id
      AND r.user_id = $2
     WHERE a.event_id = $1::bigint
       AND (
         (a.status = 'published' AND a.published_at <= clock_timestamp())
         OR (a.status = 'scheduled' AND a.scheduled_for <= clock_timestamp())
       )
       AND EXISTS (
         SELECT 1
         FROM event_memberships m
         WHERE m.event_id = a.event_id
           AND m.user_id = $2
           AND m.status = 'active'
           AND m.role_code = ANY(a.target_roles)
       )
     ORDER BY COALESCE(a.published_at, a.scheduled_for) DESC, a.id DESC`,
    [eventId, userId],
  );

  const unreadCount = result.rows.reduce((sum, item) => sum + (item.isRead ? 0 : 1), 0);
  return { items: result.rows, unreadCount };
}

export async function insertAnnouncement(
  client: PoolClient,
  input: {
    eventId: string;
    title: string;
    body: string;
    targetRoles: EventRoleCode[];
    status: 'draft' | 'scheduled' | 'published';
    scheduledFor: string | null;
    actorUserId: string;
  },
): Promise<{ id: string; status: AnnouncementStatus; revision: number }> {
  const result = await client.query<{ id: string; status: AnnouncementStatus; revision: number }>(
    `INSERT INTO event_announcements (
       event_id, title, body, target_roles, status, scheduled_for, published_at, created_by
     )
     VALUES (
       $1::bigint,
       $2,
       $3,
       $4::text[],
       $5,
       $6::timestamptz,
       CASE WHEN $5 = 'published' THEN clock_timestamp() ELSE NULL END,
       $7
     )
     RETURNING id::text AS id, status, revision`,
    [
      input.eventId,
      input.title,
      input.body,
      input.targetRoles,
      input.status,
      input.status === 'scheduled' ? input.scheduledFor : null,
      input.actorUserId,
    ],
  );
  const created = result.rows[0];
  await client.query(
    `INSERT INTO event_announcement_history (
       event_id, announcement_id, action, actor_user_id, reason, before_data, after_data
     )
     VALUES ($1::bigint, $2::bigint, $3, $4, '', NULL, $5::jsonb)`,
    [
      input.eventId,
      created.id,
      input.status === 'published' ? 'published' : 'created',
      input.actorUserId,
      JSON.stringify({
        title: input.title,
        body: input.body,
        targetRoles: input.targetRoles,
        status: input.status,
        scheduledFor: input.status === 'scheduled' ? input.scheduledFor : null,
      }),
    ],
  );
  return created;
}

export async function listReminderSettings(
  db: Db,
  eventId: string,
): Promise<ReminderSettingRecord[]> {
  const result = await db.query<{
    reminderType: ReminderType;
    enabled: boolean;
    leadMinutes: number;
    subjectTemplate: string;
    bodyTemplate: string;
    revision: number;
    updatedAt: string;
  }>(
    `SELECT
       reminder_type AS "reminderType",
       enabled,
       lead_minutes AS "leadMinutes",
       subject_template AS "subjectTemplate",
       body_template AS "bodyTemplate",
       revision,
       updated_at::text AS "updatedAt"
     FROM event_reminder_settings
     WHERE event_id = $1::bigint`,
    [eventId],
  );
  const byType = new Map(result.rows.map((row) => [row.reminderType, row]));
  return REMINDER_TYPES.map((type) => {
    const existing = byType.get(type);
    const defaults = DEFAULT_REMINDER_TEMPLATES[type];
    return {
      reminderType: type,
      label: REMINDER_TYPE_LABELS[type],
      supported: type !== 'jury_deadline',
      enabled: existing?.enabled ?? false,
      leadMinutes: existing?.leadMinutes ?? defaults.leadMinutes,
      subjectTemplate: existing?.subjectTemplate ?? defaults.subjectTemplate,
      bodyTemplate: existing?.bodyTemplate ?? defaults.bodyTemplate,
      revision: existing?.revision ?? 0,
      updatedAt: existing?.updatedAt ?? null,
    };
  });
}

/**
 * Enqueues due announcements and reminders into email_outbox idempotently.
 * Safe under concurrent dispatch because deduplication_key is UNIQUE in PostgreSQL.
 */
export async function enqueueDueOutboxNotificationsForEvent(
  client: PoolClient,
  eventId: string,
): Promise<{ announcementsQueued: number; remindersQueued: number }> {
  const eventRes = await client.query<{
    id: string;
    name: string;
    registrationCloseDate: string | null;
  }>(
    `SELECT
       id::text AS id,
       name,
       to_char(registration_close_date, 'YYYY-MM-DD') AS "registrationCloseDate"
     FROM events
     WHERE id = $1::bigint`,
    [eventId],
  );
  const event = eventRes.rows[0];
  if (!event) return { announcementsQueued: 0, remindersQueued: 0 };

  let announcementsQueued = 0;
  let remindersQueued = 0;

  // 1. Due announcements (published OR scheduled with scheduled_for <= DB clock_timestamp()).
  const dueAnnouncements = await client.query<{
    id: string;
    title: string;
    body: string;
    targetRoles: EventRoleCode[];
  }>(
    `SELECT
       id::text AS id,
       title,
       body,
       target_roles AS "targetRoles"
     FROM event_announcements
     WHERE event_id = $1::bigint
       AND (
         (status = 'published' AND published_at <= clock_timestamp())
         OR (status = 'scheduled' AND scheduled_for <= clock_timestamp())
       )
     ORDER BY id ASC`,
    [eventId],
  );

  for (const announcement of dueAnnouncements.rows) {
    const recipients = await client.query<{ userId: string; email: string; name: string }>(
      `SELECT DISTINCT u.id AS "userId", lower(btrim(u.email)) AS email, u.name
       FROM event_memberships m
       JOIN "user" u ON u.id = m.user_id
       JOIN user_profiles p ON p.user_id = u.id
       WHERE m.event_id = $1::bigint
         AND m.status = 'active'
         AND p.account_status = 'active'
         AND m.role_code = ANY($2::text[])
         AND lower(btrim(u.email)) ~ '^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$'`,
      [eventId, announcement.targetRoles],
    );
    for (const recipient of recipients.rows) {
      const queued = await enqueueOutboxEmail(
        {
          deduplicationKey: `announcement:${eventId}:${announcement.id}:${recipient.userId}`,
          recipientUserId: recipient.userId,
          eventId,
          applicationId: null,
          recipientEmail: recipient.email,
          mailboxChannel: 'event_notification',
          messageType: 'event_announcement',
          subject: `${event.name} — ${announcement.title}`,
          bodyText: announcement.body,
        },
        client,
      );
      if (queued.inserted) announcementsQueued += 1;
    }
  }

  // 2. Enabled reminders (skip completed tasks; jury_deadline reserved for W05-G01).
  const settings = await listReminderSettings(client, eventId);
  const enabledByType = new Map(settings.filter((s) => s.enabled && s.supported).map((s) => [s.reminderType, s]));

  // 2a. Application deadline (only applicants still in draft status)
  const appSetting = enabledByType.get('application_deadline');
  if (appSetting && event.registrationCloseDate) {
    const closeCheck = await client.query<{ isDue: boolean; deadlineIso: string }>(
      `SELECT
         (
           ((($1::date + 1)::timestamp AT TIME ZONE 'Europe/Istanbul') - make_interval(mins => $2::int)) <= clock_timestamp()
           AND (($1::date + 1)::timestamp AT TIME ZONE 'Europe/Istanbul') > clock_timestamp()
         ) AS "isDue",
         (($1::date + 1)::timestamp AT TIME ZONE 'Europe/Istanbul')::text AS "deadlineIso"`,
      [event.registrationCloseDate, appSetting.leadMinutes],
    );
    if (closeCheck.rows[0]?.isDue) {
      const deadlineLabel = formatIstanbulDateTime(closeCheck.rows[0].deadlineIso);
      const drafts = await client.query<{
        id: string;
        userId: string;
        email: string;
        name: string;
      }>(
        `SELECT
           a.id::text AS id,
           a.applicant_user_id AS "userId",
           lower(btrim(a.university_email)) AS email,
           a.full_name AS name
         FROM event_applications a
         JOIN user_profiles p ON p.user_id = a.applicant_user_id
         WHERE a.event_id = $1::bigint
           AND a.application_status = 'draft'
           AND p.account_status = 'active'`,
        [eventId],
      );
      for (const draft of drafts.rows) {
        const queued = await enqueueOutboxEmail(
          {
            recipientUserId: draft.userId,
            deduplicationKey: `reminder:application_deadline:${eventId}:${event.registrationCloseDate}:${draft.userId}`,
            eventId,
            applicationId: draft.id,
            recipientEmail: draft.email,
            mailboxChannel: 'event_notification',
            messageType: 'reminder_application_deadline',
            subject: renderReminderTemplate(appSetting.subjectTemplate, {
              etkinlik: event.name,
              tarih: deadlineLabel,
              ad: draft.name,
            }),
            bodyText: renderReminderTemplate(appSetting.bodyTemplate, {
              etkinlik: event.name,
              tarih: deadlineLabel,
              ad: draft.name,
            }),
          },
          client,
        );
        if (queued.inserted) remindersQueued += 1;
      }
    }
  }

  // 2b. Participation confirmation deadline (only pending invitations)
  const partSetting = enabledByType.get('participation_deadline');
  if (partSetting) {
    const pendingInvites = await client.query<{
      invitationId: string;
      applicationId: string;
      userId: string;
      email: string;
      name: string;
      expiresAt: string;
    }>(
      `SELECT
         i.id::text AS "invitationId",
         i.application_id::text AS "applicationId",
         a.applicant_user_id AS "userId",
         lower(btrim(u.email)) AS email,
         u.name,
         i.expires_at::text AS "expiresAt"
       FROM participation_invitations i
       JOIN event_applications a ON a.id = i.application_id AND a.event_id = i.event_id
       JOIN "user" u ON u.id = a.applicant_user_id
       JOIN user_profiles p ON p.user_id = u.id
       WHERE i.event_id = $1::bigint
         AND i.status = 'pending'
         AND p.account_status = 'active'
         AND i.expires_at > clock_timestamp()
         AND i.expires_at - make_interval(mins => $2::int) <= clock_timestamp()
         AND lower(btrim(u.email)) ~ '^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$'`,
      [eventId, partSetting.leadMinutes],
    );
    for (const inv of pendingInvites.rows) {
      const deadlineLabel = formatIstanbulDateTime(inv.expiresAt);
      const queued = await enqueueOutboxEmail(
        {
          recipientUserId: inv.userId,
          deduplicationKey: `reminder:participation_deadline:${eventId}:${inv.invitationId}:${inv.userId}`,
          eventId,
          applicationId: inv.applicationId,
          recipientEmail: inv.email,
          mailboxChannel: 'event_notification',
          messageType: 'reminder_participation_deadline',
          subject: renderReminderTemplate(partSetting.subjectTemplate, {
            etkinlik: event.name,
            tarih: deadlineLabel,
            ad: inv.name,
          }),
          bodyText: renderReminderTemplate(partSetting.bodyTemplate, {
            etkinlik: event.name,
            tarih: deadlineLabel,
            ad: inv.name,
          }),
        },
        client,
      );
      if (queued.inserted) remindersQueued += 1;
    }
  }

  // 2c. Training start (scheduled sessions; skip members who already have attendance recorded)
  const trainSetting = enabledByType.get('training_start');
  if (trainSetting) {
    const dueSessions = await client.query<{
      id: string;
      title: string;
      location: string;
      startsAt: string;
    }>(
      `SELECT id::text AS id, title, location, starts_at::text AS "startsAt"
       FROM training_sessions
       WHERE event_id = $1::bigint
         AND status = 'scheduled'
         AND starts_at > clock_timestamp()
         AND starts_at - make_interval(mins => $2::int) <= clock_timestamp()`,
      [eventId, trainSetting.leadMinutes],
    );
    for (const session of dueSessions.rows) {
      const recipients = await client.query<{ userId: string; email: string; name: string }>(
        `SELECT DISTINCT u.id AS "userId", lower(btrim(u.email)) AS email, u.name
         FROM event_memberships m
         JOIN "user" u ON u.id = m.user_id
         JOIN user_profiles p ON p.user_id = u.id
         WHERE m.event_id = $1::bigint
           AND m.status = 'active'
           AND p.account_status = 'active'
           AND m.role_code IN ('participant','instructor','assistant')
           AND lower(btrim(u.email)) ~ '^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$'
           AND NOT EXISTS (
             SELECT 1
             FROM training_attendance att
             WHERE att.event_id = $1::bigint
               AND att.training_id = $2::bigint
               AND att.user_id = m.user_id
           )`,
        [eventId, session.id],
      );
      const dateLabel = formatIstanbulDateTime(session.startsAt);
      for (const recipient of recipients.rows) {
        const queued = await enqueueOutboxEmail(
          {
            recipientUserId: recipient.userId,
            deduplicationKey: `reminder:training_start:${eventId}:${session.id}:${session.startsAt}:${recipient.userId}`,
            eventId,
            applicationId: null,
            recipientEmail: recipient.email,
            mailboxChannel: 'event_notification',
            messageType: 'reminder_training_start',
            subject: renderReminderTemplate(trainSetting.subjectTemplate, {
              etkinlik: event.name,
              tarih: dateLabel,
              baslik: session.title,
              konum: session.location,
              ad: recipient.name,
            }),
            bodyText: renderReminderTemplate(trainSetting.bodyTemplate, {
              etkinlik: event.name,
              tarih: dateLabel,
              baslik: session.title,
              konum: session.location,
              ad: recipient.name,
            }),
          },
          client,
        );
        if (queued.inserted) remindersQueued += 1;
      }
    }
  }

  // 2d. Game submission deadline (active team members whose team has NO submitted game version)
  const gameSetting = enabledByType.get('game_submission_deadline');
  if (gameSetting) {
    const dueJam = await client.query<{ endsAt: string }>(
      `SELECT ends_at::text AS "endsAt"
       FROM event_jam_settings
       WHERE event_id = $1::bigint
         AND ends_at IS NOT NULL
         AND ends_at > clock_timestamp()
         AND ends_at - make_interval(mins => $2::int) <= clock_timestamp()`,
      [eventId, gameSetting.leadMinutes],
    );
    if (dueJam.rows[0]) {
      const deadlineIso = dueJam.rows[0].endsAt;
      const dateLabel = formatIstanbulDateTime(deadlineIso);
      const unsubmittedMembers = await client.query<{
        teamId: string;
        userId: string;
        email: string;
        name: string;
      }>(
        `SELECT DISTINCT
           tm.team_id::text AS "teamId",
           u.id AS "userId",
           lower(btrim(u.email)) AS email,
           u.name
         FROM event_teams t
         JOIN event_team_memberships tm
           ON tm.event_id = t.event_id AND tm.team_id = t.id AND tm.active = true
         JOIN event_memberships em
           ON em.event_id = tm.event_id AND em.user_id = tm.user_id
          AND em.role_code = 'participant' AND em.status = 'active'
         JOIN "user" u ON u.id = tm.user_id
         JOIN user_profiles p ON p.user_id = u.id
         WHERE t.event_id = $1::bigint
           AND t.active = true
           AND p.account_status = 'active'
           AND lower(btrim(u.email)) ~ '^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$'
           AND NOT EXISTS (
             SELECT 1
             FROM event_games g
             JOIN event_game_versions v ON v.event_id = g.event_id AND v.game_id = g.id
             WHERE g.event_id = t.event_id AND g.team_id = t.id
           )`,
        [eventId],
      );
      for (const member of unsubmittedMembers.rows) {
        const queued = await enqueueOutboxEmail(
          {
            recipientUserId: member.userId,
            deduplicationKey: `reminder:game_submission_deadline:${eventId}:${deadlineIso}:${member.teamId}:${member.userId}`,
            eventId,
            applicationId: null,
            recipientEmail: member.email,
            mailboxChannel: 'event_notification',
            messageType: 'reminder_game_submission_deadline',
            subject: renderReminderTemplate(gameSetting.subjectTemplate, {
              etkinlik: event.name,
              tarih: dateLabel,
              ad: member.name,
            }),
            bodyText: renderReminderTemplate(gameSetting.bodyTemplate, {
              etkinlik: event.name,
              tarih: dateLabel,
              ad: member.name,
            }),
          },
          client,
        );
        if (queued.inserted) remindersQueued += 1;
      }
    }
  }

  return { announcementsQueued, remindersQueued };
}
