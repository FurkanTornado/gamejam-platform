import { createHmac, timingSafeEqual } from "node:crypto";
import { getDatabasePool } from "@/lib/db/pool";
import { AppError } from "@/lib/errors/app-error";
import type { AuthenticatedPrincipal } from "@/lib/auth/roles";
import { findActiveTeamForUser, hasActiveRole } from "@/lib/teams/team-repository";

const POSITIVE_BIGINT_RE = /^[1-9]\d{0,17}$/;

function previewKey() {
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!secret || secret.length < 32) {
    throw new AppError("INTERNAL", "Oyun ön izleme anahtarı yapılandırılmadı.");
  }
  return createHmac("sha256", secret).update("game-preview-purpose-v1").digest();
}

function sign(payload: string) {
  return createHmac("sha256", previewKey()).update(payload).digest("base64url");
}

async function isAccountActive(
  client: { query: <T extends Record<string, unknown>>(sql: string, params?: unknown[]) => Promise<{ rows: T[] }> },
  userId: string,
): Promise<boolean> {
  const result = await client.query<{ active: boolean }>(
    "SELECT EXISTS(SELECT 1 FROM user_profiles WHERE user_id = $1 AND account_status = 'active') AS active",
    [userId],
  );
  return result.rows[0]?.active ?? false;
}

async function hasPinnedJuryAccess(
  client: { query: <T extends Record<string, unknown>>(sql: string, params?: unknown[]) => Promise<{ rows: T[] }> },
  eventId: string,
  gameId: string,
  versionId: string,
  pinnedVersionId: string | null,
  teamId: string | null,
  userId: string,
): Promise<boolean> {
  if (!pinnedVersionId || pinnedVersionId !== versionId) return false;
  if (!(await hasActiveRole(client, eventId, userId, ["jury"]))) return false;
  if (teamId) {
    const ownTeam = await client.query<{ isMember: boolean }>(
      `SELECT EXISTS(
         SELECT 1 FROM event_team_memberships
         WHERE event_id = $1::bigint AND team_id = $2::bigint AND user_id = $3 AND active
       ) AS "isMember"`,
      [eventId, teamId, userId],
    );
    if (ownTeam.rows[0]?.isMember) return false;
  }
  const assigned = await client.query<{ allowed: boolean }>(
    `SELECT EXISTS(
       SELECT 1 FROM event_jury_assignments
       WHERE event_id = $1::bigint
         AND jury_user_id = $2
         AND active
         AND (scope = 'all' OR (scope = 'selected' AND game_id = $3::bigint))
     ) AS allowed`,
    [eventId, userId, gameId],
  );
  return assigned.rows[0]?.allowed ?? false;
}

export async function createGamePreviewToken(
  principal: AuthenticatedPrincipal,
  versionId: string,
): Promise<string> {
  if (typeof versionId !== "string" || !POSITIVE_BIGINT_RE.test(versionId)) {
    throw new AppError("VALIDATION_ERROR", "Oyun sürüm kimliği geçersiz.");
  }
  const db = getDatabasePool();
  const row = await db.query<{
    eventId: string;
    gameId: string;
    teamId: string | null;
    pinnedVersionId: string | null;
  }>(
    `SELECT v.event_id::text AS "eventId",
            g.id::text AS "gameId",
            g.team_id::text AS "teamId",
            g.pinned_version_id::text AS "pinnedVersionId"
     FROM event_game_versions v
     JOIN event_games g ON g.id = v.game_id AND g.event_id = v.event_id
     WHERE v.id = $1::bigint`,
    [versionId],
  );
  if (!row.rows[0]) throw new AppError("NOT_FOUND", "Oyun sürümü bulunamadı.");
  const game = row.rows[0];
  const client = await db.connect();
  try {
    if (!(await isAccountActive(client, principal.userId))) {
      throw new AppError("FORBIDDEN", "Etkin kullanıcı hesabı gerekir.");
    }
    const organizer = await hasActiveRole(client, game.eventId, principal.userId, ["organizer"]);
    const team = await findActiveTeamForUser(client, game.eventId, principal.userId);
    const isTeamMember = Boolean(team && team.teamId === game.teamId);
    const isJury =
      !organizer &&
      !isTeamMember &&
      (await hasPinnedJuryAccess(
        client,
        game.eventId,
        game.gameId,
        versionId,
        game.pinnedVersionId,
        game.teamId,
        principal.userId,
      ));
    if (!organizer && !isTeamMember && !isJury) {
      throw new AppError("FORBIDDEN", "Bu sürüm için ön izleme yetkiniz yok.");
    }
  } finally {
    client.release();
  }
  const payload = Buffer.from(
    JSON.stringify({
      userId: principal.userId,
      versionId,
      expiresAt: Date.now() + 60 * 60 * 1000,
    }),
  ).toString("base64url");
  return `${payload}.${sign(payload)}`;
}

