import type { PoolClient } from "pg";
import { getDatabasePool } from "@/lib/db/pool";
import { authorizeEventAction } from "@/lib/auth/authorization-service";
import type { AuthenticatedPrincipal } from "@/lib/auth/roles";
import { AppError, toAppError } from "@/lib/errors/app-error";
import {
  findActiveTeamForUser,
  hasActiveRole,
  lockEvent,
} from "@/lib/teams/team-repository";
import {
  authorizeWorkspaceRequest,
  hasAnyActiveEventRole,
} from "@/lib/teams/workspace-access";
import {
  extendJamEnd,
  getJamSettings,
  listJamExtensionHistory,
  newOpeningTimeWouldBeFuture,
  listJamMonitoring,
  notifyJamExtension,
  saveJamSettings,
} from "./jam-repository";

const invalidUnicode =
  /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?:^|[^\uD800-\uDBFF])[\uDC00-\uDFFF]/;
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new AppError("VALIDATION_ERROR", "İstek gövdesi geçersiz.");
  return value as Record<string, unknown>;
}
function text(value: unknown, max: number, label: string): string {
  if (
    typeof value !== "string" ||
    value.length > max ||
    value.includes("\0") ||
    invalidUnicode.test(value)
  )
    throw new AppError("VALIDATION_ERROR", `${label} geçersiz.`);
  return value.trim();
}
function localDate(
  value: unknown,
  label: string,
  optional = false,
): string | null {
  if (optional && (value === null || value === "")) return null;
  const raw = text(value, 32, label);
  if (
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(raw) ||
    Number(raw.slice(0, 4)) < 1900 ||
    Number(raw.slice(0, 4)) > 9999
  )
    throw new AppError(
      "VALIDATION_ERROR",
      `${label} Türkiye saatiyle geçerli bir tarih olmalıdır.`,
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
    throw new AppError("VALIDATION_ERROR", `${label} geçersiz.`);
  return new Date(`${raw}:00+03:00`).toISOString();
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
    if (!(await hasActiveRole(client, eventId, actorId, ["organizer"])))
      throw new AppError("FORBIDDEN", "Etkin organizatör üyeliği gerekir.");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    if (error instanceof AppError) throw error;
    throw toAppError(error, "INTERNAL", "Yarışma ayarı kaydedilemedi.");
  } finally {
    client.release();
  }
}

export async function getJamDashboard(
  principal: AuthenticatedPrincipal,
  slug: string,
) {
  const context = await authorizeWorkspaceRequest(principal, slug),
    client = await getDatabasePool().connect();
  try {
    const organizer = await hasActiveRole(
      client,
      context.event.id,
      principal.userId,
      ["organizer"],
    );
    const staff = await hasActiveRole(
      client,
      context.event.id,
      principal.userId,
      ["instructor", "assistant"],
    );
    const participant = await hasActiveRole(
      client,
      context.event.id,
      principal.userId,
      ["participant"],
    );
    let team = null;
    if (participant) {
      team = await findActiveTeamForUser(
        client,
        context.event.id,
        principal.userId,
      );
      if (!team && !organizer && !staff)
        throw new AppError("NOT_FOUND", "Yarışma alanı bulunamadı.");
    }
    if (!organizer && !staff && !participant)
      throw new AppError(
        (await hasAnyActiveEventRole(
          client,
          context.event.id,
          principal.userId,
        ))
          ? "FORBIDDEN"
          : "NOT_FOUND",
        "Yarışma alanı bulunamadı.",
      );
    const row = await getJamSettings(client, context.event.id),
      visible = organizer || Boolean(row?.revealed);
    const settings = row
      ? {
          themeVisible: visible,
          ...(visible
            ? { theme: row.theme, description: row.description }
            : {}),
          rules: row.rules,
          opensAt: row.opensAt,
          startsAt: row.startsAt,
          endsAt: row.endsAt,
          serverNow: row.serverNow,
        }
      : {
          themeVisible: organizer,
          rules: "",
          opensAt: null,
          startsAt: null,
          endsAt: null,
          serverNow: new Date().toISOString(),
          ...(organizer ? { theme: "", description: "" } : {}),
        };
    if (organizer)
      return {
        role: "organizer",
        settings,
        teams: await listJamMonitoring(client, context.event.id),
      };
    return {
      role: staff ? "staff" : "participant",
      settings,
      ...(team ? { team } : {}),
    };
  } finally {
    client.release();
  }
}

