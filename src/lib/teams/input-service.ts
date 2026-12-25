import type { PoolClient } from "pg";
import { getDatabasePool } from "@/lib/db/pool";
import { authorizeEventAction } from "@/lib/auth/authorization-service";
import type { AuthenticatedPrincipal } from "@/lib/auth/roles";
import { AppError, toAppError } from "@/lib/errors/app-error";
import {
  authorizeWorkspaceRequest,
  hasAnyActiveEventRole,
} from "./workspace-access";
import type { CreativeInput } from "./team-types";
import {
  findActiveTeamForUser,
  getInputResponse,
  getInputSettings,
  hasActiveRole,
  listInputResponses,
  lockEvent,
  saveInputResponse,
  saveInputSettings,
} from "./team-repository";

const INPUT_KINDS = ["concept", "color", "sentence"] as const;
const invalidUnicode =
  /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?:^|[^\uD800-\uDBFF])[\uDC00-\uDFFF]/;
function bodyObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new AppError("VALIDATION_ERROR", "İstek gövdesi geçersiz.");
  return value as Record<string, unknown>;
}
function text(
  value: unknown,
  max: number,
  label: string,
  required = false,
): string {
  if (
    typeof value !== "string" ||
    value.length > max ||
    value.includes("\0") ||
    invalidUnicode.test(value)
  )
    throw new AppError("VALIDATION_ERROR", `${label} geçersiz.`);
  const normalized = value.trim();
  if (required && !normalized)
    throw new AppError("VALIDATION_ERROR", `${label} gereklidir.`);
  return normalized;
}
function localIstanbul(value: unknown): string | null {
  if (value === null || value === "") return null;
  const raw = text(value, 32, "Son tarih", true);
  if (
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(raw) ||
    Number(raw.slice(0, 4)) < 1900 ||
    Number(raw.slice(0, 4)) > 9999
  )
    throw new AppError(
      "VALIDATION_ERROR",
      "Son tarih Türkiye saatiyle geçerli bir tarih olmalıdır.",
    );
  const [year, month, day, hour, minute] = raw.split(/[-T:]/).map(Number),
    check = new Date(Date.UTC(year, month - 1, day, hour, minute));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day ||
    check.getUTCHours() !== hour ||
    check.getUTCMinutes() !== minute
  )
    throw new AppError("VALIDATION_ERROR", "Son tarih geçersiz.");
  return new Date(`${raw}:00+03:00`).toISOString();
}
function validateInputs(value: unknown): CreativeInput[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 3)
    throw new AppError("VALIDATION_ERROR", "Girdi türleri geçersiz.");
  const seen = new Set<string>();
  return value.map((item) => {
    const row = bodyObject(item),
      kind = row.kind,
      count = row.count;
    if (
      typeof kind !== "string" ||
      !INPUT_KINDS.includes(kind as (typeof INPUT_KINDS)[number]) ||
      seen.has(kind)
    )
      throw new AppError("VALIDATION_ERROR", "Girdi türü geçersiz.");
    if (
      typeof count !== "number" ||
      !Number.isInteger(count) ||
      count < 1 ||
      count > 20
    )
      throw new AppError(
        "VALIDATION_ERROR",
        "Girdi sayısı 1 ile 20 arasında olmalıdır.",
      );
    seen.add(kind);
    return { kind: kind as CreativeInput["kind"], count };
  });
}
async function transaction<T>(
  eventId: string,
  actorId: string,
  allowedRoles: string[],
  work: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await getDatabasePool().connect();
  try {
    await client.query("BEGIN");
    await lockEvent(client, eventId);
    if (!(await hasActiveRole(client, eventId, actorId, allowedRoles)))
      throw new AppError(
        allowedRoles.includes("participant") &&
        !(await hasAnyActiveEventRole(client, eventId, actorId))
          ? "NOT_FOUND"
          : "FORBIDDEN",
        "Etkin üyeliğiniz bu işlem için uygun değil.",
      );
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    if (error instanceof AppError) throw error;
    throw toAppError(error, "INTERNAL", "Yaratıcı girdi işlemi tamamlanamadı.");
  } finally {
    client.release();
  }
}

