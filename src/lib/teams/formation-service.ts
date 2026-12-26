import { createHash, randomInt, randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { getDatabasePool } from "@/lib/db/pool";
import { authorizeEventAction } from "@/lib/auth/authorization-service";
import type { AuthenticatedPrincipal } from "@/lib/auth/roles";
import { AppError, toAppError } from "@/lib/errors/app-error";
import { enqueueOutboxEmail } from "@/lib/applications/outbox-repository";
import type {
  TeamAssignment,
  TeamCandidate,
  TeamRoleType,
  TeamSettings,
} from "./team-types";
import {
  addTeamMember,
  archiveActiveTeams,
  createTeam,
  createTeamPreview,
  consumePreview,
  deleteRoleOverride,
  endTeamMember,
  findActiveTeamForUser,
  getTeamSettings,
  hasActiveRole,
  listActiveTeamMembers,
  listTeamCandidates,
  listEventCategories,
  listEndedTeamMemberships,
  listTeamChangeHistory,
  listTeamDistributionHistory,
  listTeams,
  lockEvent,
  lockTeamPreview,
  nextGeneration,
  recordTeamChange,
  saveRoleOverride,
  saveTeamSettings,
} from "./team-repository";

const ROLE_TYPES: readonly TeamRoleType[] = ["programmer", "designer", "other"];
const invalidUnicode =
  /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?:^|[^\uD800-\uDBFF])[\uDC00-\uDFFF]/;
const object = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new AppError("VALIDATION_ERROR", "İstek gövdesi geçersiz.");
  return value as Record<string, unknown>;
};
const cleanText = (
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
const bounded = (
  value: unknown,
  min: number,
  max: number,
  label: string,
): number => {
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < min ||
    value > max
  )
    throw new AppError("VALIDATION_ERROR", `${label} geçersiz.`);
  return value;
};

async function beginEventTransaction<T>(
  eventId: string,
  actorId: string,
  work: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await getDatabasePool().connect();
  try {
    await client.query("BEGIN");
    await lockEvent(client, eventId);
    if (!(await hasActiveRole(client, eventId, actorId, ["organizer"]))) {
      throw new AppError(
        "FORBIDDEN",
        "Bu etkinlik işlemi için etkin organizatör üyeliği gerekir.",
      );
    }
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    if (error instanceof AppError) throw error;
    const code = (error as { code?: string })?.code;
    if (code === "23505")
      throw new AppError(
        "CONFLICT",
        "Takım üyeliği başka bir istek tarafından değiştirildi.",
      );
    throw toAppError(error, "INTERNAL", "Takım işlemi tamamlanamadı.");
  } finally {
    client.release();
  }
}

async function organizerEvent(principal: AuthenticatedPrincipal, slug: string) {
  return (await authorizeEventAction(principal, slug, "event:manage_settings"))
    .event;
}

function validateSettings(raw: unknown): Omit<TeamSettings, "revision"> {
  const b = object(raw),
    rawCategories = object(b.roleCategories),
    roleCategories: Record<string, TeamRoleType> = {};
  for (const [key, value] of Object.entries(rawCategories)) {
    const category = cleanText(key, 120, "Kategori", true);
    if (!ROLE_TYPES.includes(value as TeamRoleType))
      throw new AppError("VALIDATION_ERROR", "Kategori rolü geçersiz.");
    roleCategories[category] = value as TeamRoleType;
  }
  const input = {
    teamCount: bounded(b.teamCount, 1, 100, "Takım sayısı"),
    minMembers: bounded(b.minMembers, 1, 100, "En az üye"),
    maxMembers: bounded(b.maxMembers, 1, 100, "En çok üye"),
    minProgrammers: bounded(b.minProgrammers, 0, 100, "En az programcı"),
    minDesigners: bounded(b.minDesigners, 0, 100, "En az tasarımcı"),
    roleCategories,
  };
  if (input.minMembers > input.maxMembers)
    throw new AppError("VALIDATION_ERROR", "Üye sınırları geçersiz.");
  return input;
}

export async function getTeamManagement(
  principal: AuthenticatedPrincipal,
  slug: string,
) {
  const event = await organizerEvent(principal, slug),
    client = await getDatabasePool().connect();
  try {
    const settings = await getTeamSettings(client, event.id),
      participants = await listTeamCandidates(client, event.id, settings),
      teams = await listTeams(client, event.id),
      categories = await listEventCategories(client, event.id),
      changes = await listTeamChangeHistory(client, event.id),
      endedMemberships = await listEndedTeamMemberships(client, event.id),
      distributions = await listTeamDistributionHistory(client, event.id);
    return { settings, participants, teams, categories, changes, endedMemberships, distributions };
  } finally {
    client.release();
  }
}

