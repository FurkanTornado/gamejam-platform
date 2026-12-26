import type { PoolClient } from 'pg';
import type {
  AwardKind,
  RubricCriterion,
  SnapshotAward,
  SnapshotGameResult,
  SnapshotVoteSummary,
} from './jury-types';

export type DbClient = Pick<PoolClient, 'query'>;

export async function lockEvent(client: DbClient, eventId: string): Promise<void> {
  await client.query('SELECT id FROM events WHERE id = $1::bigint FOR UPDATE', [eventId]);
}

export async function getRubric(client: DbClient, eventId: string) {
  const result = await client.query<{
    criteria: RubricCriterion[];
    updatedAt: string;
    locked: boolean;
  }>(
    `SELECT r.criteria,
            r.updated_at::text AS "updatedAt",
            EXISTS(SELECT 1 FROM event_jury_evaluations e WHERE e.event_id = r.event_id) AS locked
     FROM event_jury_rubrics r
     WHERE r.event_id = $1::bigint`,
    [eventId],
  );
  return result.rows[0] ?? null;
}

export async function hasAnyEvaluationForEvent(client: DbClient, eventId: string): Promise<boolean> {
  const result = await client.query<{ exists: boolean }>(
    'SELECT EXISTS(SELECT 1 FROM event_jury_evaluations WHERE event_id = $1::bigint) AS exists',
    [eventId],
  );
  return result.rows[0]?.exists ?? false;
}

export async function upsertRubric(
  client: DbClient,
  eventId: string,
  criteria: RubricCriterion[],
  actorUserId: string,
): Promise<void> {
  await client.query(
    `INSERT INTO event_jury_rubrics(event_id, criteria, updated_by, updated_at)
     VALUES ($1::bigint, $2::jsonb, $3, clock_timestamp())
     ON CONFLICT (event_id) DO UPDATE
       SET criteria = EXCLUDED.criteria,
           updated_by = EXCLUDED.updated_by,
           updated_at = clock_timestamp()`,
    [eventId, JSON.stringify(criteria), actorUserId],
  );
}

export async function listJuryMembers(client: DbClient, eventId: string) {
  const result = await client.query<{
    userId: string;
    name: string;
    email: string;
  }>(
    `SELECT em.user_id AS "userId",
            COALESCE(NULLIF(up.display_name, ''), u.name) AS name,
            lower(u.email) AS email
     FROM event_memberships em
     JOIN "user" u ON u.id = em.user_id
     LEFT JOIN user_profiles up ON up.user_id = u.id
     LEFT JOIN user_profiles status_p ON status_p.user_id = u.id
     WHERE em.event_id = $1::bigint
       AND em.role_code = 'jury'
       AND em.status = 'active'
       AND COALESCE(status_p.account_status, 'active') = 'active'
     ORDER BY COALESCE(NULLIF(up.display_name, ''), u.name), em.user_id`,
    [eventId],
  );
  return result.rows;
}

export async function listPinnedGamesForEvent(client: DbClient, eventId: string) {
  const result = await client.query<{
    gameId: string;
    slug: string;
    title: string;
    teamId: string | null;
    teamName: string;
    pinnedVersionId: string;
    versionNumber: number;
    snapshot: Record<string, unknown>;
    hasHtml5: boolean;
    hasDownload: boolean;
    hasCover: boolean;
  }>(
    `SELECT g.id::text AS "gameId",
            g.slug,
            COALESCE(NULLIF(v.snapshot->>'title', ''), 'İsimsiz oyun') AS title,
            g.team_id::text AS "teamId",
            COALESCE(t.name, 'Takım') AS "teamName",
            g.pinned_version_id::text AS "pinnedVersionId",
            v.version_number AS "versionNumber",
            v.snapshot,
            EXISTS(
              SELECT 1 FROM event_game_version_files vf
              JOIN event_game_files f ON f.id = vf.file_id
              WHERE vf.version_id = v.id AND f.file_kind = 'html5_zip' AND f.scan_status = 'clean'
            ) AS "hasHtml5",
            EXISTS(
              SELECT 1 FROM event_game_version_files vf
              JOIN event_game_files f ON f.id = vf.file_id
              WHERE vf.version_id = v.id AND f.file_kind IN ('html5_zip', 'download_zip') AND f.scan_status = 'clean'
            ) AS "hasDownload",
            (v.snapshot->>'coverFileId' IS NOT NULL) AS "hasCover"
     FROM event_games g
     JOIN event_game_versions v ON v.id = g.pinned_version_id AND v.event_id = g.event_id
     LEFT JOIN event_teams t ON t.event_id = g.event_id AND t.id = g.team_id
     WHERE g.event_id = $1::bigint
       AND NOT g.is_demo
       AND g.pinned_version_id IS NOT NULL
     ORDER BY g.slug`,
    [eventId],
  );
  return result.rows;
}

