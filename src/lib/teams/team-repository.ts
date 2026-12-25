import type { PoolClient } from "pg";
import type {
  CreativeInput,
  CreativeInputEntry,
  TeamAssignment,
  TeamCandidate,
  TeamRoleType,
  TeamSettings,
} from "./team-types";

export type DbClient = Pick<PoolClient, "query">;

export async function lockEvent(
  client: DbClient,
  eventId: string,
): Promise<void> {
  await client.query("SELECT id FROM events WHERE id = $1::bigint FOR UPDATE", [
    eventId,
  ]);
}

export async function findEventId(
  client: DbClient,
  slug: string,
): Promise<string | null> {
  const result = await client.query<{ id: string }>(
    "SELECT id::text FROM events WHERE slug = $1 LIMIT 1",
    [slug],
  );
  return result.rows[0]?.id ?? null;
}

export async function hasActiveRole(
  client: DbClient,
  eventId: string,
  userId: string,
  roles: string[],
): Promise<boolean> {
  const result = await client.query<{ allowed: boolean }>(
    `SELECT EXISTS(SELECT 1 FROM event_memberships
       WHERE event_id = $1::bigint AND user_id = $2 AND role_code = ANY($3::text[]) AND status = 'active') AS allowed`,
    [eventId, userId, roles],
  );
  return result.rows[0]?.allowed ?? false;
}

export async function ensureTeamSettings(
  client: DbClient,
  eventId: string,
): Promise<TeamSettings> {
  await client.query(
    "INSERT INTO event_team_settings(event_id) VALUES($1::bigint) ON CONFLICT(event_id) DO NOTHING",
    [eventId],
  );
  return getTeamSettings(client, eventId);
}

export async function getTeamSettings(
  client: DbClient,
  eventId: string,
): Promise<TeamSettings> {
  const result = await client.query<Record<string, unknown>>(
    `SELECT team_count AS "teamCount", min_members AS "minMembers", max_members AS "maxMembers",
            min_programmers AS "minProgrammers", min_designers AS "minDesigners",
            role_categories AS "roleCategories", revision
     FROM event_team_settings WHERE event_id = $1::bigint`,
    [eventId],
  );
  const row = result.rows[0];
  return {
    teamCount: Number(row?.teamCount ?? 1),
    minMembers: Number(row?.minMembers ?? 1),
    maxMembers: Number(row?.maxMembers ?? 6),
    minProgrammers: Number(row?.minProgrammers ?? 0),
    minDesigners: Number(row?.minDesigners ?? 0),
    roleCategories: (row?.roleCategories ?? {}) as Record<string, TeamRoleType>,
    revision: Number(row?.revision ?? 0),
  };
}

export async function saveTeamSettings(
  client: DbClient,
  eventId: string,
  input: Omit<TeamSettings, "revision">,
): Promise<void> {
  await client.query(
    `INSERT INTO event_team_settings(event_id,team_count,min_members,max_members,min_programmers,min_designers,role_categories)
     VALUES($1::bigint,$2,$3,$4,$5,$6,$7::jsonb)
     ON CONFLICT(event_id) DO UPDATE SET team_count=EXCLUDED.team_count,min_members=EXCLUDED.min_members,
       max_members=EXCLUDED.max_members,min_programmers=EXCLUDED.min_programmers,min_designers=EXCLUDED.min_designers,
       role_categories=EXCLUDED.role_categories,revision=event_team_settings.revision+1,updated_at=clock_timestamp()`,
    [
      eventId,
      input.teamCount,
      input.minMembers,
      input.maxMembers,
      input.minProgrammers,
      input.minDesigners,
      JSON.stringify(input.roleCategories),
    ],
  );
}

