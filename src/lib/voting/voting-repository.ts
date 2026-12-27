import type { PoolClient } from 'pg';

export type DbClient = Pick<PoolClient, 'query'>;

export async function getVotingSettings(client: DbClient, eventId: string) {
  const result = await client.query<{
    startsAt: string | null;
    endsAt: string | null;
    serverNow: string;
    isOpen: boolean;
    notStarted: boolean;
    hasEnded: boolean;
  }>(
    `SELECT s.starts_at::text AS "startsAt",
            s.ends_at::text AS "endsAt",
            clock_timestamp()::text AS "serverNow",
            (s.starts_at IS NOT NULL AND s.ends_at IS NOT NULL
              AND s.starts_at <= clock_timestamp()
              AND s.ends_at > clock_timestamp()) AS "isOpen",
            (s.starts_at IS NULL OR s.starts_at > clock_timestamp()) AS "notStarted",
            (s.ends_at IS NOT NULL AND s.ends_at <= clock_timestamp()) AS "hasEnded"
     FROM event_voting_settings s
     WHERE s.event_id = $1::bigint`,
    [eventId],
  );
  if (result.rows[0]) return result.rows[0];
  const nowRes = await client.query<{ now: string }>('SELECT clock_timestamp()::text AS now');
  return {
    startsAt: null,
    endsAt: null,
    serverNow: nowRes.rows[0].now,
    isOpen: false,
    notStarted: true,
    hasEnded: false,
  };
}

export async function upsertVotingSettings(
  client: DbClient,
  eventId: string,
  startsAt: string | null,
  endsAt: string | null,
  actorUserId: string,
): Promise<void> {
  await client.query(
    `INSERT INTO event_voting_settings(event_id, starts_at, ends_at, updated_by, updated_at)
     VALUES ($1::bigint, $2::timestamptz, $3::timestamptz, $4, clock_timestamp())
     ON CONFLICT (event_id) DO UPDATE
       SET starts_at = EXCLUDED.starts_at,
           ends_at = EXCLUDED.ends_at,
           updated_by = EXCLUDED.updated_by,
           updated_at = clock_timestamp()`,
    [eventId, startsAt, endsAt, actorUserId],
  );
}

export async function isResultsPublishedForEvent(client: DbClient, eventId: string): Promise<boolean> {
  const res = await client.query<{ published: boolean }>(
    `SELECT EXISTS(
       SELECT 1 FROM event_result_snapshots
       WHERE event_id = $1::bigint
         AND status = 'published'
         AND publish_at IS NOT NULL
         AND publish_at <= clock_timestamp()
     ) AS published`,
    [eventId],
  );
  return res.rows[0]?.published ?? false;
}

export async function isVoterVotingBlocked(
  client: DbClient,
  eventId: string,
  userId: string,
): Promise<boolean> {
  const res = await client.query<{ action: string }>(
    `SELECT h.action
     FROM event_public_vote_history h
     JOIN event_public_votes pv ON pv.event_id = h.event_id AND pv.id = h.vote_id
     WHERE h.event_id = $1::bigint
       AND pv.voter_user_id = $2
       AND h.action IN ('invalidated', 'reinstated')
     ORDER BY h.id DESC
     LIMIT 1`,
    [eventId, userId],
  );
  return res.rows[0]?.action === 'invalidated';
}

export async function listVotableGames(
  client: DbClient,
  eventId: string,
  includeVoteCounts: boolean,
) {
  const result = await client.query<{
    gameId: string;
    slug: string;
    title: string;
    shortDescription: string;
    teamId: string | null;
    teamName: string;
    versionNumber: number;
    hasCover: boolean;
    hasHtml5: boolean;
    genre: string;
    voteCount: number | null;
  }>(
    `SELECT g.id::text AS "gameId",
            g.slug,
            COALESCE(NULLIF(v.snapshot->>'title', ''), 'İsimsiz oyun') AS title,
            COALESCE(v.snapshot->>'shortDescription', '') AS "shortDescription",
            g.team_id::text AS "teamId",
            COALESCE(t.name, 'Takım') AS "teamName",
            v.version_number AS "versionNumber",
            (v.snapshot->>'coverFileId' IS NOT NULL) AS "hasCover",
            EXISTS(
              SELECT 1 FROM event_game_version_files vf
              JOIN event_game_files f ON f.id = vf.file_id
              WHERE vf.version_id = v.id AND f.file_kind = 'html5_zip' AND f.scan_status = 'clean'
            ) AS "hasHtml5",
            COALESCE(v.snapshot->>'genre', '') AS genre,
            CASE WHEN $2::boolean THEN (
              SELECT count(*)::int FROM event_public_votes pv
              WHERE pv.event_id = g.event_id AND pv.game_id = g.id AND pv.status = 'valid'
            ) ELSE NULL END AS "voteCount"
     FROM event_games g
     JOIN event_game_versions v ON v.id = g.published_version_id AND v.event_id = g.event_id
     LEFT JOIN event_teams t ON t.event_id = g.event_id AND t.id = g.team_id
     WHERE g.event_id = $1::bigint
       AND NOT g.is_demo
       AND g.published_version_id IS NOT NULL
     ORDER BY g.slug`,
    [eventId, includeVoteCounts],
  );
  return result.rows;
}

