import { getDatabasePool } from '@/lib/db/pool';

export type ArchiveGame = { slug: string; title: string; shortDescription: string; isDemo: boolean };
export type ArchiveTrainingSession = { title: string; startsAt: string };
export type ArchiveStats = { participantCount: number; teamCount: number; gameCount: number };

export async function findPublicArchiveId(slug: string): Promise<string | null> {
  const result = await getDatabasePool().query<{ id: string }>(
    `SELECT id::text AS id
     FROM events
     WHERE slug = $1
       AND status = 'archived'
       AND settings #>> '{visibility,public}' = 'true'
     LIMIT 1`,
    [slug],
  );
  return result.rows[0]?.id ?? null;
}

export async function getArchiveStats(eventId: string): Promise<ArchiveStats> {
  const result = await getDatabasePool().query<ArchiveStats>(
    `SELECT
       (SELECT count(DISTINCT em.user_id)::int
        FROM event_memberships em
        WHERE em.event_id = $1::bigint AND em.role_code = 'participant' AND em.status = 'active') AS "participantCount",
       (SELECT count(*)::int FROM event_teams t
        WHERE t.event_id = $1::bigint AND t.active) AS "teamCount",
       (SELECT count(*)::int FROM event_games g
        WHERE g.event_id = $1::bigint AND g.published_version_id IS NOT NULL) AS "gameCount"`,
    [eventId],
  );
  return result.rows[0] ?? { participantCount: 0, teamCount: 0, gameCount: 0 };
}

export async function listArchiveTeamNames(eventId: string): Promise<string[]> {
  const result = await getDatabasePool().query<{ name: string }>(
    `SELECT t.name
     FROM event_teams t
     WHERE t.event_id = $1::bigint AND t.active AND btrim(t.name) <> ''
     ORDER BY lower(t.name), t.id`,
    [eventId],
  );
  return result.rows.map((row) => row.name);
}

export async function listArchiveGames(eventId: string): Promise<ArchiveGame[]> {
  const result = await getDatabasePool().query<ArchiveGame>(
    `SELECT g.slug,
            COALESCE(NULLIF(v.snapshot->>'title', ''), 'İsimsiz oyun') AS title,
            COALESCE(v.snapshot->>'shortDescription', '') AS "shortDescription",
            g.is_demo AS "isDemo"
     FROM event_games g
     JOIN event_game_versions v ON v.event_id = g.event_id AND v.id = g.published_version_id
     WHERE g.event_id = $1::bigint AND g.published_version_id IS NOT NULL
     ORDER BY lower(COALESCE(NULLIF(v.snapshot->>'title', ''), 'İsimsiz oyun')), g.id`,
    [eventId],
  );
  return result.rows;
}

export async function listArchiveTrainingSessions(eventId: string): Promise<ArchiveTrainingSession[]> {
  const result = await getDatabasePool().query<ArchiveTrainingSession>(
    `SELECT title, starts_at::text AS "startsAt"
     FROM training_sessions
     WHERE event_id = $1::bigint AND status <> 'cancelled'
     ORDER BY starts_at, id`,
    [eventId],
  );
  return result.rows;
}

export async function listArchiveJuryNames(eventId: string): Promise<string[]> {
  const result = await getDatabasePool().query<{ name: string }>(
    `SELECT DISTINCT COALESCE(NULLIF(up.display_name, ''), u.name) AS name
     FROM event_memberships em
     JOIN "user" u ON u.id = em.user_id
     LEFT JOIN user_profiles up ON up.user_id = u.id
     WHERE em.event_id = $1::bigint
       AND em.role_code = 'jury'
       AND em.status = 'active'
       AND EXISTS (
         SELECT 1 FROM event_result_snapshots snapshot
         WHERE snapshot.event_id = em.event_id
           AND snapshot.status = 'published'
           AND snapshot.publish_at IS NOT NULL
           AND snapshot.publish_at <= clock_timestamp()
       )
     ORDER BY name`,
    [eventId],
  );
  return result.rows.map((row) => row.name);
}