export async function isUserOnGameTeam(
  client: DbClient,
  eventId: string,
  teamId: string | null,
  userId: string,
): Promise<boolean> {
  if (!teamId) return false;
  const result = await client.query<{ member: boolean }>(
    `SELECT EXISTS(
       SELECT 1 FROM event_team_memberships
       WHERE event_id = $1::bigint AND team_id = $2::bigint AND user_id = $3 AND active
     ) AS member`,
    [eventId, teamId, userId],
  );
  return result.rows[0]?.member ?? false;
}

export async function listAssignments(client: DbClient, eventId: string) {
  const result = await client.query<{
    id: string;
    juryUserId: string;
    juryName: string;
    scope: 'all' | 'selected';
    gameId: string | null;
    gameTitle: string | null;
    active: boolean;
    assignedAt: string;
    endedAt: string | null;
    endReason: string;
  }>(
    `SELECT a.id::text AS id,
            a.jury_user_id AS "juryUserId",
            COALESCE(NULLIF(up.display_name, ''), u.name) AS "juryName",
            a.scope,
            a.game_id::text AS "gameId",
            v.snapshot->>'title' AS "gameTitle",
            a.active,
            a.assigned_at::text AS "assignedAt",
            a.ended_at::text AS "endedAt",
            a.end_reason AS "endReason"
     FROM event_jury_assignments a
     JOIN "user" u ON u.id = a.jury_user_id
     LEFT JOIN user_profiles up ON up.user_id = u.id
     LEFT JOIN event_games g ON g.event_id = a.event_id AND g.id = a.game_id
     LEFT JOIN event_game_versions v ON v.id = g.pinned_version_id AND v.event_id = g.event_id
     WHERE a.event_id = $1::bigint
     ORDER BY a.active DESC, a.assigned_at DESC, a.id DESC`,
    [eventId],
  );
  return result.rows;
}

export async function createAssignment(
  client: DbClient,
  eventId: string,
  juryUserId: string,
  scope: 'all' | 'selected',
  gameId: string | null,
  actorUserId: string,
): Promise<string> {
  const result = await client.query<{ id: string }>(
    `INSERT INTO event_jury_assignments(event_id, jury_user_id, scope, game_id, assigned_by)
     VALUES ($1::bigint, $2, $3, $4::bigint, $5)
     RETURNING id::text AS id`,
    [eventId, juryUserId, scope, gameId, actorUserId],
  );
  return result.rows[0].id;
}

export async function endAssignment(
  client: DbClient,
  eventId: string,
  assignmentId: string,
  actorUserId: string,
  reason: string,
): Promise<boolean> {
  const result = await client.query(
    `UPDATE event_jury_assignments
     SET active = false, ended_at = clock_timestamp(), ended_by = $3, end_reason = $4
     WHERE event_id = $1::bigint AND id = $2::bigint AND active`,
    [eventId, assignmentId, actorUserId, reason],
  );
  return (result.rowCount ?? 0) > 0;
}