export async function listTeamCandidates(
  client: DbClient,
  eventId: string,
  settings: TeamSettings,
): Promise<TeamCandidate[]> {
  const result = await client.query<TeamCandidate>(
      `SELECT em.user_id AS "userId", COALESCE(NULLIF(up.display_name,''), u.name) AS name,
            app.category,
            CASE WHEN app.category IS NOT NULL THEN ($2::jsonb)->>app.category
                 ELSE override.role_type END AS "roleType",
            CASE WHEN app.category IS NOT NULL THEN 'application'
                 WHEN override.role_type IS NOT NULL THEN 'organizer' ELSE 'missing' END AS "roleSource",
            active_team.team_id AS "currentTeamId"
     FROM event_memberships em
     JOIN "user" u ON u.id = em.user_id
     LEFT JOIN user_profiles up ON up.user_id = u.id
     LEFT JOIN LATERAL (
       SELECT ea.category
       FROM participation_invitations pi
       JOIN event_applications ea ON ea.id = pi.application_id AND ea.event_id = pi.event_id
       WHERE pi.event_id = em.event_id AND ea.applicant_user_id = em.user_id
         AND pi.status = 'confirmed' AND ea.application_status = 'accepted'
       ORDER BY pi.resolved_at DESC NULLS LAST, pi.id DESC LIMIT 1
     ) app ON true
     LEFT JOIN event_team_role_overrides override ON override.event_id = em.event_id AND override.user_id = em.user_id
     LEFT JOIN LATERAL (SELECT tm.team_id::text AS team_id FROM event_team_memberships tm
       JOIN event_teams t ON t.event_id=tm.event_id AND t.id=tm.team_id AND t.active
       WHERE tm.event_id=em.event_id AND tm.user_id=em.user_id AND tm.active LIMIT 1) active_team ON true
     WHERE em.event_id = $1::bigint AND em.role_code = 'participant' AND em.status = 'active'
     ORDER BY em.user_id`,
    [eventId, JSON.stringify(settings.roleCategories)],
  );
  return result.rows.map((row) => ({
    ...row,
    roleType: row.roleType as TeamRoleType | null,
    roleSource: row.roleSource as TeamCandidate["roleSource"],
  }));
}

export async function saveRoleOverride(
  client: DbClient,
  eventId: string,
  userId: string,
  roleType: TeamRoleType,
  actorId: string,
): Promise<void> {
  await client.query(
    `INSERT INTO event_team_role_overrides(event_id,user_id,role_type,assigned_by)
     VALUES($1::bigint,$2,$3,$4)
     ON CONFLICT(event_id,user_id) DO UPDATE SET role_type=EXCLUDED.role_type,assigned_by=EXCLUDED.assigned_by,updated_at=clock_timestamp()`,
    [eventId, userId, roleType, actorId],
  );
}

export async function deleteRoleOverride(
  client: DbClient,
  eventId: string,
  userId: string,
): Promise<void> {
  await client.query(
    "DELETE FROM event_team_role_overrides WHERE event_id=$1::bigint AND user_id=$2",
    [eventId, userId],
  );
}

export async function createTeamPreview(
  client: DbClient,
  id: string,
  eventId: string,
  actorId: string,
  fingerprint: string,
  assignments: TeamAssignment[],
): Promise<void> {
  await client.query(
    `INSERT INTO team_previews(id,event_id,created_by,fingerprint,assignments)
     VALUES($1::uuid,$2::bigint,$3,$4,$5::jsonb)`,
    [id, eventId, actorId, fingerprint, JSON.stringify(assignments)],
  );
}

export async function lockTeamPreview(
  client: DbClient,
  eventId: string,
  id: string,
) {
  const result = await client.query<{
    createdBy: string;
    fingerprint: string;
    assignments: TeamAssignment[];
    consumedAt: string | null;
  }>(
    `SELECT created_by AS "createdBy",fingerprint,assignments,consumed_at::text AS "consumedAt"
     FROM team_previews WHERE id=$1::uuid AND event_id=$2::bigint FOR UPDATE`,
    [id, eventId],
  );
  return result.rows[0] ?? null;
}

export async function consumePreview(
  client: DbClient,
  id: string,
): Promise<void> {
  await client.query(
    "UPDATE team_previews SET consumed_at=clock_timestamp() WHERE id=$1::uuid",
    [id],
  );
}

export async function nextGeneration(
  client: DbClient,
  eventId: string,
): Promise<number> {
  const result = await client.query<{ generation: number }>(
    "SELECT COALESCE(MAX(generation),0)::int+1 AS generation FROM event_teams WHERE event_id=$1::bigint",
    [eventId],
  );
  return result.rows[0].generation;
}

export async function archiveActiveTeams(
  client: DbClient,
  eventId: string,
  actorId: string,
  reason: string,
): Promise<void> {
  await client.query(
    `UPDATE event_team_memberships SET active=false,ended_at=clock_timestamp(),ended_by=$2,end_reason=$3
     WHERE event_id=$1::bigint AND active`,
    [eventId, actorId, reason],
  );
  await client.query(
    `UPDATE event_teams SET active=false,ended_at=clock_timestamp() WHERE event_id=$1::bigint AND active`,
    [eventId],
  );
}

export async function createTeam(
  client: DbClient,
  eventId: string,
  generation: number,
  actorId: string,
  index: number,
  reason = "",
): Promise<string> {
  const result = await client.query<{ id: string }>(
    `INSERT INTO event_teams(event_id,generation,name,created_by,distribution_reason) VALUES($1::bigint,$2,$3,$4,$5) RETURNING id::text`,
    [eventId, generation, `Takım ${index + 1}`, actorId, reason],
  );
  return result.rows[0].id;
}

