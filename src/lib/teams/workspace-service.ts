import type { PoolClient } from "pg";
import { getDatabasePool } from "@/lib/db/pool";
import { authorizeEventAction } from "@/lib/auth/authorization-service";
import type { AuthenticatedPrincipal } from "@/lib/auth/roles";
import { AppError, toAppError } from "@/lib/errors/app-error";
import {
  authorizeWorkspaceRequest,
  hasAnyActiveEventRole,
} from "./workspace-access";
import {
  findActiveTeamForUser,
  hasActiveRole,
  lockEvent,
} from "./team-repository";
import {
  createTeamDevlog,
  getTeamWorkspaceRows,
  jamHasStarted,
  saveTeamRepository,
  saveTeamTask,
  teamHasMember,
} from "./workspace-repository";

const invalidUnicode =
  /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?:^|[^\uD800-\uDBFF])[\uDC00-\uDFFF]/;
const object = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new AppError("VALIDATION_ERROR", "İstek gövdesi geçersiz.");
  return value as Record<string, unknown>;
};
const txt = (
  value: unknown,
  max: number,
  label: string,
  required = false,
): string => {
  if (
    typeof value !== "string" ||
    value.length > max ||
    value.includes("\0") ||
    invalidUnicode.test(value)
  )
    throw new AppError("VALIDATION_ERROR", `${label} geçersiz.`);
  const text = value.trim();
  if (required && !text)
    throw new AppError("VALIDATION_ERROR", `${label} gereklidir.`);
  return text;
};
function dbId(value: unknown, label: string, optional = false): string | null {
  if (optional && (value === null || value === undefined || value === ""))
    return null;
  const text = txt(value, 19, label, true);
  if (
    !/^[1-9]\d{0,18}$/.test(text) ||
    (text.length === 19 && text > "9223372036854775807")
  )
    throw new AppError("VALIDATION_ERROR", `${label} geçersiz.`);
  return text;
}
async function tx<T>(
  eventId: string,
  actorId: string,
  work: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await getDatabasePool().connect();
  try {
    await client.query("BEGIN");
    await lockEvent(client, eventId);
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    if (error instanceof AppError) throw error;
    const code = (error as { code?: string })?.code;
    if (code === "23503")
      throw new AppError("NOT_FOUND", "Takım veya üye bulunamadı.");
    if (code === "23505")
      throw new AppError("CONFLICT", "Takım verisi başka bir istekle değişti.");
    throw toAppError(
      error,
      "INTERNAL",
      "Takım çalışma alanı işlemi tamamlanamadı.",
    );
  } finally {
    client.release();
  }
}
async function selectedTeam(
  client: PoolClient,
  eventId: string,
  principal: AuthenticatedPrincipal,
  targetId: string | null,
  allowOrganizer = true,
) {
  const organizer =
    allowOrganizer &&
    (await hasActiveRole(client, eventId, principal.userId, ["organizer"]));
  if (organizer && targetId) {
    const exists = await client.query(
      `SELECT 1 FROM event_teams WHERE event_id=$1::bigint AND id=$2::bigint AND active`,
      [eventId, targetId],
    );
    if (exists.rowCount) return targetId;
    throw new AppError("NOT_FOUND", "Etkin takım bulunamadı.");
  }
  const member = await findActiveTeamForUser(client, eventId, principal.userId);
  if (!member || (targetId && String(member.teamId) !== targetId))
    throw new AppError("NOT_FOUND", "Takım çalışma alanı bulunamadı.");
  return String(member.teamId);
}

export async function getTeamWorkspace(
  principal: AuthenticatedPrincipal,
  slug: string,
  targetIdRaw?: unknown,
) {
  const context = await authorizeWorkspaceRequest(principal, slug),
    targetId = dbId(targetIdRaw, "Takım kimliği", true),
    client = await getDatabasePool().connect();
  try {
    const eventParticipant = await hasActiveRole(
      client,
      context.event.id,
      principal.userId,
      ["participant"],
    );
    const organizer = await hasActiveRole(
      client,
      context.event.id,
      principal.userId,
      ["organizer"],
    );
    if (!organizer && !eventParticipant)
      throw new AppError(
        (await hasAnyActiveEventRole(
          client,
          context.event.id,
          principal.userId,
        ))
          ? "FORBIDDEN"
          : "NOT_FOUND",
        "Bu takım çalışma alanı bulunamadı.",
      );
    const member = eventParticipant
      ? await findActiveTeamForUser(client, context.event.id, principal.userId)
      : null;
    if (eventParticipant && !member && !targetId)
      return {
        eventId: context.event.id,
        team: null,
        members: [],
        tasks: [],
        devlogs: [],
        repository: null,
        readOnly: false,
        noTeam: true,
      };
    const teamId = await selectedTeam(
      client,
      context.event.id,
      principal,
      targetId,
    ),
      data = await getTeamWorkspaceRows(client, context.event.id, teamId);
    if (!data)
      throw new AppError("NOT_FOUND", "Takım çalışma alanı bulunamadı.");
    return { ...data, eventId: context.event.id, readOnly: organizer && !eventParticipant };
  } finally {
    client.release();
  }
}