export async function isJuryAssignedToGame(
  client: DbClient,
  eventId: string,
  juryUserId: string,
  gameId: string,
): Promise<boolean> {
  const result = await client.query<{ assigned: boolean }>(
    `SELECT EXISTS(
       SELECT 1 FROM event_jury_assignments
       WHERE event_id = $1::bigint
         AND jury_user_id = $2
         AND active
         AND (scope = 'all' OR (scope = 'selected' AND game_id = $3::bigint))
     ) AS assigned`,
    [eventId, juryUserId, gameId],
  );
  return result.rows[0]?.assigned ?? false;
}

export async function listExclusions(client: DbClient, eventId: string) {
  const result = await client.query<{
    id: string;
    gameId: string;
    juryUserId: string;
    juryName: string;
    reason: string;
    actorName: string;
    active: boolean;
    createdAt: string;
    revokedAt: string | null;
  }>(
    `SELECT x.id::text AS id,
            x.game_id::text AS "gameId",
            x.jury_user_id AS "juryUserId",
            COALESCE(NULLIF(up.display_name, ''), u.name) AS "juryName",
            x.reason,
            COALESCE(NULLIF(ap.display_name, ''), a.name) AS "actorName",
            x.active,
            x.created_at::text AS "createdAt",
            x.revoked_at::text AS "revokedAt"
     FROM event_jury_exclusions x
     JOIN "user" u ON u.id = x.jury_user_id
     LEFT JOIN user_profiles up ON up.user_id = u.id
     JOIN "user" a ON a.id = x.actor_user_id
     LEFT JOIN user_profiles ap ON ap.user_id = a.id
     WHERE x.event_id = $1::bigint
     ORDER BY x.active DESC, x.created_at DESC, x.id DESC`,
    [eventId],
  );
  return result.rows;
}

export async function listEvaluationsForEvent(client: DbClient, eventId: string) {
  const result = await client.query<{
    id: string;
    gameId: string;
    pinnedVersionId: string;
    juryUserId: string;
    juryName: string;
    scores: Record<string, number>;
    teamFeedback: string;
    privateNote: string;
    status: 'draft' | 'submitted';
    revision: number;
    submittedAt: string | null;
    updatedAt: string;
  }>(
    `SELECT e.id::text AS id,
            e.game_id::text AS "gameId",
            e.pinned_version_id::text AS "pinnedVersionId",
            e.jury_user_id AS "juryUserId",
            COALESCE(NULLIF(up.display_name, ''), u.name) AS "juryName",
            e.scores,
            e.team_feedback AS "teamFeedback",
            e.private_note AS "privateNote",
            e.status,
            e.revision,
            e.submitted_at::text AS "submittedAt",
            e.updated_at::text AS "updatedAt"
     FROM event_jury_evaluations e
     JOIN "user" u ON u.id = e.jury_user_id
     LEFT JOIN user_profiles up ON up.user_id = u.id
     WHERE e.event_id = $1::bigint
     ORDER BY e.game_id, e.jury_user_id`,
    [eventId],
  );
  return result.rows;
}

export async function listEvaluationHistory(client: DbClient, eventId: string, evaluationId?: string) {
  const result = await client.query<{
    id: string;
    evaluationId: string;
    action: string;
    beforeStatus: string | null;
    afterStatus: string;
    beforeScores: Record<string, number> | null;
    afterScores: Record<string, number>;
    beforeTeamFeedback: string | null;
    afterTeamFeedback: string;
    beforePrivateNote: string | null;
    afterPrivateNote: string;
    actorName: string;
    reason: string;
    createdAt: string;
  }>(
    `SELECT h.id::text AS id,
            h.evaluation_id::text AS "evaluationId",
            h.action,
            h.before_status AS "beforeStatus",
            h.after_status AS "afterStatus",
            h.before_scores AS "beforeScores",
            h.after_scores AS "afterScores",
            h.before_team_feedback AS "beforeTeamFeedback",
            h.after_team_feedback AS "afterTeamFeedback",
            h.before_private_note AS "beforePrivateNote",
            h.after_private_note AS "afterPrivateNote",
            COALESCE(NULLIF(up.display_name, ''), u.name) AS "actorName",
            h.reason,
            h.created_at::text AS "createdAt"
     FROM event_jury_evaluation_history h
     JOIN "user" u ON u.id = h.actor_user_id
     LEFT JOIN user_profiles up ON up.user_id = u.id
     WHERE h.event_id = $1::bigint
       AND ($2::bigint IS NULL OR h.evaluation_id = $2::bigint)
     ORDER BY h.id DESC
       LIMIT 201`,
    [eventId, evaluationId ?? null],
  );
  return { rows: result.rows.slice(0, 200), truncated: result.rows.length > 200 };
}

