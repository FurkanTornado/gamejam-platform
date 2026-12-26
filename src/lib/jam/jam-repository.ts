import type { PoolClient } from "pg";
import type { DbClient } from "@/lib/teams/team-repository";

export async function getJamSettings(client: DbClient, eventId: string) {
  const result = await client.query<Record<string, unknown>>(
    `SELECT theme,description,rules,opens_at::text AS "opensAt",starts_at::text AS "startsAt",ends_at::text AS "endsAt",
            extension_revision AS "extensionRevision",updated_at::text AS "updatedAt",
            (opens_at IS NOT NULL AND opens_at<=clock_timestamp()) AS revealed,clock_timestamp()::text AS "serverNow"
     FROM event_jam_settings WHERE event_id=$1::bigint`,
    [eventId],
  );
  return result.rows[0] ?? null;
}

export async function saveJamSettings(
  client: DbClient,
  eventId: string,
  input: {
    theme: string;
    description: string;
    rules: string;
    opensAt: string | null;
    startsAt: string | null;
    endsAt: string | null;
  },
): Promise<void> {
  await client.query(
    `INSERT INTO event_jam_settings(event_id,theme,description,rules,opens_at,starts_at,ends_at)
    VALUES($1::bigint,$2,$3,$4,$5::timestamptz,$6::timestamptz,$7::timestamptz)
    ON CONFLICT(event_id) DO UPDATE SET theme=EXCLUDED.theme,description=EXCLUDED.description,rules=EXCLUDED.rules,
      opens_at=EXCLUDED.opens_at,starts_at=EXCLUDED.starts_at,ends_at=EXCLUDED.ends_at,updated_at=clock_timestamp()`,
    [
      eventId,
      input.theme,
      input.description,
      input.rules,
      input.opensAt,
      input.startsAt,
      input.endsAt,
    ],
  );
}

export async function newOpeningTimeWouldBeFuture(
  client: DbClient,
  opensAt: string,
): Promise<boolean> {
  const result = await client.query<{ future: boolean }>(
    "SELECT $1::timestamptz>clock_timestamp() AS future",
    [opensAt],
  );
  return result.rows[0]?.future ?? false;
}

export async function extendJamEnd(
  client: DbClient,
  eventId: string,
  newEnd: string,
  actorId: string,
  reason: string,
) {
  const before = await client.query<{
    previousEnd: string | null;
    allowed: boolean;
  }>(
    `SELECT ends_at::text AS "previousEnd",ends_at IS NOT NULL AND $2::timestamptz>ends_at AS allowed
     FROM event_jam_settings WHERE event_id=$1::bigint FOR UPDATE`,
    [eventId, newEnd],
  );
  if (!before.rows[0]) return null;
  if (!before.rows[0].allowed)
    return { allowed: false, previousEnd: before.rows[0].previousEnd };
  await client.query(
    `UPDATE event_jam_settings SET ends_at=$2::timestamptz,extension_revision=extension_revision+1,updated_at=clock_timestamp()
    WHERE event_id=$1::bigint`,
    [eventId, newEnd],
  );
  await client.query(
    `INSERT INTO event_jam_extension_history(event_id,previous_end,next_end,reason,actor_user_id)
    VALUES($1::bigint,$2::timestamptz,$3::timestamptz,$4,$5)`,
    [eventId, before.rows[0].previousEnd, newEnd, reason, actorId],
  );
  return { allowed: true, previousEnd: before.rows[0].previousEnd };
}

export async function listJamExtensionHistory(client: DbClient, eventId: string) {
  const result = await client.query<Record<string, unknown>>(
    `SELECT h.id::text AS id,h.previous_end::text AS "previousEnd",h.next_end::text AS "nextEnd",
            h.reason,h.extended_at::text AS "changedAt",h.actor_user_id AS "actorUserId",
            COALESCE(NULLIF(up.display_name,''),u.name) AS "actorName"
     FROM event_jam_extension_history h JOIN "user" u ON u.id=h.actor_user_id
     LEFT JOIN user_profiles up ON up.user_id=u.id
     WHERE h.event_id=$1::bigint ORDER BY h.extended_at DESC,h.id DESC`,
    [eventId],
  );
  return result.rows;
}

