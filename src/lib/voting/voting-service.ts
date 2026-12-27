import type { PoolClient } from 'pg';
import { getDatabasePool } from '@/lib/db/pool';
import { AppError, toAppError } from '@/lib/errors/app-error';
import type { AuthenticatedPrincipal } from '@/lib/auth/roles';
import { findEventBySlugForAuth } from '@/lib/auth/auth-repository';
import { findVisibleEventBySlugForPrincipal } from '@/lib/events/event-repository';
import { findActiveTeamForUser, hasActiveRole, lockEvent } from '@/lib/teams/team-repository';
import { parseIstanbulTimestampInput } from '@/lib/jury/jury-service';
import {
  computeShortLivedIpHmac,
  enforceRateLimit,
  extractClientIpForHmac,
  purgeExpiredVoteIpHashes,
} from './rate-limit';
import {
  getUserActiveVote,
  getVotingSettings,
  isResultsPublishedForEvent,
  isVoterVotingBlocked,
  listOrganizerVoteHistory,
  listOrganizerVotes,
  listVotableGames,
  upsertVotingSettings,
} from './voting-repository';

const POSITIVE_BIGINT_RE = /^[1-9]\d{0,17}$/;
const INVALID_UNICODE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?:^|[^\uD800-\uDBFF])[\uDC00-\uDFFF]/;

function parseId(value: unknown, label: string): string {
  if (typeof value !== 'string' || !POSITIVE_BIGINT_RE.test(value)) {
    throw new AppError('VALIDATION_ERROR', `${label} geçersiz.`);
  }
  return value;
}

function parseReason(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.includes('\0') || INVALID_UNICODE.test(value)) {
    throw new AppError('VALIDATION_ERROR', `${label} geçersiz.`);
  }
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 1000) {
    throw new AppError('VALIDATION_ERROR', `${label} gereklidir (1–1000 karakter).`);
  }
  return trimmed;
}

async function withEventTx<T>(eventId: string, work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await getDatabasePool().connect();
  try {
    await client.query('BEGIN');
    await lockEvent(client, eventId);
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    if (error instanceof AppError) throw error;
    throw toAppError(error, 'INTERNAL', 'Oylama işlemi tamamlanamadı.');
  } finally {
    client.release();
  }
}

async function requireOrganizerForEvent(principal: AuthenticatedPrincipal, slug: string) {
  const event = await findEventBySlugForAuth(slug.trim());
  if (!event) throw new AppError('NOT_FOUND', 'Etkinlik bulunamadı.');
  const client = await getDatabasePool().connect();
  try {
    const isAdmin = principal.globalRoles.includes('system_admin');
    const isOrg = await hasActiveRole(client, event.id, principal.userId, ['organizer']);
    if (!isAdmin && !isOrg) {
      const hasAny = await hasActiveRole(client, event.id, principal.userId, [
        'instructor', 'assistant', 'jury', 'participant', 'applicant',
      ]);
      throw new AppError(hasAny ? 'FORBIDDEN' : 'NOT_FOUND', hasAny ? 'Bu işlem için organizatör yetkisi gerekir.' : 'Etkinlik bulunamadı.');
    }
    return event;
  } finally {
    client.release();
  }
}

export async function getPublicVotingPageData(
  slug: string,
  principal: AuthenticatedPrincipal | null,
) {
  const event = await findVisibleEventBySlugForPrincipal(slug.trim(), principal);
  if (!event) return null;

  const client = await getDatabasePool().connect();
  try {
    const settings = await getVotingSettings(client, event.id);
    const resultsPublished = await isResultsPublishedForEvent(client, event.id);
    const games = await listVotableGames(client, event.id, resultsPublished);
    let ownTeamId: string | null = null;
    let myVote = null;
    let votingBlocked = false;
    if (principal) {
      const team = await findActiveTeamForUser(client, event.id, principal.userId);
      ownTeamId = (team?.teamId as string | undefined) ?? null;
      myVote = await getUserActiveVote(client, event.id, principal.userId);
      votingBlocked = await isVoterVotingBlocked(client, event.id, principal.userId);
    }

    return {
      event: { slug: event.slug, name: event.name, status: event.status },
      settings,
      resultsPublished,
      votingBlocked,
      games: games.map((g) => ({
        gameId: g.gameId,
        slug: g.slug,
        title: g.title,
        shortDescription: g.shortDescription,
        teamName: g.teamName,
        versionNumber: g.versionNumber,
        hasCover: g.hasCover,
        hasHtml5: g.hasHtml5,
        genre: g.genre,
        voteCount: resultsPublished ? g.voteCount : null,
        isOwnTeam: ownTeamId !== null && g.teamId === ownTeamId,
      })),
      myVote,
    };
  } finally {
    client.release();
  }
}