export async function listAwardDefinitions(client: DbClient, eventId: string) {
  const result = await client.query<{
    id: string;
    kind: AwardKind;
    label: string;
    rankPosition: number | null;
    gameId: string | null;
    gameTitle: string | null;
    reason: string;
    createdAt: string;
  }>(
    `SELECT d.id::text AS id,
            d.kind,
            d.label,
            d.rank_position AS "rankPosition",
            d.game_id::text AS "gameId",
            v.snapshot->>'title' AS "gameTitle",
            d.reason,
            d.created_at::text AS "createdAt"
     FROM event_award_definitions d
     LEFT JOIN event_games g ON g.event_id = d.event_id AND g.id = d.game_id
     LEFT JOIN event_game_versions v ON v.id = g.pinned_version_id AND v.event_id = g.event_id
     WHERE d.event_id = $1::bigint
     ORDER BY CASE d.kind WHEN 'rank' THEN 0 WHEN 'peoples_choice' THEN 1 ELSE 2 END,
              d.rank_position ASC NULLS LAST,
              d.id ASC`,
    [eventId],
  );
  return result.rows;
}

export async function getActiveTeamMembersMap(client: DbClient, eventId: string) {
  const result = await client.query<{
    teamId: string;
    userId: string;
    name: string;
    email: string;
    roleType: string;
  }>(
    `SELECT tm.team_id::text AS "teamId",
            tm.user_id AS "userId",
            COALESCE(NULLIF(up.display_name, ''), u.name) AS name,
            lower(u.email) AS email,
            tm.role_type AS "roleType"
     FROM event_team_memberships tm
     JOIN event_memberships em
       ON em.event_id = tm.event_id AND em.user_id = tm.user_id
       AND em.role_code = 'participant' AND em.status = 'active'
     JOIN "user" u ON u.id = tm.user_id
     LEFT JOIN user_profiles up ON up.user_id = u.id
     WHERE tm.event_id = $1::bigint AND tm.active
     ORDER BY tm.team_id, COALESCE(NULLIF(up.display_name, ''), u.name)`,
    [eventId],
  );
  const byTeam = new Map<string, Array<{ userId: string; name: string; email: string; roleType: string }>>();
  for (const row of result.rows) {
    const list = byTeam.get(row.teamId) ?? [];
    list.push({ userId: row.userId, name: row.name, email: row.email, roleType: row.roleType });
    byTeam.set(row.teamId, list);
  }
  return byTeam;
}

export async function getPublishedVoteCounts(client: DbClient, eventId: string): Promise<SnapshotVoteSummary[]> {
  const result = await client.query<{
    gameId: string;
    gameSlug: string;
    gameTitle: string;
    voteCount: number;
  }>(
    `SELECT g.id::text AS "gameId",
            g.slug AS "gameSlug",
            COALESCE(NULLIF(v.snapshot->>'title', ''), 'İsimsiz oyun') AS "gameTitle",
            count(pv.id)::int AS "voteCount"
     FROM event_games g
     JOIN event_game_versions v ON v.id = g.published_version_id AND v.event_id = g.event_id
     LEFT JOIN event_public_votes pv
       ON pv.event_id = g.event_id AND pv.game_id = g.id AND pv.status = 'valid'
     WHERE g.event_id = $1::bigint
       AND NOT g.is_demo
       AND g.published_version_id IS NOT NULL
     GROUP BY g.id, g.slug, v.snapshot
     ORDER BY count(pv.id) DESC, g.slug ASC`,
    [eventId],
  );
  return result.rows;
}