export async function addTeamMember(
  client: DbClient,
  eventId: string,
  teamId: string,
  member: TeamAssignment["members"][number],
): Promise<void> {
  await client.query(
    `INSERT INTO event_team_memberships(event_id,team_id,user_id,role_type)
     VALUES($1::bigint,$2::bigint,$3,$4)`,
    [eventId, teamId, member.userId, member.roleType],
  );
}

export async function findActiveTeamForUser(
  client: DbClient,
  eventId: string,
  userId: string,
) {
  const result = await client.query<Record<string, unknown>>(
    `SELECT t.id::text AS "teamId",t.name,t.description,t.emblem_shape AS "emblemShape",t.emblem_color AS "emblemColor",
            t.generation,tm.role_type AS "roleType",tm.id::text AS "membershipId"
     FROM event_team_memberships tm JOIN event_teams t ON t.event_id=tm.event_id AND t.id=tm.team_id
     JOIN event_memberships em ON em.event_id=tm.event_id AND em.user_id=tm.user_id AND em.role_code='participant'
     WHERE tm.event_id=$1::bigint AND tm.user_id=$2 AND tm.active AND t.active AND em.status='active' LIMIT 1`,
    [eventId, userId],
  );
  return result.rows[0] ?? null;
}

export async function listTeams(client: DbClient, eventId: string) {
  const result = await client.query<Record<string, unknown>>(
    `SELECT t.id::text AS "teamId",t.name,t.description,t.emblem_shape AS "emblemShape",t.emblem_color AS "emblemColor",
            t.generation,t.active,t.created_at::text AS "createdAt",
            count(tm.user_id) FILTER(WHERE tm.active AND em.status='active')::int AS "memberCount",
            count(tm.user_id) FILTER(WHERE tm.active AND em.status='active' AND tm.role_type='programmer')::int AS "programmerCount",
            count(tm.user_id) FILTER(WHERE tm.active AND em.status='active' AND tm.role_type='designer')::int AS "designerCount",
            CASE WHEN count(tm.user_id) FILTER(WHERE tm.active AND em.status='active')<COALESCE(settings.min_members,1)
               OR count(tm.user_id) FILTER(WHERE tm.active AND em.status='active' AND tm.role_type='programmer')<COALESCE(settings.min_programmers,0)
               OR count(tm.user_id) FILTER(WHERE tm.active AND em.status='active' AND tm.role_type='designer')<COALESCE(settings.min_designers,0)
              THEN 'Takım kuralları eksik; üye ayrılışını gözden geçirin.' ELSE NULL END AS warning,
            COALESCE(jsonb_agg(jsonb_build_object('userId',u.id,'name',COALESCE(NULLIF(up.display_name,''),u.name),
              'roleType',tm.role_type) ORDER BY u.name) FILTER (WHERE tm.active), '[]'::jsonb) AS members
     FROM event_teams t LEFT JOIN event_team_memberships tm ON tm.event_id=t.event_id AND tm.team_id=t.id
     LEFT JOIN "user" u ON u.id=tm.user_id LEFT JOIN user_profiles up ON up.user_id=u.id
     LEFT JOIN event_memberships em ON em.event_id=tm.event_id AND em.user_id=tm.user_id AND em.role_code='participant'
     LEFT JOIN event_team_settings settings ON settings.event_id=t.event_id
     WHERE t.event_id=$1::bigint AND t.active
     GROUP BY t.id,settings.min_members,settings.min_programmers,settings.min_designers ORDER BY t.id`,
    [eventId],
  );
  return result.rows;
}

export async function listActiveTeamMembers(
  client: DbClient,
  eventId: string,
  teamId: string,
) {
  const result = await client.query<Record<string, unknown>>(
    `SELECT tm.user_id AS "userId",COALESCE(NULLIF(up.display_name,''),u.name) AS name,tm.role_type AS "roleType"
     FROM event_team_memberships tm JOIN event_memberships em
       ON em.event_id=tm.event_id AND em.user_id=tm.user_id AND em.role_code='participant' AND em.status='active'
     JOIN "user" u ON u.id=tm.user_id LEFT JOIN user_profiles up ON up.user_id=u.id
     WHERE tm.event_id=$1::bigint AND tm.team_id=$2::bigint AND tm.active
     ORDER BY COALESCE(NULLIF(up.display_name,''),u.name)`,
    [eventId, teamId],
  );
  return result.rows;
}