export async function updateTeamSettings(
  principal: AuthenticatedPrincipal,
  slug: string,
  raw: unknown,
) {
  const event = await organizerEvent(principal, slug),
    settings = validateSettings(raw);
  return beginEventTransaction(event.id, principal.userId, async (client) => {
    await saveTeamSettings(client, event.id, settings);
    return { saved: true, settings: await getTeamSettings(client, event.id) };
  });
}

export async function setParticipantRole(
  principal: AuthenticatedPrincipal,
  slug: string,
  userIdRaw: unknown,
  roleRaw: unknown,
) {
  const event = await organizerEvent(principal, slug),
    userId = cleanText(userIdRaw, 200, "Katılımcı kimliği", true);
  if (
    roleRaw !== null &&
    roleRaw !== "" &&
    !ROLE_TYPES.includes(roleRaw as TeamRoleType)
  )
    throw new AppError("VALIDATION_ERROR", "Takım rolü geçersiz.");
  return beginEventTransaction(event.id, principal.userId, async (client) => {
    const settings = await getTeamSettings(client, event.id),
      candidates = await listTeamCandidates(client, event.id, settings),
      candidate = candidates.find((row) => row.userId === userId);
    if (!candidate)
      throw new AppError("NOT_FOUND", "Etkin katılımcı bulunamadı.");
    if (candidate.category)
      throw new AppError(
        "CONFLICT",
        "Başvurusu olan katılımcının rolü başvuru kategorisinden gelir.",
      );
    if (roleRaw === null || roleRaw === "")
      await deleteRoleOverride(client, event.id, userId);
    else
      await saveRoleOverride(
        client,
        event.id,
        userId,
        roleRaw as TeamRoleType,
        principal.userId,
      );
    await client.query(
      "UPDATE event_team_settings SET revision=revision+1,updated_at=clock_timestamp() WHERE event_id=$1::bigint",
      [event.id],
    );
    return { saved: true };
  });
}