export async function reconcileElapsedPublishedSnapshots(
  client: DbClient,
  eventId: string,
): Promise<string | null> {
  const winnerRes = await client.query<{ id: string }>(
    `SELECT id::text AS id
     FROM event_result_snapshots
     WHERE event_id = $1::bigint
       AND status = 'published'
       AND publish_at IS NOT NULL
       AND publish_at <= clock_timestamp()
     ORDER BY publish_at DESC, snapshot_number DESC
     LIMIT 1`,
    [eventId],
  );
  const winnerId = winnerRes.rows[0]?.id ?? null;
  if (!winnerId) return null;

  await client.query(
    `UPDATE event_result_snapshots
     SET status = 'superseded'
     WHERE event_id = $1::bigint
       AND status = 'published'
       AND publish_at IS NOT NULL
       AND publish_at <= clock_timestamp()
       AND id <> $2::bigint`,
    [eventId, winnerId],
  );
  return winnerId;
}

export async function listResultSnapshots(client: DbClient, eventId: string) {
  const result = await client.query<{
    id: string;
    snapshotNumber: number;
    status: 'finalized' | 'revoked' | 'published' | 'superseded';
    results: SnapshotGameResult[];
    awards: SnapshotAward[];
    peoplesChoiceSummary: SnapshotVoteSummary[];
    rubricSnapshot: RubricCriterion[];
    finalizedBy: string;
    finalizedAt: string;
    publishAt: string | null;
    publishedAt: string | null;
    isVisible: boolean;
    revokedAt: string | null;
    revokeReason: string;
    supersedesId: string | null;
    correctionReason: string;
  }>(
    `WITH visible_winner AS (
       SELECT id
       FROM event_result_snapshots
       WHERE event_id = $1::bigint
         AND status = 'published'
         AND publish_at IS NOT NULL
         AND publish_at <= clock_timestamp()
       ORDER BY publish_at DESC, snapshot_number DESC
       LIMIT 1
     )
     SELECT s.id::text AS id,
            s.snapshot_number AS "snapshotNumber",
            CASE
              WHEN s.status = 'published'
                   AND s.publish_at IS NOT NULL
                   AND s.publish_at <= clock_timestamp()
                   AND vw.id IS NOT NULL
                   AND s.id <> vw.id
              THEN 'superseded'
              ELSE s.status
            END AS status,
            s.results,
            s.awards,
            s.peoples_choice_summary AS "peoplesChoiceSummary",
            s.rubric_snapshot AS "rubricSnapshot",
            COALESCE(NULLIF(fp.display_name, ''), fu.name) AS "finalizedBy",
            s.finalized_at::text AS "finalizedAt",
            s.publish_at::text AS "publishAt",
            s.published_at::text AS "publishedAt",
            (s.id = vw.id) AS "isVisible",
            s.revoked_at::text AS "revokedAt",
            s.revoke_reason AS "revokeReason",
            s.supersedes_id::text AS "supersedesId",
            s.correction_reason AS "correctionReason"
     FROM event_result_snapshots s
     LEFT JOIN visible_winner vw ON true
     JOIN "user" fu ON fu.id = s.finalized_by
     LEFT JOIN user_profiles fp ON fp.user_id = fu.id
     WHERE s.event_id = $1::bigint
     ORDER BY s.snapshot_number DESC`,
    [eventId],
  );
  return result.rows;
}