export async function endTeamMember(
  client: DbClient,
  eventId: string,
  userId: string,
  actorId: string,
  reason: string,
): Promise<string | null> {
  const result = await client.query<{ teamId: string }>(
    `UPDATE event_team_memberships SET active=false,ended_at=clock_timestamp(),ended_by=$3,end_reason=$4
     WHERE event_id=$1::bigint AND user_id=$2 AND active RETURNING team_id::text AS "teamId"`,
    [eventId, userId, actorId, reason],
  );
  return result.rows[0]?.teamId ?? null;
}

export async function getInputSettings(client: DbClient, eventId: string) {
  const result = await client.query<{
    inputs: CreativeInput[];
    deadline: string | null;
    revision: number;
  }>(
    `SELECT inputs,deadline::text,revision FROM event_creative_input_settings WHERE event_id=$1::bigint`,
    [eventId],
  );
  return (
    result.rows[0] ?? {
      inputs: [
        { kind: "concept", count: 2 },
        { kind: "color", count: 2 },
        { kind: "sentence", count: 1 },
      ],
      deadline: null,
      revision: 0,
    }
  );
}

export async function saveInputSettings(
  client: DbClient,
  eventId: string,
  inputs: CreativeInput[],
  deadline: string | null,
): Promise<void> {
  await client.query(
    `INSERT INTO event_creative_input_settings(event_id,inputs,deadline) VALUES($1::bigint,$2::jsonb,$3::timestamptz)
    ON CONFLICT(event_id) DO UPDATE SET inputs=EXCLUDED.inputs,deadline=EXCLUDED.deadline,
      revision=event_creative_input_settings.revision+1,updated_at=clock_timestamp()`,
    [eventId, JSON.stringify(inputs), deadline],
  );
}

export async function saveInputResponse(
  client: DbClient,
  eventId: string,
  userId: string,
  values: CreativeInputEntry[],
): Promise<void> {
  await client.query(
    `INSERT INTO event_team_input_responses(event_id,user_id,values) VALUES($1::bigint,$2,$3::jsonb)
    ON CONFLICT(event_id,user_id) DO UPDATE SET values=EXCLUDED.values,updated_at=clock_timestamp()`,
    [eventId, userId, JSON.stringify(values)],
  );
}

export async function getInputResponse(
  client: DbClient,
  eventId: string,
  userId: string,
) {
  const result = await client.query<{ values: string[]; updatedAt: string }>(
    `SELECT values,updated_at::text AS "updatedAt" FROM event_team_input_responses WHERE event_id=$1::bigint AND user_id=$2`,
    [eventId, userId],
  );
  return result.rows[0] ?? null;
}

export async function listInputResponses(client: DbClient, eventId: string) {
  const result = await client.query<Record<string, unknown>>(
    `SELECT em.user_id AS "userId",COALESCE(NULLIF(up.display_name,''),u.name) AS name,r.values,r.updated_at::text AS "updatedAt"
     FROM event_memberships em JOIN "user" u ON u.id=em.user_id LEFT JOIN user_profiles up ON up.user_id=u.id
     LEFT JOIN event_team_input_responses r ON r.event_id=em.event_id AND r.user_id=em.user_id
     WHERE em.event_id=$1::bigint AND em.role_code='participant' AND em.status='active'
     ORDER BY name`,
    [eventId],
  );
  return result.rows;
}

export async function listTeamInputResponses(
  client: DbClient,
  eventId: string,
  teamId: string,
) {
  const result = await client.query<Record<string, unknown>>(
    `SELECT em.user_id AS "userId",COALESCE(NULLIF(up.display_name,''),u.name) AS name,
            r.values,r.updated_at::text AS "updatedAt"
     FROM event_team_memberships tm
     JOIN event_memberships em ON em.event_id=tm.event_id AND em.user_id=tm.user_id AND em.role_code='participant' AND em.status='active'
     JOIN "user" u ON u.id=em.user_id LEFT JOIN user_profiles up ON up.user_id=u.id
     LEFT JOIN event_team_input_responses r ON r.event_id=em.event_id AND r.user_id=em.user_id
     WHERE tm.event_id=$1::bigint AND tm.team_id=$2::bigint AND tm.active
     ORDER BY COALESCE(NULLIF(up.display_name,''),u.name)`,
    [eventId, teamId],
  );
  return result.rows;
}

export async function listEventCategories(client: DbClient, eventId: string) {
  const result = await client.query<{ category: string }>(
    `SELECT DISTINCT btrim(category) AS category FROM event_applications
     WHERE event_id=$1::bigint AND category IS NOT NULL AND btrim(category)<>''
     ORDER BY category`,
    [eventId],
  );
  return result.rows.map((row) => row.category);
}