export async function castOrMoveVote(
  principal: AuthenticatedPrincipal,
  slug: string,
  body: unknown,
  headers: Headers,
) {
  const event = await findVisibleEventBySlugForPrincipal(slug.trim(), principal);
  if (!event) throw new AppError('NOT_FOUND', 'Etkinlik bulunamadı.');
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new AppError('VALIDATION_ERROR', 'İstek gövdesi geçersiz.');
  }
  const gameId = parseId((body as Record<string, unknown>).gameId, 'Oyun kimliği');

  // Abuse protection: keyed HMAC rate limits (no raw IP stored)
  await purgeExpiredVoteIpHashes();
  await enforceRateLimit({
    scope: 'vote_user',
    rawKey: `${event.id}:${principal.userId}`,
    limit: 30,
    windowSeconds: 900,
  });
  await enforceRateLimit({
    scope: 'vote_ip',
    rawKey: `${event.id}:${extractClientIpForHmac(headers)}`,
    limit: 60,
    windowSeconds: 900,
  });
  const ipHmac = computeShortLivedIpHmac(headers);

  return withEventTx(event.id, async (client) => {
    const settings = await getVotingSettings(client, event.id);
    if (!settings.startsAt || !settings.endsAt) {
      throw new AppError('CONFLICT', 'Bu etkinlikte halk oylaması henüz açılmadı.');
    }
    if (settings.notStarted) {
      throw new AppError('CONFLICT', 'Halk oylaması henüz başlamadı.');
    }
    if (settings.hasEnded) {
      throw new AppError('CONFLICT', 'Halk oylaması sona erdi.');
    }

    if (await isVoterVotingBlocked(client, event.id, principal.userId)) {
      throw new AppError('FORBIDDEN', 'Geçersiz sayılan oy nedeniyle bu etkinlikteki oy hakkınız kapatıldı.');
    }

    const gameRes = await client.query<{
      id: string;
      teamId: string | null;
      isDemo: boolean;
      published: boolean;
    }>(
      `SELECT id::text AS id,
              team_id::text AS "teamId",
              is_demo AS "isDemo",
              (published_version_id IS NOT NULL) AS published
       FROM event_games
       WHERE event_id = $1::bigint AND id = $2::bigint`,
      [event.id, gameId],
    );
    const game = gameRes.rows[0];
    if (!game || game.isDemo || !game.published) {
      throw new AppError('NOT_FOUND', 'Oylanabilir yayımlanmış oyun bulunamadı.');
    }

    const ownTeam = await findActiveTeamForUser(client, event.id, principal.userId);
    if (ownTeam && game.teamId && ownTeam.teamId === game.teamId) {
      throw new AppError('FORBIDDEN', 'Kendi takımınızın oyununa oy veremezsiniz.');
    }

    const existingRes = await client.query<{ id: string; gameId: string }>(
      `SELECT id::text AS id, game_id::text AS "gameId"
       FROM event_public_votes
       WHERE event_id = $1::bigint AND voter_user_id = $2 AND status = 'valid'
       FOR UPDATE`,
      [event.id, principal.userId],
    );
    const existing = existingRes.rows[0];

    if (existing && existing.gameId === gameId) {
      return { voted: true, moved: false, repeated: true, gameId, voteId: existing.id };
    }

    if (existing) {
      await client.query(
        `UPDATE event_public_votes
         SET game_id = $3::bigint,
             ip_hmac = $4,
             ip_hmac_expires_at = clock_timestamp() + interval '24 hours',
             updated_at = clock_timestamp()
         WHERE event_id = $1::bigint AND id = $2::bigint`,
        [event.id, existing.id, gameId, ipHmac],
      );
      await client.query(
        `INSERT INTO event_public_vote_history(
           event_id, vote_id, action, from_game_id, to_game_id, actor_user_id
         )
         VALUES ($1::bigint, $2::bigint, 'moved', $3::bigint, $4::bigint, $5)`,
        [event.id, existing.id, existing.gameId, gameId, principal.userId],
      );
      return { voted: true, moved: true, repeated: false, gameId, voteId: existing.id };
    }

    const inserted = await client.query<{ id: string; gameId: string; inserted: boolean }>(
      `INSERT INTO event_public_votes(
         event_id, voter_user_id, game_id, status, ip_hmac, ip_hmac_expires_at
       )
       VALUES ($1::bigint, $2, $3::bigint, 'valid', $4, clock_timestamp() + interval '24 hours')
       ON CONFLICT (event_id, voter_user_id) WHERE status = 'valid'
       DO UPDATE SET game_id = EXCLUDED.game_id,
                     ip_hmac = EXCLUDED.ip_hmac,
                     ip_hmac_expires_at = EXCLUDED.ip_hmac_expires_at,
                     updated_at = clock_timestamp()
       RETURNING id::text AS id, game_id::text AS "gameId", (xmax = 0) AS inserted`,
      [event.id, principal.userId, gameId, ipHmac],
    );
    const voteRow = inserted.rows[0];
    await client.query(
      `INSERT INTO event_public_vote_history(
         event_id, vote_id, action, from_game_id, to_game_id, actor_user_id
       )
       VALUES ($1::bigint, $2::bigint, $3, NULL, $4::bigint, $5)`,
      [event.id, voteRow.id, voteRow.inserted ? 'cast' : 'moved', gameId, principal.userId],
    );
    return {
      voted: true,
      moved: !voteRow.inserted,
      repeated: false,
      gameId,
      voteId: voteRow.id,
    };
  });
}