export async function updateJamSettings(
  principal: AuthenticatedPrincipal,
  slug: string,
  raw: unknown,
) {
  const context = await authorizeEventAction(
      principal,
      slug,
      "event:manage_settings",
    ),
    b = object(raw);
  const input = {
    theme: text(b.theme, 200, "Tema"),
    description: text(b.description, 5000, "Açıklama"),
    rules: text(b.rules, 10000, "Kurallar"),
    opensAt: localDate(b.opensAt, "Tema açılma zamanı", true),
    startsAt: localDate(b.startsAt, "Yarışma başlangıcı", true),
    endsAt: localDate(b.endsAt, "Yarışma bitişi", true),
  };
  if (
    input.startsAt &&
    input.endsAt &&
    Date.parse(input.endsAt) <= Date.parse(input.startsAt)
  )
    throw new AppError(
      "VALIDATION_ERROR",
      "Bitiş zamanı başlangıçtan sonra olmalıdır.",
    );
  return tx(context.event.id, principal.userId, async (client) => {
    const current = await getJamSettings(client, context.event.id);
    const sameInstant = (left: unknown, right: string | null) =>
      left == null || right == null
        ? left == null && right == null
        : Date.parse(String(left)) === Date.parse(right);
    const currentEnd = current?.endsAt
        ? Date.parse(String(current.endsAt))
        : null,
      newEnd = input.endsAt ? Date.parse(input.endsAt) : null,
      started = Boolean(
        current?.startsAt &&
          (await client.query<{ started: boolean }>(
            "SELECT starts_at<=clock_timestamp() AS started FROM event_jam_settings WHERE event_id=$1::bigint",
            [context.event.id],
          )).rows[0]?.started,
      );
    if (
      started &&
      (!sameInstant(current?.startsAt, input.startsAt) ||
        (currentEnd !== null && newEnd !== currentEnd) ||
        (currentEnd === null && newEnd !== null && newEnd <= Date.parse(String(current?.serverNow ?? ""))))
    )
      throw new AppError(
        "CONFLICT",
        !sameInstant(current?.startsAt, input.startsAt)
          ? "Yarışma başladıktan sonra başlangıç zamanı değiştirilemez."
          : "Yarışma başladıktan sonra bitiş yalnız bir kez girilebilir; sonraki değişiklikler gerekçeli süre uzatmayla yapılır.",
      );
    if (
      current?.revealed &&
      (!input.opensAt ||
        (await newOpeningTimeWouldBeFuture(client, input.opensAt)))
    )
      throw new AppError(
        "CONFLICT",
        "Açılmış tema yeniden gizlenemez veya ileri tarihe alınamaz.",
      );
    await saveJamSettings(client, context.event.id, input);
    return { saved: true };
  });
}

export async function extendJam(
  principal: AuthenticatedPrincipal,
  slug: string,
  raw: unknown,
) {
  const context = await authorizeEventAction(
      principal,
      slug,
      "event:manage_settings",
    ),
    b = object(raw),
    endsAt = localDate(b.endsAt, "Yeni bitiş zamanı"),
    reason = text(b.reason, 1000, "Gerekçe");
  if (!reason)
    throw new AppError("VALIDATION_ERROR", "Süre uzatma gerekçesi gereklidir.");
  return tx(context.event.id, principal.userId, async (client) => {
    const result = await extendJamEnd(
      client,
      context.event.id,
      endsAt!,
      principal.userId,
      reason,
    );
    if (!result) throw new AppError("NOT_FOUND", "Yarışma ayarı bulunamadı.");
    if (!result.allowed)
      throw new AppError(
        "CONFLICT",
        "Yeni bitiş zamanı önceki bitişten ileri olmalıdır.",
      );
    const revision = await client.query<{ revision: number }>(
      "SELECT extension_revision AS revision FROM event_jam_settings WHERE event_id=$1::bigint",
      [context.event.id],
    );
    await notifyJamExtension(
      client,
      context.event.id,
      Number(revision.rows[0].revision),
    );
    return { extended: true, previousEnd: result.previousEnd, endsAt };
  });
}

export async function getJamMonitor(
  principal: AuthenticatedPrincipal,
  slug: string,
) {
  const context = await authorizeEventAction(
      principal,
      slug,
      "event:manage_settings",
    ),
    client = await getDatabasePool().connect();
  try {
    return {
      settings: await getJamSettings(client, context.event.id),
      teams: await listJamMonitoring(client, context.event.id),
      history: await listJamExtensionHistory(client, context.event.id),
    };
  } finally {
    client.release();
  }
}