export async function listTeamChangeHistory(client: DbClient, eventId: string) {
  const result = await client.query<Record<string, unknown>>(
    `SELECT h.id::text AS id,h.user_id AS "userId",
            COALESCE(NULLIF(target_profile.display_name,''),target.name) AS "userName",
            h.actor_user_id AS "actorUserId",COALESCE(NULLIF(actor_profile.display_name,''),actor.name) AS "actorName",
            h.from_team_id::text AS "fromTeamId",source.name AS "fromTeamName",
            h.to_team_id::text AS "toTeamId",destination.name AS "toTeamName",
            h.reason,h.changed_at::text AS "changedAt"
     FROM event_team_change_history h
     JOIN "user" target ON target.id=h.user_id LEFT JOIN user_profiles target_profile ON target_profile.user_id=target.id
     JOIN "user" actor ON actor.id=h.actor_user_id LEFT JOIN user_profiles actor_profile ON actor_profile.user_id=actor.id
     LEFT JOIN event_teams source ON source.event_id=h.event_id AND source.id=h.from_team_id
     LEFT JOIN event_teams destination ON destination.event_id=h.event_id AND destination.id=h.to_team_id
     WHERE h.event_id=$1::bigint ORDER BY h.changed_at DESC,h.id DESC`,
    [eventId],
  );
  return result.rows;
}

export async function listEndedTeamMemberships(client: DbClient, eventId: string) {
  const result = await client.query<Record<string, unknown>>(
    `SELECT tm.id::text AS id,tm.user_id AS "userId",
            COALESCE(NULLIF(target_profile.display_name,''),target.name) AS "userName",
            tm.team_id::text AS "teamId",t.name AS "teamName",
            tm.ended_by AS "actorUserId",COALESCE(NULLIF(actor_profile.display_name,''),actor.name) AS "actorName",
            tm.end_reason AS reason,tm.ended_at::text AS "endedAt"
     FROM event_team_memberships tm JOIN event_teams t ON t.event_id=tm.event_id AND t.id=tm.team_id
     JOIN "user" target ON target.id=tm.user_id LEFT JOIN user_profiles target_profile ON target_profile.user_id=target.id
     LEFT JOIN "user" actor ON actor.id=tm.ended_by LEFT JOIN user_profiles actor_profile ON actor_profile.user_id=actor.id
     WHERE tm.event_id=$1::bigint AND NOT tm.active
     ORDER BY tm.ended_at DESC NULLS LAST,tm.id DESC`,
    [eventId],
  );
  return result.rows;
}

export async function listTeamDistributionHistory(client: DbClient, eventId: string) {
  const result = await client.query<Record<string, unknown>>(
    `SELECT t.generation,t.id::text AS "teamId",t.name,t.distribution_reason AS reason,
            t.created_by AS "actorUserId",COALESCE(NULLIF(up.display_name,''),u.name) AS "actorName",
            t.created_at::text AS "createdAt",
            COALESCE(jsonb_agg(jsonb_build_object('userId',tm.user_id,'name',COALESCE(NULLIF(member_profile.display_name,''),member.name),'roleType',tm.role_type)
              ORDER BY COALESCE(NULLIF(member_profile.display_name,''),member.name)) FILTER(WHERE tm.id IS NOT NULL),'[]'::jsonb) AS members
     FROM event_teams t JOIN "user" u ON u.id=t.created_by LEFT JOIN user_profiles up ON up.user_id=u.id
     LEFT JOIN event_team_memberships tm ON tm.event_id=t.event_id AND tm.team_id=t.id
     LEFT JOIN "user" member ON member.id=tm.user_id LEFT JOIN user_profiles member_profile ON member_profile.user_id=member.id
     WHERE t.event_id=$1::bigint GROUP BY t.id,u.id,up.display_name
     ORDER BY t.generation DESC,t.id`,
    [eventId],
  );
  return result.rows;
}

export async function recordTeamChange(
  client: DbClient,
  eventId: string,
  userId: string,
  actorId: string,
  fromTeam: string | null,
  toTeam: string | null,
  reason: string,
): Promise<void> {
  await client.query(
    `INSERT INTO event_team_change_history(event_id,user_id,actor_user_id,from_team_id,to_team_id,reason)
    VALUES($1::bigint,$2,$3,$4::bigint,$5::bigint,$6)`,
    [eventId, userId, actorId, fromTeam, toTeam, reason],
  );
}
