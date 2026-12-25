import {
  authorizeEventAction,
  type AuthorizedEventContext,
} from "@/lib/auth/authorization-service";
import type { AuthenticatedPrincipal } from "@/lib/auth/roles";
import { AppError } from "@/lib/errors/app-error";
import type { DbClient } from "./team-repository";
import { hasActiveRole } from "./team-repository";

const EVENT_ROLES = [
  "organizer",
  "instructor",
  "assistant",
  "jury",
  "participant",
  "applicant",
];
export function hasAnyActiveEventRole(
  client: DbClient,
  eventId: string,
  userId: string,
) {
  return hasActiveRole(client, eventId, userId, EVENT_ROLES);
}

export async function authorizeWorkspaceRequest(
  principal: AuthenticatedPrincipal,
  slug: string,
): Promise<AuthorizedEventContext> {
  try {
    return await authorizeEventAction(principal, slug, "event:view_workspace");
  } catch (error) {
    const activeMembership = principal.eventMemberships.some(
      (membership) =>
        membership.eventSlug === slug && membership.status === "active",
    );
    if (
      error instanceof AppError &&
      error.code === "FORBIDDEN" &&
      !activeMembership &&
      !principal.globalRoles.includes("system_admin")
    )
      throw new AppError("NOT_FOUND", "Çalışma alanı bulunamadı.");
    throw error;
  }
}