export async function getVisiblePublishedSnapshot(client: DbClient, eventId: string) {
  const result = await client.query<{
    id: string;
    snapshotNumber: number;
    results: SnapshotGameResult[];
    awards: SnapshotAward[];
    peoplesChoiceSummary: SnapshotVoteSummary[];
    rubricSnapshot: RubricCriterion[];
    publishAt: string;
    publishedAt: string;
    correctionReason: string;
    supersedesId: string | null;
  }>(
    `SELECT id::text AS id,
            snapshot_number AS "snapshotNumber",
            results,
            awards,
            peoples_choice_summary AS "peoplesChoiceSummary",
            rubric_snapshot AS "rubricSnapshot",
            publish_at::text AS "publishAt",
            published_at::text AS "publishedAt",
            correction_reason AS "correctionReason",
            supersedes_id::text AS "supersedesId"
     FROM event_result_snapshots
     WHERE event_id = $1::bigint
       AND status = 'published'
       AND publish_at IS NOT NULL
       AND publish_at <= clock_timestamp()
     ORDER BY publish_at DESC, snapshot_number DESC
     LIMIT 1`,
    [eventId],
  );
  return result.rows[0] ?? null;
}

export async function enqueueDueScheduledResultsEmails(
  client: DbClient,
  eventId?: string,
): Promise<number> {
  const dueEvents = await client.query<{ id: string; slug: string; name: string }>(
    `SELECT e.id::text AS id, e.slug, e.name
     FROM events e
     JOIN event_result_snapshots s ON s.event_id = e.id
     WHERE s.status = 'published'
       AND s.publish_at IS NOT NULL
       AND s.publish_at <= clock_timestamp()
       AND ($1::bigint IS NULL OR e.id = $1::bigint)
     GROUP BY e.id, e.slug, e.name
     ORDER BY e.id ASC`,
    [eventId ?? null],
  );

  let totalInserted = 0;
  for (const event of dueEvents.rows) {
    await client.query('SELECT id FROM events WHERE id = $1::bigint FOR UPDATE', [event.id]);
    await reconcileElapsedPublishedSnapshots(client, event.id);
    const snap = await getVisiblePublishedSnapshot(client, event.id);
    if (!snap) continue;
    totalInserted += await enqueueResultsPublishedEmails(
      client,
      event.id,
      event.slug,
      event.name,
      snap.id,
      snap.results,
      snap.awards,
    );
  }
  return totalInserted;
}

export async function enqueueResultsPublishedEmails(
  client: DbClient,
  eventId: string,
  eventSlug: string,
  eventName: string,
  snapshotId: string,
  results: SnapshotGameResult[],
  awards: SnapshotAward[],
): Promise<number> {
  const teamIds = [...new Set(results.map((r) => r.teamId).filter((id): id is string => Boolean(id)))];
  if (teamIds.length === 0) return 0;

  const recipients = await client.query<{ userId: string; email: string }>(
    `SELECT DISTINCT u.id AS "userId", lower(u.email) AS email
     FROM event_team_memberships tm
     JOIN event_memberships em
       ON em.event_id = tm.event_id AND em.user_id = tm.user_id
       AND em.role_code = 'participant' AND em.status = 'active'
     JOIN "user" u ON u.id = tm.user_id
     WHERE tm.event_id = $1::bigint
       AND tm.team_id = ANY($2::bigint[])
       AND tm.active`,
    [eventId, teamIds],
  );

  const awardNote = awards.length > 0 ? ' Ödüller ve jüri geri bildirimleri sonuç sayfasında yayımlandı.' : '';
  let inserted = 0;
  for (const recipient of recipients.rows) {
    const res = await client.query(
      `INSERT INTO email_outbox(
         deduplication_key, event_id, application_id, recipient_email,
         mailbox_channel, message_type, subject, body_text
       )
       VALUES ($1, $2::bigint, NULL, $3, 'event_notification', 'results_published', $4, $5)
       ON CONFLICT (deduplication_key) DO NOTHING`,
      [
        `results:${eventId}:snapshot:${snapshotId}:user:${recipient.userId}`,
        eventId,
        recipient.email,
        `${eventName} sonuçları yayımlandı`,
        `${eventName} etkinliğinin sonuçları yayımlandı.${awardNote} Sonuçları görüntülemek için: /events/${eventSlug}/results`,
      ],
    );
    inserted += res.rowCount ?? 0;
  }
  return inserted;
}