function shuffle<T>(items: T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function distribution(
  settings: TeamSettings,
  candidates: TeamCandidate[],
): TeamAssignment[] {
  const { teamCount, minMembers, maxMembers, minProgrammers, minDesigners } =
      settings,
    total = candidates.length;
  const unresolved = candidates.filter((member) => !member.roleType);
  if (unresolved.length)
    throw new AppError(
      "CONFLICT",
      `Rolü belirlenmemiş katılımcı: ${unresolved.map((member) => member.name).join(", ")}.`,
    );
  if (total < teamCount * minMembers || total > teamCount * maxMembers)
    throw new AppError(
      "CONFLICT",
      `Kişi sayısı ${teamCount} takımın üye sınırlarına sığmıyor (${total} kişi).`,
    );
  const programmers = shuffle(
    candidates.filter((member) => member.roleType === "programmer"),
  );
  const designers = shuffle(
    candidates.filter((member) => member.roleType === "designer"),
  );
  if (programmers.length < teamCount * minProgrammers)
    throw new AppError(
      "CONFLICT",
      `Programcı yetersiz: ${programmers.length} kişi, en az ${teamCount * minProgrammers} gerekli.`,
    );
  if (designers.length < teamCount * minDesigners)
    throw new AppError(
      "CONFLICT",
      `Tasarımcı yetersiz: ${designers.length} kişi, en az ${teamCount * minDesigners} gerekli.`,
    );
  const sizes = Array.from(
    { length: teamCount },
    (_, index) =>
      Math.floor(total / teamCount) + (index < total % teamCount ? 1 : 0),
  );
  if (sizes.some((size) => size < minProgrammers + minDesigners))
    throw new AppError(
      "CONFLICT",
      "Takım büyüklüğü programcı ve tasarımcı alt sınırlarını birlikte karşılayamıyor.",
    );
  const teams = Array.from({ length: teamCount }, (_, teamIndex) => ({
    teamIndex,
    members: [] as TeamAssignment["members"],
  }));
  const remaining = [...candidates];
  for (const team of shuffle(teams)) {
    for (const role of ["programmer", "designer"] as const) {
      const count = role === "programmer" ? minProgrammers : minDesigners;
      for (let i = 0; i < count; i++) {
        const pool = role === "programmer" ? programmers : designers,
          member = pool.pop();
        if (!member)
          throw new AppError(
            "CONFLICT",
            role === "programmer"
              ? "Programcı yetersiz."
              : "Tasarımcı yetersiz.",
          );
        team.members.push({
          userId: member.userId,
          name: member.name,
          roleType: member.roleType!,
        });
        remaining.splice(
          remaining.findIndex((item) => item.userId === member.userId),
          1,
        );
      }
    }
  }
  const teamOrder = shuffle(teams);
  for (const member of shuffle(remaining)) {
    const available = teamOrder.filter(
      (team) => team.members.length < sizes[team.teamIndex],
    );
    if (!available.length)
      throw new AppError("CONFLICT", "Kişi sayısı takım sınırlarına sığmıyor.");
    available.sort((a, b) => a.members.length - b.members.length);
    const smallest = available.filter(
      (team) => team.members.length === available[0].members.length,
    );
    const team = smallest[randomInt(smallest.length)];
    team.members.push({
      userId: member.userId,
      name: member.name,
      roleType: member.roleType!,
    });
  }
  if (
    teams.some(
      (team) =>
        team.members.length < minMembers || team.members.length > maxMembers,
    )
  )
    throw new AppError("CONFLICT", "Takım büyüklüğü kuralı karşılanamadı.");
  return teams;
}

function fingerprint(
  settings: TeamSettings,
  candidates: TeamCandidate[],
): string {
  const content = {
    settings: {
      teamCount: settings.teamCount,
      minMembers: settings.minMembers,
      maxMembers: settings.maxMembers,
      minProgrammers: settings.minProgrammers,
      minDesigners: settings.minDesigners,
      roleCategories: settings.roleCategories,
      revision: settings.revision,
    },
    participants: candidates.map(
      ({ userId, category, roleType, roleSource, currentTeamId }) => ({
        userId,
        category,
        roleType,
        roleSource,
        currentTeamId: currentTeamId ?? null,
      }),
    ),
  };
  return createHash("sha256").update(JSON.stringify(content)).digest("hex");
}

export async function previewTeams(
  principal: AuthenticatedPrincipal,
  slug: string,
) {
  const event = await organizerEvent(principal, slug),
    client = await getDatabasePool().connect();
  try {
    await client.query("BEGIN");
    await lockEvent(client, event.id);
    if (
      !(await hasActiveRole(client, event.id, principal.userId, ["organizer"]))
    )
      throw new AppError("FORBIDDEN", "Etkin organizatör üyeliği gerekir.");
    const settings = await getTeamSettings(client, event.id),
      candidates = await listTeamCandidates(client, event.id, settings),
      assignments = distribution(settings, candidates);
    const id = randomUUID();
    await createTeamPreview(
      client,
      id,
      event.id,
      principal.userId,
      fingerprint(settings, candidates),
      assignments,
    );
    await client.query("COMMIT");
    return { previewId: id, assignments };
  } catch (error) {
    await client.query("ROLLBACK");
    if (error instanceof AppError) throw error;
    throw toAppError(error, "INTERNAL", "Takım ön izlemesi oluşturulamadı.");
  } finally {
    client.release();
  }
}

async function notifyParticipants(
  client: PoolClient,
  eventId: string,
  users: string[],
  type: "teams_finalized" | "team_membership_changed",
  dedupePrefix: string,
) {
  await client.query("SAVEPOINT team_notice");
  try {
    for (const userId of [...new Set(users)]) {
      const row = await client.query<{ email: string }>(
        `SELECT email FROM "user" WHERE id=$1`,
        [userId],
      );
      const email = row.rows[0]?.email?.trim().toLowerCase();
      if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) continue;
      await enqueueOutboxEmail(
        {
          deduplicationKey: `${dedupePrefix}:${userId}`,
          eventId,
          applicationId: null,
          recipientEmail: email,
          mailboxChannel: "event_notification",
          messageType: type,
          subject:
            type === "teams_finalized"
              ? "Takımınız oluşturuldu"
              : "Takım üyeliğiniz değişti",
          bodyText:
            type === "teams_finalized"
              ? "Etkinlikte takımınız oluşturuldu. Çalışma alanınızı açabilirsiniz."
              : "Etkinlikte takım üyeliğiniz değişti. Takım çalışma alanını kontrol edin.",
        },
        client,
      );
    }
    await client.query("RELEASE SAVEPOINT team_notice");
  } catch {
    await client.query("ROLLBACK TO SAVEPOINT team_notice");
    await client.query("RELEASE SAVEPOINT team_notice");
  }
}