export async function getOrganizerVotingOverview(principal: AuthenticatedPrincipal, slug: string) {
  const event = await requireOrganizerForEvent(principal, slug);
  const client = await getDatabasePool().connect();
  try {
    const settings = await getVotingSettings(client, event.id);
    const games = await listVotableGames(client, event.id, true);
    const votes = await listOrganizerVotes(client, event.id);
    const voteHistory = await listOrganizerVoteHistory(client, event.id);
    const lockRes = await client.query<{ locked: boolean }>(
      `SELECT EXISTS(
         SELECT 1 FROM event_result_snapshots
         WHERE event_id = $1::bigint AND status IN ('finalized', 'published')
       ) AS locked`,
      [event.id],
    );
    return {
      event,
      settings,
      votingLocked: lockRes.rows[0]?.locked ?? false,
      games: games.map((g) => ({
        gameId: g.gameId,
        slug: g.slug,
        title: g.title,
        voteCount: g.voteCount ?? 0,
      })),
      votes: votes.rows,
      votesTruncated: votes.truncated,
      voteHistory: voteHistory.rows,
      voteHistoryTruncated: voteHistory.truncated,
    };
  } finally {
    client.release();
  }
}

export async function saveVotingSettings(
  principal: AuthenticatedPrincipal,
  slug: string,
  body: unknown,
) {
  const event = await requireOrganizerForEvent(principal, slug);
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new AppError('VALIDATION_ERROR', 'İstek gövdesi geçersiz.');
  }
  const obj = body as Record<string, unknown>;
  const startsAt = parseIstanbulTimestampInput(obj.startsAt, 'Başlangıç zamanı');
  const endsAt = parseIstanbulTimestampInput(obj.endsAt, 'Bitiş zamanı');
  if ((startsAt && !endsAt) || (!startsAt && endsAt)) {
    throw new AppError('VALIDATION_ERROR', 'Başlangıç ve bitiş zamanı birlikte girilmelidir.');
  }
  if (startsAt && endsAt && new Date(endsAt).getTime() <= new Date(startsAt).getTime()) {
    throw new AppError('VALIDATION_ERROR', 'Bitiş zamanı başlangıç zamanından sonra olmalıdır.');
  }

  return withEventTx(event.id, async (client) => {
    const lockedRes = await client.query<{ locked: boolean }>(
      `SELECT EXISTS(
         SELECT 1 FROM event_result_snapshots
         WHERE event_id = $1::bigint AND status IN ('finalized', 'published')
       ) AS locked`,
      [event.id],
    );
    if (lockedRes.rows[0]?.locked) {
      throw new AppError(
        'CONFLICT',
        'Kesinleşmiş veya yayımlanmış sonuç varken halk oylaması saatleri değiştirilemez ve oylama yeniden açılamaz.',
      );
    }
    await upsertVotingSettings(client, event.id, startsAt, endsAt, principal.userId);
    return { saved: true, startsAt, endsAt };
  });
}