export async function listJamMonitoring(client: DbClient, eventId: string) {
  const result = await client.query<Record<string, unknown>>(
    `SELECT t.id::text AS "teamId",t.name,t.generation,
       count(DISTINCT tm.user_id) FILTER(WHERE tm.active AND em.status='active')::int AS "memberCount",
       count(DISTINCT tm.user_id) FILTER(WHERE tm.active AND em.status='active' AND tm.role_type='programmer')::int AS "programmerCount",
       count(DISTINCT tm.user_id) FILTER(WHERE tm.active AND em.status='active' AND tm.role_type='designer')::int AS "designerCount",
       count(DISTINCT task.id) FILTER(WHERE task.status='todo')::int AS "todoCount",
       count(DISTINCT task.id) FILTER(WHERE task.status='doing')::int AS "doingCount",
       count(DISTINCT task.id) FILTER(WHERE task.status='done')::int AS "doneCount",
       max(dev.created_at)::text AS "lastDevlogAt",max(repo.url) AS "githubUrl",
       count(DISTINCT ticket.id) FILTER(WHERE ticket.status='open')::int AS "openSupportCount",
       CASE WHEN count(DISTINCT tm.user_id) FILTER(WHERE tm.active AND em.status='active')<COALESCE(settings.min_members,1)
          OR count(DISTINCT tm.user_id) FILTER(WHERE tm.active AND em.status='active' AND tm.role_type='programmer')<COALESCE(settings.min_programmers,0)
          OR count(DISTINCT tm.user_id) FILTER(WHERE tm.active AND em.status='active' AND tm.role_type='designer')<COALESCE(settings.min_designers,0)
         THEN 'Takım kuralları eksik; üye ayrılışını gözden geçirin.' ELSE NULL END AS warning
     FROM event_teams t
     LEFT JOIN event_team_memberships tm ON tm.event_id=t.event_id AND tm.team_id=t.id
     LEFT JOIN event_memberships em ON em.event_id=tm.event_id AND em.user_id=tm.user_id AND em.role_code='participant'
     LEFT JOIN event_team_tasks task ON task.event_id=t.event_id AND task.team_id=t.id
     LEFT JOIN LATERAL (SELECT max(created_at) AS created_at FROM event_team_devlogs WHERE event_id=t.event_id AND team_id=t.id) dev ON true
     LEFT JOIN event_team_repositories repo ON repo.event_id=t.event_id AND repo.team_id=t.id
     LEFT JOIN event_support_tickets ticket ON ticket.event_id=t.event_id AND ticket.team_id=t.id
     LEFT JOIN event_team_settings settings ON settings.event_id=t.event_id
     WHERE t.event_id=$1::bigint AND t.active
     GROUP BY t.id,settings.min_members,settings.min_programmers,settings.min_designers ORDER BY t.id`,
    [eventId],
  );
  return result.rows;
}

export async function notifyJamExtension(
  client: PoolClient,
  eventId: string,
  revision: number,
): Promise<void> {
  await client.query("SAVEPOINT jam_notice");
  try {
    const users = await client.query<{ userId: string; email: string }>(
      `SELECT DISTINCT tm.user_id AS "userId",lower(u.email) AS email
       FROM event_team_memberships tm JOIN event_memberships em ON em.event_id=tm.event_id AND em.user_id=tm.user_id
         AND em.role_code='participant' AND em.status='active'
       JOIN "user" u ON u.id=tm.user_id JOIN event_teams t ON t.event_id=tm.event_id AND t.id=tm.team_id AND t.active
       WHERE tm.event_id=$1::bigint AND tm.active`,
      [eventId],
    );
    for (const user of users.rows) {
      await client.query(
        `INSERT INTO email_outbox(deduplication_key,event_id,application_id,recipient_email,mailbox_channel,message_type,subject,body_text)
        VALUES($1,$2::bigint,NULL,$3,'event_notification','jam_extended','Yarışma süresi uzatıldı','Etkinlik yarışmasının bitiş zamanı güncellendi.')
        ON CONFLICT(deduplication_key) DO NOTHING`,
        [
          `jam:${eventId}:extension:${revision}:${user.userId}`,
          eventId,
          user.email,
        ],
      );
    }
    await client.query("RELEASE SAVEPOINT jam_notice");
  } catch {
    await client.query("ROLLBACK TO SAVEPOINT jam_notice");
    await client.query("RELEASE SAVEPOINT jam_notice");
  }
}