export async function updateCreativeInputSettings(
  principal: AuthenticatedPrincipal,
  slug: string,
  raw: unknown,
) {
  const event = (
      await authorizeEventAction(principal, slug, "event:manage_settings")
    ).event,
    b = bodyObject(raw),
    inputs = validateInputs(b.inputs),
    deadline = localIstanbul(b.deadline);
  return transaction(
    event.id,
    principal.userId,
    ["organizer"],
    async (client) => {
      await saveInputSettings(client, event.id, inputs, deadline);
      return {
        saved: true,
        settings: await getInputSettings(client, event.id),
      };
    },
  );
}

export async function submitCreativeInputs(
  principal: AuthenticatedPrincipal,
  slug: string,
  raw: unknown,
) {
  const event = (await authorizeWorkspaceRequest(principal, slug)).event,
    b = bodyObject(raw);
  if (!Array.isArray(b.values) || b.values.length > 60)
    throw new AppError("VALIDATION_ERROR", "Yanıt listesi geçersiz.");
  const values = b.values.map((item) => text(item, 500, "Yanıt", true));
  return transaction(
    event.id,
    principal.userId,
    ["participant"],
    async (client) => {
      const settings = await getInputSettings(client, event.id),
        expected = settings.inputs.reduce((sum, item) => sum + item.count, 0);
      if (values.length !== expected)
        throw new AppError(
          "VALIDATION_ERROR",
          `Toplam ${expected} yanıt gereklidir.`,
        );
      const deadline = await client.query<{ open: boolean }>(
        `SELECT deadline IS NULL OR deadline>clock_timestamp() AS open
      FROM (SELECT deadline FROM event_creative_input_settings WHERE event_id=$1::bigint) config`,
        [event.id],
      );
      if (deadline.rows[0]?.open === false)
        throw new AppError("CONFLICT", "Yaratıcı girdi son tarihi geçti.");
      await saveInputResponse(client, event.id, principal.userId, values);
      return { saved: true, updatedAt: new Date().toISOString() };
    },
  );
}

export async function getCreativeInputs(
  principal: AuthenticatedPrincipal,
  slug: string,
) {
  const event = (await authorizeWorkspaceRequest(principal, slug)).event,
    client = await getDatabasePool().connect();
  try {
    const organizer = await hasActiveRole(client, event.id, principal.userId, [
      "organizer",
    ]);
    const participant = await hasActiveRole(
      client,
      event.id,
      principal.userId,
      ["participant"],
    );
    if (!organizer && !participant)
      throw new AppError(
        (await hasAnyActiveEventRole(client, event.id, principal.userId))
          ? "FORBIDDEN"
          : "NOT_FOUND",
        "Yaratıcı girdiler bulunamadı.",
      );
    const settings = await getInputSettings(client, event.id);
    if (organizer) {
      const responses = await listInputResponses(client, event.id),
        received = new Set(
          responses
            .filter((row) => Array.isArray(row.values))
            .map((row) => String(row.userId)),
        );
      const participants = await client.query<{ userId: string; name: string }>(
        `SELECT em.user_id AS "userId",COALESCE(NULLIF(up.display_name,''),u.name) AS name FROM event_memberships em
         JOIN "user" u ON u.id=em.user_id LEFT JOIN user_profiles up ON up.user_id=u.id
         WHERE em.event_id=$1::bigint AND em.role_code='participant' AND em.status='active' ORDER BY name`,
        [event.id],
      );
      return {
        settings,
        responses,
        missing: participants.rows.filter((row) => !received.has(row.userId)),
        isOrganizer: true,
        isParticipant: false,
      };
    }
    const own = await getInputResponse(client, event.id, principal.userId),
      current = await findActiveTeamForUser(client, event.id, principal.userId);
    const all = current ? await listInputResponses(client, event.id) : [];
    const visible = [];
    for (const row of all) {
      const membership = await findActiveTeamForUser(
        client,
        event.id,
        String(row.userId),
      );
      if (
        membership &&
        String(membership.teamId) === String(current?.teamId) &&
        Array.isArray(row.values)
      )
        visible.push(row);
    }
    return {
      settings,
      own,
      teamResponses: visible,
      isOrganizer: false,
      isParticipant: true,
    };
  } finally {
    client.release();
  }
}
