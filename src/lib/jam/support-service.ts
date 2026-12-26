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
  changeSupportTicket,
  createSupportTicket,
  listSupportTickets,
} from "./support-repository";

const invalidUnicode =
  /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?:^|[^\uD800-\uDBFF])[\uDC00-\uDFFF]/;
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new AppError("VALIDATION_ERROR", "İstek gövdesi geçersiz.");
  return value as Record<string, unknown>;
}
function txt(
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
  const out = value.trim();
  if (required && !out)
    throw new AppError("VALIDATION_ERROR", `${label} gereklidir.`);
  return out;
}
function id(value: unknown): string {
  const out = txt(value, 19, "Talep kimliği", true);
  if (
    !/^[1-9]\d{0,18}$/.test(out) ||
    (out.length === 19 && out > "9223372036854775807")
  )
    throw new AppError("VALIDATION_ERROR", "Talep kimliği geçersiz.");
  return out;
}
async function tx<T>(
  eventId: string,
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
    throw toAppError(error, "INTERNAL", "Destek talebi işlemi tamamlanamadı.");
  } finally {
    client.release();
  }
}

export async function getSupportTickets(
  principal: AuthenticatedPrincipal,
  slug: string,
) {
  const event = (await authorizeWorkspaceRequest(principal, slug)).event,
    client = await getDatabasePool().connect();
  try {
    const staff = await hasActiveRole(client, event.id, principal.userId, [
      "organizer",
      "instructor",
      "assistant",
    ]);
    if (staff) {
      const staffMembers = await client.query<Record<string, unknown>>(
        `SELECT DISTINCT em.user_id AS "userId",COALESCE(NULLIF(up.display_name,''),u.name) AS name,em.role_code AS "roleCode"
         FROM event_memberships em JOIN "user" u ON u.id=em.user_id LEFT JOIN user_profiles up ON up.user_id=u.id
         WHERE em.event_id=$1::bigint AND em.status='active' AND em.role_code IN ('organizer','instructor','assistant') ORDER BY name`,
        [event.id],
      );
      return {
        eventId: event.id,
        tickets: await listSupportTickets(client, event.id, null),
        staff: true,
        staffMembers: staffMembers.rows,
      };
    }
    if (
      !(await hasActiveRole(client, event.id, principal.userId, [
        "participant",
      ]))
    )
      throw new AppError(
        (await hasAnyActiveEventRole(client, event.id, principal.userId))
          ? "FORBIDDEN"
          : "NOT_FOUND",
        "Destek talepleri bulunamadı.",
      );
    const team = await findActiveTeamForUser(
      client,
      event.id,
      principal.userId,
    );
    if (!team) throw new AppError("NOT_FOUND", "Destek talepleri bulunamadı.");
    return {
      eventId: event.id,
      tickets: await listSupportTickets(client, event.id, String(team.teamId)),
      staff: false,
      staffMembers: [],
    };
  } finally {
    client.release();
  }
}

export async function createSupportRequest(
  principal: AuthenticatedPrincipal,
  slug: string,
  raw: unknown,
) {
  const event = (await authorizeWorkspaceRequest(principal, slug)).event,
    b = object(raw),
    subject = txt(b.subject, 200, "Başlık", true);
  return tx(event.id, async (client) => {
    if (
      !(await hasActiveRole(client, event.id, principal.userId, [
        "participant",
      ]))
    )
      throw new AppError(
        (await hasAnyActiveEventRole(client, event.id, principal.userId))
          ? "FORBIDDEN"
          : "NOT_FOUND",
        "Destek talebi bulunamadı.",
      );
    const team = await findActiveTeamForUser(
      client,
      event.id,
      principal.userId,
    );
    if (!team)
      throw new AppError("NOT_FOUND", "Takım çalışma alanı bulunamadı.");
    const ticketId = await createSupportTicket(
      client,
      event.id,
      String(team.teamId),
      principal.userId,
      subject,
    );
    return { created: true, id: ticketId };
  });
}

export async function manageSupportRequest(
  principal: AuthenticatedPrincipal,
  slug: string,
  raw: unknown,
) {
  const event = (await authorizeWorkspaceRequest(principal, slug)).event,
    b = object(raw),
    ticketId = id(b.ticketId),
    action = b.action;
  if (!["assign", "answer", "close", "reopen"].includes(String(action)))
    throw new AppError("VALIDATION_ERROR", "Talep işlemi geçersiz.");
  return tx(event.id, async (client) => {
    if (
      !(await hasActiveRole(client, event.id, principal.userId, [
        "organizer",
        "instructor",
        "assistant",
      ]))
    )
      throw new AppError("FORBIDDEN", "Destek talebi yetkisi gerekir.");
    let value = "";
    if (action === "assign") {
      value = txt(b.assignedTo ?? "", 200, "Atanan kişi");
      if (
        value &&
        !(await hasActiveRole(client, event.id, value, [
          "organizer",
          "instructor",
          "assistant",
        ]))
      )
        throw new AppError("NOT_FOUND", "Etkin destek görevlisi bulunamadı.");
    } else if (action === "answer") value = txt(b.message, 5000, "Yanıt", true);
    const historyAction =
      action === "assign"
        ? "assigned"
        : action === "answer"
          ? "answered"
          : action === "close"
            ? "closed"
            : "reopened";
    const changed = await changeSupportTicket(
      client,
      event.id,
      ticketId,
      principal.userId,
      historyAction,
      value,
    );
    if (!changed)
      throw new AppError(
        "CONFLICT",
        "Destek talebi bulunamadı veya durumu değiştirilemiyor.",
      );
    return { updated: true };
  });
}