export async function finalizeTeams(
  principal: AuthenticatedPrincipal,
  slug: string,
  previewIdRaw: unknown,
  reasonRaw?: unknown,
) {
  const event = await organizerEvent(principal, slug),
    previewId = cleanText(previewIdRaw, 64, "Ön izleme kimliği", true),
    reason = cleanText(reasonRaw ?? "", 1000, "Yeniden dağıtım gerekçesi");
  if (!/^[0-9a-f-]{36}$/i.test(previewId))
    throw new AppError("VALIDATION_ERROR", "Ön izleme kimliği geçersiz.");
  return beginEventTransaction(event.id, principal.userId, async (client) => {
    const preview = await lockTeamPreview(client, event.id, previewId);
    if (!preview || preview.createdBy !== principal.userId)
      throw new AppError("NOT_FOUND", "Ön izleme bulunamadı.");
    if (preview.consumedAt)
      throw new AppError("CONFLICT", "Bu ön izleme daha önce kesinleştirildi.");
    const settings = await getTeamSettings(client, event.id),
      candidates = await listTeamCandidates(client, event.id, settings);
    if (fingerprint(settings, candidates) !== preview.fingerprint)
      throw new AppError(
        "CONFLICT",
        "Katılımcı, rol veya takım ayarı değişti. Yeni ön izleme oluşturun.",
      );
    const current = distributionForSaved(
      preview.assignments,
      candidates,
      settings,
    );
    const existingTeams = await client.query<{ exists: boolean }>(
      "SELECT EXISTS(SELECT 1 FROM event_teams WHERE event_id=$1::bigint AND active) AS exists",
      [event.id],
    );
    if (existingTeams.rows[0]?.exists && !reason)
      throw new AppError(
        "VALIDATION_ERROR",
        "Kesinleşmiş takımları yeniden dağıtmak için gerekçe gereklidir.",
      );
    const generation = await nextGeneration(client, event.id);
    await archiveActiveTeams(
      client,
      event.id,
      principal.userId,
      reason || "İlk takım dağıtımı kesinleştirildi.",
    );
    const memberIds: string[] = [];
    for (const assignment of current) {
      const teamId = await createTeam(
        client,
        event.id,
        generation,
        principal.userId,
        assignment.teamIndex,
        reason,
      );
      for (const member of assignment.members) {
        await addTeamMember(client, event.id, teamId, member);
        memberIds.push(member.userId);
      }
    }
    await notifyParticipants(
      client,
      event.id,
      memberIds,
      "teams_finalized",
      `teams:${event.id}:generation:${generation}`,
    );
    await consumePreview(client, previewId);
    return {
      finalized: true,
      generation,
      teams: current.length,
      members: memberIds.length,
    };
  });
}

function distributionForSaved(
  raw: TeamAssignment[],
  candidates: TeamCandidate[],
  settings: TeamSettings,
): TeamAssignment[] {
  const ids = new Set(candidates.map((item) => item.userId)),
    seen = new Set<string>();
  if (!Array.isArray(raw) || raw.length !== settings.teamCount)
    throw new AppError(
      "CONFLICT",
      "Ön izleme ayarı geçersiz; yeniden oluşturun.",
    );
  const valid = raw.map((team, index) => {
    if (!team || team.teamIndex !== index || !Array.isArray(team.members))
      throw new AppError("CONFLICT", "Ön izleme geçersiz.");
    const members = team.members.map((member) => {
      const candidate = candidates.find((row) => row.userId === member.userId);
      if (
        !candidate ||
        !candidate.roleType ||
        candidate.roleType !== member.roleType ||
        seen.has(member.userId)
      )
        throw new AppError("CONFLICT", "Ön izleme katılımcıları güncel değil.");
      seen.add(member.userId);
      return {
        userId: member.userId,
        name: candidate.name,
        roleType: candidate.roleType,
      };
    });
    const programmers = members.filter(
        (member) => member.roleType === "programmer",
      ).length,
      designers = members.filter(
        (member) => member.roleType === "designer",
      ).length;
    if (
      members.length < settings.minMembers ||
      members.length > settings.maxMembers ||
      programmers < settings.minProgrammers ||
      designers < settings.minDesigners
    )
      throw new AppError(
        "CONFLICT",
        "Ön izleme takım kurallarını karşılamıyor.",
      );
    return { teamIndex: index, members };
  });
  if (seen.size !== ids.size)
    throw new AppError(
      "CONFLICT",
      "Ön izleme etkin katılımcıların tamamını içermiyor.",
    );
  const sizes = valid.map((team) => team.members.length);
  if (Math.max(...sizes) - Math.min(...sizes) > 1)
    throw new AppError(
      "CONFLICT",
      "Ön izleme takım büyüklükleri dengeli değil.",
    );
  return valid;
}