export async function invalidatePublicVote(
  principal: AuthenticatedPrincipal,
  slug: string,
  voteIdParam: string,
  body: unknown,
) {
  const event = await requireOrganizerForEvent(principal, slug);
  const voteId = parseId(voteIdParam, 'Oy kimliği');
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new AppError('VALIDATION_ERROR', 'İstek gövdesi geçersiz.');
  }
  const reason = parseReason((body as Record<string, unknown>).reason, 'Oy geçersiz kılma gerekçesi');

  return withEventTx(event.id, async (client) => {
    const res = await client.query<{ gameId: string; status: string }>(
      `SELECT game_id::text AS "gameId", status
       FROM event_public_votes
       WHERE event_id = $1::bigint AND id = $2::bigint
       FOR UPDATE`,
      [event.id, voteId],
    );
    const vote = res.rows[0];
    if (!vote) throw new AppError('NOT_FOUND', 'Oy kaydı bulunamadı.');
    if (vote.status === 'invalidated') {
      throw new AppError('CONFLICT', 'Bu oy zaten geçersiz sayılmış.');
    }

    await client.query(
      `UPDATE event_public_votes
       SET status = 'invalidated',
           invalidated_reason = $3,
           invalidated_by = $4,
           invalidated_at = clock_timestamp(),
           updated_at = clock_timestamp()
       WHERE event_id = $1::bigint AND id = $2::bigint`,
      [event.id, voteId, reason, principal.userId],
    );
    await client.query(
      `INSERT INTO event_public_vote_history(
         event_id, vote_id, action, from_game_id, to_game_id, actor_user_id, reason
       )
       VALUES ($1::bigint, $2::bigint, 'invalidated', $3::bigint, NULL, $4, $5)`,
      [event.id, voteId, vote.gameId, principal.userId, reason],
    );
    return { invalidated: true };
  });
}

export async function reinstateVoterRight(
  principal: AuthenticatedPrincipal,
  slug: string,
  voteIdParam: string,
  body: unknown,
) {
  const event = await requireOrganizerForEvent(principal, slug);
  const voteId = parseId(voteIdParam, 'Oy kimliği');
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new AppError('VALIDATION_ERROR', 'İstek gövdesi geçersiz.');
  }
  const reason = parseReason((body as Record<string, unknown>).reason, 'Oy hakkı geri verme gerekçesi');

  return withEventTx(event.id, async (client) => {
    const res = await client.query<{ voterUserId: string; status: string }>(
      `SELECT voter_user_id AS "voterUserId", status
       FROM event_public_votes
       WHERE event_id = $1::bigint AND id = $2::bigint`,
      [event.id, voteId],
    );
    const vote = res.rows[0];
    if (!vote) throw new AppError('NOT_FOUND', 'Oy kaydı bulunamadı.');
    if (!(await isVoterVotingBlocked(client, event.id, vote.voterUserId))) {
      throw new AppError('CONFLICT', 'Bu kişinin oy hakkı zaten açık.');
    }

    await client.query(
      `INSERT INTO event_public_vote_history(
         event_id, vote_id, action, from_game_id, to_game_id, actor_user_id, reason
       )
       VALUES ($1::bigint, $2::bigint, 'reinstated', NULL, NULL, $3, $4)`,
      [event.id, voteId, principal.userId, reason],
    );
    return { reinstated: true };
  });
}
