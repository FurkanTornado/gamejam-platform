import type { DbClient } from "./team-repository";
import { listActiveTeamMembers } from "./team-repository";

export async function getTeamWorkspaceRows(
  client: DbClient,
  eventId: string,
  teamId: string,
) {
  const team = await client.query<Record<string, unknown>>(
    `SELECT id::text AS "teamId",name,description,emblem_shape AS "emblemShape",emblem_color AS "emblemColor",generation
     FROM event_teams WHERE event_id=$1::bigint AND id=$2::bigint AND active`,
    [eventId, teamId],
  );
  if (!team.rows[0]) return null;
  const members = await listActiveTeamMembers(client, eventId, teamId);
  const tasks = await client.query<Record<string, unknown>>(
    `SELECT t.id::text,t.title,t.assignee_user_id AS "assigneeUserId",t.status,
              t.created_at::text AS "createdAt",t.updated_at::text AS "updatedAt",
              COALESCE(NULLIF(up.display_name,''),u.name) AS "assigneeName"
       FROM event_team_tasks t LEFT JOIN "user" u ON u.id=t.assignee_user_id LEFT JOIN user_profiles up ON up.user_id=u.id
       WHERE t.event_id=$1::bigint AND t.team_id=$2::bigint ORDER BY t.id`,
    [eventId, teamId],
  );
  const devlogs = await client.query<Record<string, unknown>>(
    `SELECT d.id::text,d.body,d.author_user_id AS "authorUserId",
              COALESCE(NULLIF(up.display_name,''),u.name) AS "authorName",d.created_at::text AS "createdAt"
       FROM event_team_devlogs d JOIN "user" u ON u.id=d.author_user_id LEFT JOIN user_profiles up ON up.user_id=u.id
       WHERE d.event_id=$1::bigint AND d.team_id=$2::bigint ORDER BY d.created_at DESC,d.id DESC`,
    [eventId, teamId],
  );
  const repository = await client.query<{ url: string; updatedAt: string }>(
    `SELECT url,updated_at::text AS "updatedAt" FROM event_team_repositories WHERE event_id=$1::bigint AND team_id=$2::bigint`,
    [eventId, teamId],
  );
  return {
    team: team.rows[0],
    members,
    tasks: tasks.rows,
    devlogs: devlogs.rows,
    repository: repository.rows[0] ?? null,
  };
}

export async function saveTeamTask(
  client: DbClient,
  eventId: string,
  teamId: string,
  actorId: string,
  input: {
    id?: string;
    title: string;
    assigneeUserId: string | null;
    status: "todo" | "doing" | "done";
  },
): Promise<string> {
  if (input.id) {
    const result = await client.query<{ id: string }>(
      `UPDATE event_team_tasks SET title=$4,assignee_user_id=$5,status=$6,updated_at=clock_timestamp()
       WHERE event_id=$1::bigint AND team_id=$2::bigint AND id=$3::bigint RETURNING id::text`,
      [
        eventId,
        teamId,
        input.id,
        input.title,
        input.assigneeUserId,
        input.status,
      ],
    );
    return result.rows[0]?.id ?? "";
  }
  const result = await client.query<{ id: string }>(
    `INSERT INTO event_team_tasks(event_id,team_id,title,assignee_user_id,status,created_by)
     VALUES($1::bigint,$2::bigint,$3,$4,$5,$6) RETURNING id::text`,
    [eventId, teamId, input.title, input.assigneeUserId, input.status, actorId],
  );
  return result.rows[0].id;
}

export async function teamHasMember(
  client: DbClient,
  eventId: string,
  teamId: string,
  userId: string,
): Promise<boolean> {
  const result = await client.query<{ hasMember: boolean }>(
    `SELECT EXISTS(SELECT 1 FROM event_team_memberships tm JOIN event_memberships em
       ON em.event_id=tm.event_id AND em.user_id=tm.user_id AND em.role_code='participant' AND em.status='active'
       WHERE tm.event_id=$1::bigint AND tm.team_id=$2::bigint AND tm.user_id=$3 AND tm.active) AS "hasMember"`,
    [eventId, teamId, userId],
  );
  return result.rows[0]?.hasMember ?? false;
}

export async function createTeamDevlog(
  client: DbClient,
  eventId: string,
  teamId: string,
  actorId: string,
  body: string,
): Promise<string> {
  const result = await client.query<{ id: string }>(
    `INSERT INTO event_team_devlogs(event_id,team_id,author_user_id,body) VALUES($1::bigint,$2::bigint,$3,$4) RETURNING id::text`,
    [eventId, teamId, actorId, body],
  );
  return result.rows[0].id;
}

export async function saveTeamRepository(
  client: DbClient,
  eventId: string,
  teamId: string,
  actorId: string,
  url: string,
): Promise<void> {
  await client.query(
    `INSERT INTO event_team_repositories(event_id,team_id,url,updated_by) VALUES($1::bigint,$2::bigint,$3,$4)
    ON CONFLICT(event_id,team_id) DO UPDATE SET url=EXCLUDED.url,updated_by=EXCLUDED.updated_by,updated_at=clock_timestamp()`,
    [eventId, teamId, url, actorId],
  );
}

export async function jamHasStarted(
  client: DbClient,
  eventId: string,
): Promise<boolean> {
  const result = await client.query<{ started: boolean }>(
    `SELECT starts_at IS NOT NULL AND starts_at<=clock_timestamp() AS started FROM event_jam_settings WHERE event_id=$1::bigint`,
    [eventId],
  );
  return result.rows[0]?.started ?? false;
}