export async function getUserActiveVote(client: DbClient, eventId: string, userId: string) {
  const res = await client.query<{
    id: string;
    gameId: string;
    gameSlug: string;
    gameTitle: string;
    isGamePublished: boolean;
    updatedAt: string;
  }>(
    `SELECT pv.id::text AS id,
            pv.game_id::text AS "gameId",
            g.slug AS "gameSlug",
            COALESCE(NULLIF(v.snapshot->>'title', ''), 'Oyun') AS "gameTitle",
            (g.published_version_id IS NOT NULL) AS "isGamePublished",
            pv.updated_at::text AS "updatedAt"
     FROM event_public_votes pv
     JOIN event_games g ON g.event_id = pv.event_id AND g.id = pv.game_id
     LEFT JOIN event_game_versions v ON v.id = COALESCE(g.published_version_id, g.pinned_version_id)
     WHERE pv.event_id = $1::bigint AND pv.voter_user_id = $2 AND pv.status = 'valid'
     LIMIT 1`,
    [eventId, userId],
  );
  return res.rows[0] ?? null;
}

export async function listOrganizerVotes(client: DbClient, eventId: string) {
  const res = await client.query<{
    id: string;
    voterName: string;
    gameId: string;
    gameSlug: string;
    gameTitle: string;
    isGamePublished: boolean;
    status: 'valid' | 'invalidated';
    invalidatedReason: string;
    votingBlocked: boolean;
    createdAt: string;
    updatedAt: string;
  }>(
    `SELECT pv.id::text AS id,
            COALESCE(NULLIF(up.display_name, ''), u.name) AS "voterName",
            pv.game_id::text AS "gameId",
            g.slug AS "gameSlug",
            COALESCE(NULLIF(v.snapshot->>'title', ''), 'Oyun') AS "gameTitle",
            (g.published_version_id IS NOT NULL) AS "isGamePublished",
            pv.status,
            pv.invalidated_reason AS "invalidatedReason",
            (
              SELECT h.action = 'invalidated'
              FROM event_public_vote_history h
              JOIN event_public_votes pv2 ON pv2.event_id = h.event_id AND pv2.id = h.vote_id
              WHERE h.event_id = pv.event_id
                AND pv2.voter_user_id = pv.voter_user_id
                AND h.action IN ('invalidated', 'reinstated')
              ORDER BY h.id DESC
              LIMIT 1
            ) AS "votingBlocked",
            pv.created_at::text AS "createdAt",
            pv.updated_at::text AS "updatedAt"
     FROM event_public_votes pv
     JOIN "user" u ON u.id = pv.voter_user_id
     LEFT JOIN user_profiles up ON up.user_id = u.id
     JOIN event_games g ON g.event_id = pv.event_id AND g.id = pv.game_id
     LEFT JOIN event_game_versions v ON v.id = COALESCE(g.published_version_id, g.pinned_version_id)
     WHERE pv.event_id = $1::bigint
     ORDER BY pv.updated_at DESC, pv.id DESC
     LIMIT 501`,
    [eventId],
  );
  return {
    rows: res.rows.slice(0, 500).map((row) => ({
    ...row,
    votingBlocked: Boolean(row.votingBlocked),
    })),
    truncated: res.rows.length > 500,
  };
}

export async function listOrganizerVoteHistory(client: DbClient, eventId: string) {
  const res = await client.query<{
    id: string;
    voteId: string;
    voterName: string;
    action: string;
    reason: string;
    actorName: string;
    createdAt: string;
  }>(
    `SELECT h.id::text AS id,
            h.vote_id::text AS "voteId",
            COALESCE(NULLIF(vp.display_name, ''), vu.name) AS "voterName",
            h.action,
            h.reason,
            COALESCE(NULLIF(ap.display_name, ''), au.name) AS "actorName",
            h.created_at::text AS "createdAt"
     FROM event_public_vote_history h
     JOIN event_public_votes pv ON pv.event_id = h.event_id AND pv.id = h.vote_id
     JOIN "user" vu ON vu.id = pv.voter_user_id
     LEFT JOIN user_profiles vp ON vp.user_id = vu.id
     JOIN "user" au ON au.id = h.actor_user_id
     LEFT JOIN user_profiles ap ON ap.user_id = au.id
     WHERE h.event_id = $1::bigint
       AND h.action IN ('invalidated', 'reinstated')
     ORDER BY h.id DESC
     LIMIT 201`,
    [eventId],
  );
  return { rows: res.rows.slice(0, 200), truncated: res.rows.length > 200 };
}