export async function listCurrentParticipantTeamEvents(
  principal: AuthenticatedPrincipal,
): Promise<Array<{ slug: string; name: string }>> {
  try {
    const result = await getDatabasePool().query<{ slug: string; name: string }>(
      `SELECT DISTINCT e.slug, e.name
       FROM event_memberships em
       JOIN events e ON e.id = em.event_id
       JOIN event_jam_settings jam ON jam.event_id = em.event_id
       JOIN event_team_memberships tm
         ON tm.event_id = em.event_id AND tm.user_id = em.user_id AND tm.active
       JOIN event_teams team
         ON team.event_id = tm.event_id AND team.id = tm.team_id AND team.active
       WHERE em.user_id = $1
         AND em.role_code = 'participant'
         AND em.status = 'active'
         AND e.status = 'published'
         AND jam.starts_at IS NOT NULL
         AND jam.starts_at <= clock_timestamp()
         AND (jam.ends_at IS NULL OR jam.ends_at > clock_timestamp())
       ORDER BY e.name, e.slug`,
      [principal.userId],
    );
    return result.rows;
  } catch (error) {
    throw toAppError(error, 'EVENTS_UNAVAILABLE', 'Süren yarışma alanları yüklenemedi.');
  }
}

export async function updateTeamProfile(
  principal: AuthenticatedPrincipal,
  slug: string,
  teamIdRaw: unknown,
  raw: unknown,
) {
  const context = await authorizeWorkspaceRequest(principal, slug),
    teamId = dbId(teamIdRaw, "Takım kimliği", true),
    b = object(raw);
  const input = {
    name: txt(b.name, 100, "Takım adı"),
    description: txt(b.description, 500, "Kısa açıklama"),
    shape: txt(b.emblemShape, 20, "Amblem biçimi", true),
    color: txt(b.emblemColor, 7, "Amblem rengi", true),
  };
  if (
    !["circle", "diamond", "hexagon", "star"].includes(input.shape) ||
    !/^#[0-9a-fA-F]{6}$/.test(input.color)
  )
    throw new AppError("VALIDATION_ERROR", "Amblem seçimi geçersiz.");
  return tx(context.event.id, principal.userId, async (client) => {
    if (
      !(await hasActiveRole(client, context.event.id, principal.userId, [
        "organizer",
        "participant",
      ]))
    )
      throw new AppError(
        (await hasAnyActiveEventRole(
          client,
          context.event.id,
          principal.userId,
        ))
          ? "FORBIDDEN"
          : "NOT_FOUND",
        "Takım profili bulunamadı.",
      );
    const target = await selectedTeam(
      client,
      context.event.id,
      principal,
      teamId,
    );
    if (
      !(await hasActiveRole(client, context.event.id, principal.userId, [
        "organizer",
      ])) &&
      !(await teamHasMember(client, context.event.id, target, principal.userId))
    )
      throw new AppError("NOT_FOUND", "Takım profili bulunamadı.");
    const result = await client.query(
      `UPDATE event_teams SET name=$3,description=$4,emblem_shape=$5,emblem_color=$6
      WHERE event_id=$1::bigint AND id=$2::bigint AND active`,
      [
        context.event.id,
        target,
        input.name,
        input.description,
        input.shape,
        input.color,
      ],
    );
    if (!result.rowCount)
      throw new AppError("NOT_FOUND", "Takım profili bulunamadı.");
    return { saved: true };
  });
}