function teamRuleDeficits(
  members: Array<{ roleType?: unknown }>,
  settings: TeamSettings,
) {
  return [
    Math.max(0, settings.minMembers - members.length),
    Math.max(
      0,
      settings.minProgrammers -
        members.filter((member) => member.roleType === "programmer").length,
    ),
    Math.max(
      0,
      settings.minDesigners -
        members.filter((member) => member.roleType === "designer").length,
    ),
  ];
}

export async function changeTeamMember(
  principal: AuthenticatedPrincipal,
  slug: string,
  raw: unknown,
) {
  const event = await organizerEvent(principal, slug),
    body = object(raw),
    userId = cleanText(body.userId, 200, "Katılımcı kimliği", true),
    targetTeamId =
      body.targetTeamId === null || body.targetTeamId === ""
        ? null
        : cleanText(body.targetTeamId, 24, "Takım kimliği", true),
    reason = cleanText(body.reason, 1000, "Gerekçe", true);
  if (targetTeamId && !/^[1-9]\d{0,18}$/.test(targetTeamId))
    throw new AppError("VALIDATION_ERROR", "Takım kimliği geçersiz.");
  return beginEventTransaction(event.id, principal.userId, async (client) => {
    const settings = await getTeamSettings(client, event.id),
      candidates = await listTeamCandidates(client, event.id, settings),
      candidate = candidates.find((row) => row.userId === userId);
    if (!candidate)
      throw new AppError("NOT_FOUND", "Etkin katılımcı bulunamadı.");
    const current = await findActiveTeamForUser(client, event.id, userId),
      fromTeam = current ? String(current.teamId) : null;
    if (!fromTeam && !targetTeamId)
      throw new AppError("CONFLICT", "Katılımcı zaten takım dışında.");
    if (fromTeam === targetTeamId)
      throw new AppError("CONFLICT", "Katılımcı zaten bu takımda.");
    if (targetTeamId) {
      if (!candidate.roleType)
        throw new AppError(
          "CONFLICT",
          "Katılımcının takım rolü önce belirlenmelidir.",
        );
      const target = await client.query<{ active: boolean }>(
        `SELECT active FROM event_teams WHERE event_id=$1::bigint AND id=$2::bigint`,
        [event.id, targetTeamId],
      );
      if (!target.rows[0]?.active)
        throw new AppError("NOT_FOUND", "Etkin takım bulunamadı.");
    }
    const sourceMembers = fromTeam
      ? await listActiveTeamMembers(client, event.id, fromTeam)
      : [];
    const targetMembers = targetTeamId
      ? await listActiveTeamMembers(client, event.id, targetTeamId)
      : [];
    if (targetTeamId) {
      if (targetMembers.length + 1 > settings.maxMembers)
        throw new AppError("CONFLICT", "Takım en çok üye sınırını aşar.");
    }
    if (fromTeam) {
      const remaining = sourceMembers.filter((row) => row.userId !== userId),
        beforeDeficits = teamRuleDeficits(sourceMembers, settings),
        afterDeficits = teamRuleDeficits(remaining, settings);
      if (
        targetTeamId &&
        afterDeficits.some((value, index) => value > beforeDeficits[index])
      )
        throw new AppError(
          "CONFLICT",
          "Taşıma kaynak takımın eksiklerini büyüteceği için reddedildi.",
        );
      await endTeamMember(client, event.id, userId, principal.userId, reason);
    }
    if (targetTeamId)
      await addTeamMember(client, event.id, targetTeamId, {
        userId,
        name: candidate.name,
        roleType: candidate.roleType ?? "other",
      });
    await recordTeamChange(
      client,
      event.id,
      userId,
      principal.userId,
      fromTeam,
      targetTeamId,
      reason,
    );
    await notifyParticipants(
      client,
      event.id,
      [userId],
      "team_membership_changed",
      `team-change:${event.id}:${randomUUID()}`,
    );
    return { changed: true, fromTeamId: fromTeam, toTeamId: targetTeamId };
  });
}
