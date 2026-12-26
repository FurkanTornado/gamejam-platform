import type { PoolClient } from "pg";
import { getDatabasePool } from "@/lib/db/pool";
import { authorizeEventAction } from "@/lib/auth/authorization-service";
import type { AuthenticatedPrincipal } from "@/lib/auth/roles";
import { AppError, toAppError } from "@/lib/errors/app-error";
import {
  authorizeWorkspaceRequest,
  hasAnyActiveEventRole,
} from "./workspace-access";
import type { CreativeInput, CreativeInputEntry } from "./team-types";
import {
  findActiveTeamForUser,
  getInputResponse,
  getInputSettings,
  hasActiveRole,
  listInputResponses,
  listTeamInputResponses,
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
function normalizeEntries(
  raw: unknown,
  prompts: CreativeInput[],
): CreativeInputEntry[] {
  if (!Array.isArray(raw)) return [];
  if (raw.every((item) => typeof item === "string")) {
    let position = 0;
    return prompts.map((prompt) => {
      const values = raw.slice(position, position + prompt.count) as string[];
      position += prompt.count;
      return { kind: prompt.kind, values };
    });
  }
  return raw.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const row = item as { kind?: unknown; values?: unknown };
    if (
      typeof row.kind === "string" &&
      INPUT_KINDS.includes(row.kind as (typeof INPUT_KINDS)[number]) &&
      Array.isArray(row.values) &&
      row.values.every((value) => typeof value === "string")
    ) return [{ kind: row.kind as CreativeInput["kind"], values: row.values as string[] }];
    return [];
  });
}
function missingFor(entries: CreativeInputEntry[], prompts: CreativeInput[]) {
  return prompts.flatMap((prompt) => {
    const provided = entries.find((entry) => entry.kind === prompt.kind)?.values ?? [];
    const missingCount = Math.max(
      0,
      prompt.count - provided.slice(0, prompt.count).filter((value) => value.trim()).length,
    );
    return missingCount ? [{ kind: prompt.kind, count: missingCount }] : [];
  });
}
function validateResponse(raw: unknown, prompts: CreativeInput[]): CreativeInputEntry[] {
  if (!Array.isArray(raw) || raw.length > 60)
    throw new AppError("VALIDATION_ERROR", "Yanıt listesi geçersiz.");
  if (raw.every((item) => typeof item === "string")) {
    const expected = prompts.reduce((sum, prompt) => sum + prompt.count, 0);
    if (raw.length !== expected)
      throw new AppError("VALIDATION_ERROR", `Toplam ${expected} yanıt gereklidir.`);
    const clean = raw.map((item) => text(item, 500, "Yanıt", true));
    let position = 0;
    return prompts.map((prompt) => {
      const values = clean.slice(position, position + prompt.count);
      position += prompt.count;
      return { kind: prompt.kind, values };
    });
  }
  const parsed = raw.map((item) => {
    const row = bodyObject(item);
    if (
      typeof row.kind !== "string" ||
      !INPUT_KINDS.includes(row.kind as (typeof INPUT_KINDS)[number]) ||
      !Array.isArray(row.values) ||
      row.values.length > 20
    )
      throw new AppError("VALIDATION_ERROR", "Yanıt türü veya sayısı geçersiz.");
    return {
      kind: row.kind as CreativeInput["kind"],
      values: row.values.map((value) => text(value, 500, "Yanıt")),
    };
  });
  const seen = new Set<string>();
  for (const prompt of prompts) {
    const entry = parsed.find((item) => item.kind === prompt.kind);
    if (!entry || seen.has(prompt.kind) || entry.values.length !== prompt.count)
      throw new AppError("VALIDATION_ERROR", "Her girdi türü için ayardaki sayıda yanıt gereklidir.");
    seen.add(prompt.kind);
  }
  if (parsed.length !== prompts.length)
    throw new AppError("VALIDATION_ERROR", "Yanıt türleri güncel ayarla eşleşmiyor.");
  return prompts.map((prompt) => parsed.find((entry) => entry.kind === prompt.kind)!);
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
      const previous = await getInputSettings(client, event.id),
        responses = await listInputResponses(client, event.id);
      for (const response of responses) {
        if (!Array.isArray(response.values) || response.values.length === 0) continue;
        const entries = normalizeEntries(response.values, previous.inputs);
        await saveInputResponse(client, event.id, String(response.userId), entries);
      }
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
  return transaction(
    event.id,
    principal.userId,
    ["participant"],
    async (client) => {
      const settings = await getInputSettings(client, event.id),
        submitted = validateResponse(b.values, settings.inputs),
        existing = await getInputResponse(client, event.id, principal.userId),
        oldEntries = normalizeEntries(existing?.values, settings.inputs),
        merged = oldEntries.filter((entry) => !settings.inputs.some((prompt) => prompt.kind === entry.kind));
      for (const entry of submitted) {
        const old = oldEntries.find((item) => item.kind === entry.kind),
          prompt = settings.inputs.find((item) => item.kind === entry.kind)!;
        merged.push({
          kind: entry.kind,
          values: [
            ...entry.values,
            ...(old?.values.slice(prompt.count) ?? []),
          ],
        });
      }
      const deadline = await client.query<{ open: boolean }>(
        `SELECT deadline IS NULL OR deadline>clock_timestamp() AS open
      FROM (SELECT deadline FROM event_creative_input_settings WHERE event_id=$1::bigint) config`,
        [event.id],
      );
      if (deadline.rows[0]?.open === false)
        throw new AppError("CONFLICT", "Yaratıcı girdi son tarihi geçti.");
      await saveInputResponse(client, event.id, principal.userId, merged);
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
        byUser = new Map(
          responses.map((row) => [String(row.userId), normalizeEntries(row.values, settings.inputs)]),
        );
      const participants = await client.query<{ userId: string; name: string }>(
        `SELECT em.user_id AS "userId",COALESCE(NULLIF(up.display_name,''),u.name) AS name FROM event_memberships em
         JOIN "user" u ON u.id=em.user_id LEFT JOIN user_profiles up ON up.user_id=u.id
         WHERE em.event_id=$1::bigint AND em.role_code='participant' AND em.status='active' ORDER BY name`,
        [event.id],
      );
      return {
        settings,
        responses: responses.map((row) => ({
          ...row,
          entries: normalizeEntries(row.values, settings.inputs),
          missingInputs: missingFor(byUser.get(String(row.userId)) ?? [], settings.inputs),
        })),
        missing: participants.rows.flatMap((row) => {
          const missingInputs = missingFor(byUser.get(String(row.userId)) ?? [], settings.inputs);
          return missingInputs.length ? [{ ...row, missingInputs }] : [];
        }),
        isOrganizer: true,
        isParticipant: false,
      };
    }
    const rawOwn = await getInputResponse(client, event.id, principal.userId),
      current = await findActiveTeamForUser(client, event.id, principal.userId);
    const ownEntries = normalizeEntries(rawOwn?.values, settings.inputs),
      own = rawOwn ? { ...rawOwn, entries: ownEntries, missingInputs: missingFor(ownEntries, settings.inputs) } : null,
      visible = current
        ? (await listTeamInputResponses(client, event.id, String(current.teamId))).map((row) => ({
            ...row,
            entries: normalizeEntries(row.values, settings.inputs),
          }))
        : [];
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