export async function authorizeGameVersionPath(
  versionId: string,
  token: string | null,
): Promise<{ public: boolean; userId?: string }> {
  if (typeof versionId !== "string" || !POSITIVE_BIGINT_RE.test(versionId)) {
    throw new AppError("NOT_FOUND", "Oyun sürümü bulunamadı.");
  }
  const client = await getDatabasePool().connect();
  try {
    const row = await client.query<{
      eventId: string;
      gameId: string;
      teamId: string | null;
      pinnedVersionId: string | null;
      published: boolean;
    }>(
      `SELECT v.event_id::text AS "eventId",
              g.id::text AS "gameId",
              g.team_id::text AS "teamId",
              g.pinned_version_id::text AS "pinnedVersionId",
              g.published_version_id = v.id AS published
       FROM event_game_versions v
       JOIN event_games g ON g.id = v.game_id AND g.event_id = v.event_id
       WHERE v.id = $1::bigint`,
      [versionId],
    );
    const game = row.rows[0];
    if (!game) throw new AppError("NOT_FOUND", "Oyun sürümü bulunamadı.");
    if (game.published) return { public: true };
    if (!token) throw new AppError("NOT_FOUND", "Oyun sürümü bulunamadı.");
    const [payload, signature, extra] = token.split(".");
    if (!payload || !signature || extra) throw new AppError("NOT_FOUND", "Oyun sürümü bulunamadı.");
    const expected = Buffer.from(sign(payload), "base64url");
    const actual = Buffer.from(signature, "base64url");
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
      throw new AppError("NOT_FOUND", "Oyun sürümü bulunamadı.");
    }
    let claims: { userId?: unknown; versionId?: unknown; expiresAt?: unknown };
    try {
      claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    } catch {
      throw new AppError("NOT_FOUND", "Oyun sürümü bulunamadı.");
    }
    if (
      claims.versionId !== versionId ||
      typeof claims.userId !== "string" ||
      typeof claims.expiresAt !== "number" ||
      claims.expiresAt <= Date.now() ||
      claims.expiresAt > Date.now() + 60 * 60 * 1000 + 5000
    ) {
      throw new AppError("NOT_FOUND", "Oyun sürümü bulunamadı.");
    }
    if (!(await isAccountActive(client, claims.userId))) {
      throw new AppError("NOT_FOUND", "Oyun sürümü bulunamadı.");
    }
    const organizer = await hasActiveRole(client, game.eventId, claims.userId, ["organizer"]);
    const team = await findActiveTeamForUser(client, game.eventId, claims.userId);
    const isTeamMember = Boolean(team && game.teamId && team.teamId === game.teamId);
    const isJury =
      !organizer &&
      !isTeamMember &&
      (await hasPinnedJuryAccess(
        client,
        game.eventId,
        game.gameId,
        versionId,
        game.pinnedVersionId,
        game.teamId,
        claims.userId,
      ));
    if (!organizer && !isTeamMember && !isJury) {
      throw new AppError("NOT_FOUND", "Oyun sürümü bulunamadı.");
    }
    return { public: false, userId: claims.userId };
  } finally {
    client.release();
  }
}