export async function writeTeamTask(
  principal: AuthenticatedPrincipal,
  slug: string,
  raw: unknown,
) {
  const context = await authorizeWorkspaceRequest(principal, slug),
    b = object(raw),
    id = dbId(b.id, "Görev kimliği", true),
    title = txt(b.title, 200, "Görev başlığı", true),
    assigneeUserId = txt(b.assigneeUserId ?? "", 200, "Sorumlu üye") || null,
    status = b.status ?? "todo";
  if (!["todo", "doing", "done"].includes(String(status)))
    throw new AppError("VALIDATION_ERROR", "Görev durumu geçersiz.");
  return tx(context.event.id, principal.userId, async (client) => {
    if (
      !(await hasActiveRole(client, context.event.id, principal.userId, [
        "participant",
      ]))
    )
      throw new AppError(
        (await hasAnyActiveEventRole(
          client,
          context.event.id,
          principal.userId,
        ))
          ? "FORBIDDEN"
          : "NOT_FOUND",
        "Takım çalışma alanı bulunamadı.",
      );
    const team = await findActiveTeamForUser(
      client,
      context.event.id,
      principal.userId,
    );
    if (!team)
      throw new AppError("NOT_FOUND", "Takım çalışma alanı bulunamadı.");
    if (!(await jamHasStarted(client, context.event.id)))
      throw new AppError(
        "CONFLICT",
        "Yarışma başlamadan takım görevi yazılamaz.",
      );
    if (
      assigneeUserId &&
      !(await teamHasMember(
        client,
        context.event.id,
        String(team.teamId),
        assigneeUserId,
      ))
    )
      throw new AppError("NOT_FOUND", "Sorumlu üye bu takımda değil.");
    if (id) {
      const exists = await client.query(
        `SELECT 1 FROM event_team_tasks WHERE event_id=$1::bigint AND team_id=$2::bigint AND id=$3::bigint`,
        [context.event.id, team.teamId, id],
      );
      if (!exists.rowCount)
        throw new AppError("NOT_FOUND", "Görev bulunamadı.");
    }
    const taskId = await saveTeamTask(
      client,
      context.event.id,
      String(team.teamId),
      principal.userId,
      {
        id: id ?? undefined,
        title,
        assigneeUserId,
        status: status as "todo" | "doing" | "done",
      },
    );
    return { saved: true, id: taskId };
  });
}

export async function addTeamDevlog(
  principal: AuthenticatedPrincipal,
  slug: string,
  bodyRaw: unknown,
) {
  const context = await authorizeWorkspaceRequest(principal, slug),
    body = txt(bodyRaw, 5000, "Devlog metni", true);
  return tx(context.event.id, principal.userId, async (client) => {
    if (
      !(await hasActiveRole(client, context.event.id, principal.userId, [
        "participant",
      ]))
    )
      throw new AppError(
        (await hasAnyActiveEventRole(
          client,
          context.event.id,
          principal.userId,
        ))
          ? "FORBIDDEN"
          : "NOT_FOUND",
        "Takım çalışma alanı bulunamadı.",
      );
    const team = await findActiveTeamForUser(
      client,
      context.event.id,
      principal.userId,
    );
    if (!team)
      throw new AppError("NOT_FOUND", "Takım çalışma alanı bulunamadı.");
    if (!(await jamHasStarted(client, context.event.id)))
      throw new AppError("CONFLICT", "Yarışma başlamadan Devlog yazılamaz.");
    return {
      saved: true,
      id: await createTeamDevlog(
        client,
        context.event.id,
        String(team.teamId),
        principal.userId,
        body,
      ),
    };
  });
}

export async function updateTeamRepository(
  principal: AuthenticatedPrincipal,
  slug: string,
  urlRaw: unknown,
) {
  const context = await authorizeWorkspaceRequest(principal, slug),
    url = txt(urlRaw, 300, "GitHub bağlantısı", true);
  if (
    !/^https:\/\/github\.com\/[A-Za-z0-9_.-]{1,39}\/[A-Za-z0-9_.-]{1,100}$/.test(
      url,
    ) ||
    url.split("/").slice(-2).some((segment) => /^\.+$/.test(segment))
  )
    throw new AppError(
      "VALIDATION_ERROR",
      "GitHub bağlantısı https://github.com/sahip/depo biçiminde olmalıdır.",
    );
  return tx(context.event.id, principal.userId, async (client) => {
    if (
      !(await hasActiveRole(client, context.event.id, principal.userId, [
        "participant",
      ]))
    )
      throw new AppError(
        (await hasAnyActiveEventRole(
          client,
          context.event.id,
          principal.userId,
        ))
          ? "FORBIDDEN"
          : "NOT_FOUND",
        "Takım çalışma alanı bulunamadı.",
      );
    const team = await findActiveTeamForUser(
      client,
      context.event.id,
      principal.userId,
    );
    if (!team)
      throw new AppError("NOT_FOUND", "Takım çalışma alanı bulunamadı.");
    if (!(await jamHasStarted(client, context.event.id)))
      throw new AppError(
        "CONFLICT",
        "Yarışma başlamadan depo bağlantısı yazılamaz.",
      );
    await saveTeamRepository(
      client,
      context.event.id,
      String(team.teamId),
      principal.userId,
      url,
    );
    return { saved: true };
  });
}
