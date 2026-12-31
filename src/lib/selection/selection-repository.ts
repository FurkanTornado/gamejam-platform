import type { PoolClient } from 'pg';
import { getDatabasePool } from '@/lib/db/pool';
import { DEFAULT_SELECTION_SETTINGS, type SelectionFilters, type SelectionRow, type SelectionSettings } from './selection-types';

export async function lockEvent(client: PoolClient, id: string) {
  await client.query('SELECT id FROM events WHERE id=$1::bigint FOR UPDATE', [id]);
}
export async function expireInvitations(client: PoolClient, eventId: string) {
  // The event lock is held by the caller. Lock applications before changing invitations.
  await client.query(`SELECT a.id FROM event_applications a
    WHERE a.event_id=$1 AND EXISTS (
      SELECT 1 FROM participation_invitations i WHERE i.application_id=a.id
        AND i.status='pending' AND i.expires_at<=clock_timestamp()
    ) ORDER BY a.id FOR UPDATE OF a`, [eventId]);
  const expired = await client.query<{ application_id: string }>(
    `UPDATE participation_invitations SET status='expired', resolved_at=clock_timestamp()
     WHERE event_id=$1 AND status='pending' AND expires_at <= clock_timestamp()
     RETURNING application_id::text`, [eventId]);
  if (expired.rowCount) {
    await client.query(`UPDATE event_applications SET application_status='withdrawn', updated_at=clock_timestamp()
      WHERE id=ANY($1::bigint[]) AND application_status='accepted'`, [expired.rows.map(r => r.application_id)]);
    await client.query(`INSERT INTO selection_decisions(application_id, decision)
      SELECT unnest($1::bigint[]), 'withdrawn'`, [expired.rows.map(r => r.application_id)]);
    await client.query(`INSERT INTO audit_logs(action,resource_type,resource_id,event_id,outcome,metadata)
      SELECT 'participation:expire','event_application', x::text, $1,'succeeded','{}'::jsonb
      FROM unnest($2::bigint[]) x`, [eventId, expired.rows.map(r => r.application_id)]);
  }
}
export async function getSelectionSettings(eventId: string, client?: PoolClient): Promise<SelectionSettings> {
  const result = await (client ?? getDatabasePool()).query(
    `SELECT criteria, class_priority::float8 AS "classPriority", rejection_priority::float8 AS "rejectionPriority",
      to_char(response_deadline AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "responseDeadline" FROM event_selection_settings WHERE event_id=$1`, [eventId]);
  return result.rows[0] ?? DEFAULT_SELECTION_SETTINGS;
}
export async function saveSelectionSettings(client: PoolClient, eventId: string, settings: SelectionSettings) {
  await client.query(`INSERT INTO event_selection_settings(event_id,criteria,class_priority,rejection_priority,response_deadline)
    VALUES ($1,$2::jsonb,$3,$4,$5::timestamptz) ON CONFLICT(event_id) DO UPDATE SET
    criteria=excluded.criteria,class_priority=excluded.class_priority,rejection_priority=excluded.rejection_priority,
    response_deadline=excluded.response_deadline`, [eventId,JSON.stringify(settings.criteria),settings.classPriority,
    settings.rejectionPriority,settings.responseDeadline]);
}
export async function hasSelectionEvaluations(client: PoolClient | undefined, eventId: string) {
  const result = await (client ?? getDatabasePool()).query(`SELECT EXISTS(SELECT 1 FROM application_evaluations ev
    JOIN event_applications a ON a.id=ev.application_id WHERE a.event_id=$1) AS present`, [eventId]);
  return Boolean(result.rows[0].present);
}
export async function listSelectionRows(eventId: string, reviewer: string, settings: SelectionSettings,
  filters: SelectionFilters, client?: PoolClient): Promise<{ rows: SelectionRow[]; count: number }> {
  const order = filters.sort === 'name' ? '"fullName" ASC, id::bigint ASC'
    : filters.sort === 'department' ? 'department ASC, total DESC, id::bigint ASC'
    : 'total DESC, id::bigint ASC';
  const page = Math.max(1, Math.min(100000, Math.trunc(filters.page || 1)));
  const size = Math.max(1, Math.min(100, Math.trunc(filters.size || 20)));
  const result = await (client ?? getDatabasePool()).query(
    `WITH base AS (
      SELECT a.id::text AS id, (a.applicant_user_id=$2) AS "isOwn", a.full_name AS "fullName", a.category, a.class_year AS "classYear", a.department,
        CASE WHEN a.application_status='accepted' AND EXISTS (
          SELECT 1 FROM participation_invitations expired_invite
          WHERE expired_invite.application_id=a.id AND expired_invite.status='pending'
            AND expired_invite.expires_at<=clock_timestamp()
        ) THEN 'withdrawn' ELSE a.application_status END AS "applicationStatus",
        a.email_verification_status AS "emailVerificationStatus",
        a.student_status_verification AS "studentStatusVerification", a.github_url AS "githubUrl",
        a.portfolio_url AS "portfolioUrl", coalesce(pr.items,'[]'::jsonb) AS "previousRejections",
        coalesce(sc.score,0) AS "weightedScore", coalesce(sc.n,0)::int AS "reviewerCount",
        gh.status AS "githubStatus", coalesce(me.scores,'{}'::jsonb) AS "myScores", coalesce(me.private_note,'') AS "myNote",
        CASE WHEN a.class_year IN (2,3) THEN $4::float8 ELSE 0 END AS "classBonus",
        CASE WHEN pr.items IS NOT NULL THEN $5::float8 ELSE 0 END AS "rejectionBonus"
      FROM event_applications a
      LEFT JOIN LATERAL (
        SELECT jsonb_agg(DISTINCT jsonb_build_object('name',e.name,'year',e.event_year)) AS items
        FROM event_applications old JOIN events e ON e.id=old.event_id
        WHERE old.event_id<>a.event_id AND old.application_status='rejected'
          AND e.status<>'draft' AND e.event_date < (SELECT current_event.event_date FROM events current_event WHERE current_event.id=a.event_id)
          AND (old.applicant_user_id=a.applicant_user_id OR
            (old.student_status_verification='verified' AND a.student_status_verification='verified'
              AND old.student_number=a.student_number))
      ) pr ON true
      LEFT JOIN LATERAL (
        SELECT avg(v.score)::float8 AS score, count(*) AS n FROM (
          SELECT sum((ev.scores->> (c->>'key'))::numeric * (c->>'weight')::numeric)
            / NULLIF(sum((c->>'weight')::numeric),0) AS score
          FROM application_evaluations ev
          CROSS JOIN jsonb_array_elements($3::jsonb) c
          WHERE ev.application_id=a.id AND ev.scores ? (c->>'key') AND (c->>'weight')::numeric>0
          GROUP BY ev.reviewer_id
          HAVING count(*)=(SELECT count(*) FROM jsonb_array_elements($3::jsonb) x WHERE (x->>'weight')::numeric>0)
        ) v
      ) sc ON true
      LEFT JOIN github_review_checks gh ON gh.application_id=a.id
      LEFT JOIN application_evaluations me ON me.application_id=a.id AND me.reviewer_id=$2
      WHERE a.event_id=$1 AND a.application_status<>'draft'
    ), ranked AS (
      SELECT *, ("weightedScore"+"classBonus"+"rejectionBonus") AS total FROM base
    ), filtered AS (
      SELECT * FROM ranked WHERE ($6::text IS NULL OR "applicationStatus"=$6)
        AND ($7::text IS NULL OR category=$7) AND ($8::int IS NULL OR "classYear"=$8)
        AND ($9::text IS NULL OR department=$9) AND ($10::text IS NULL OR "studentStatusVerification"=$10)
        AND ($11::boolean IS NULL OR (jsonb_array_length("previousRejections")>0)=$11)
        AND (NOT $14::boolean OR ("applicationStatus" IN ('under_review','waitlisted')
          AND "emailVerificationStatus"='verified' AND "studentStatusVerification"='verified'))
    ) SELECT coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY ${order}) FROM
      (SELECT * FROM filtered ORDER BY ${order} LIMIT $12 OFFSET $13) p),'[]'::jsonb) AS rows,
      (SELECT count(*)::int FROM filtered) AS count`,
    [eventId,reviewer,JSON.stringify(settings.criteria),settings.classPriority,settings.rejectionPriority,
      filters.status || null,filters.category || null,filters.classYear ? Number(filters.classYear) : null,
      filters.department || null,filters.verification || null,
      filters.previousRejection === 'true' ? true : filters.previousRejection === 'false' ? false : null,
      size,(page-1)*size,Boolean(filters.eligible)]);
  const rows = result.rows[0].rows as (SelectionRow & { id: number | string })[];
  return { rows: rows.map(r => ({...r,id:String(r.id), ...(r.isOwn ? {
    weightedScore:null,classBonus:null,rejectionBonus:null,total:null,myScores:{},myNote:'',reviewerCount:0,
  } : {})})), count: result.rows[0].count };
}
export async function writeEvaluation(client: PoolClient, id: string, reviewer: string, scores: Record<string,number>, note: string) {
  await client.query(`INSERT INTO application_evaluations(application_id,reviewer_id,scores,private_note)
    VALUES($1,$2,$3::jsonb,$4) ON CONFLICT(application_id,reviewer_id) DO UPDATE SET
    scores=excluded.scores,private_note=excluded.private_note,updated_at=clock_timestamp()`,
    [id,reviewer,JSON.stringify(scores),note]);
}
export async function writeDecision(client: PoolClient, id: string, actor: string, decision: string, reason: string) {
  await client.query('UPDATE event_applications SET application_status=$2,updated_at=clock_timestamp() WHERE id=$1', [id,decision]);
  await client.query('INSERT INTO selection_decisions(application_id,actor_id,decision,manual_reason) VALUES($1,$2,$3,$4)',
    [id,actor,decision,reason]);
}
export async function categoryUsage(client: PoolClient, eventId: string) {
  const result = await client.query<{category:string; used:number}>(`SELECT a.category,count(*)::int AS used
    FROM participation_invitations i JOIN event_applications a ON a.id=i.application_id
    WHERE i.event_id=$1 AND (i.status='confirmed' OR (i.status='pending' AND i.expires_at>clock_timestamp()))
    GROUP BY a.category`, [eventId]);
  return result.rows;
}
export async function validateCategoryUpdate(client: PoolClient, eventId: string, categories: {name:string;capacity:number}[]) {
  const result = await client.query<{category:string}>(`SELECT DISTINCT category FROM event_applications WHERE event_id=$1`, [eventId]);
  if (result.rows.some(r => !categories.some(c => c.name===r.category))) return false;
  const usage = await categoryUsage(client,eventId);
  return usage.every(r => (categories.find(c => c.name===r.category)?.capacity ?? 0)>=r.used);
}
export async function createInvitation(client: PoolClient, id: string, app: string, event: string, hash: string, deadline: string) {
  await client.query(`INSERT INTO participation_invitations(id,application_id,event_id,token_hash,expires_at)
    VALUES($1,$2,$3,$4,$5::timestamptz)`, [id,app,event,hash,deadline]);
}
export async function pendingInvitation(client: PoolClient | undefined, event: string, user: string, includeExpired = false) {
  const result = await (client ?? getDatabasePool()).query<{id:string;applicationId:string;tokenHash:string;expiresAt:string}>(`
    SELECT i.id::text, i.application_id::text AS "applicationId", i.token_hash AS "tokenHash",
      i.expires_at::text AS "expiresAt" FROM participation_invitations i
    JOIN event_applications a ON a.id=i.application_id
    WHERE i.event_id=$1 AND a.applicant_user_id=$2 AND i.status='pending'
      AND ($3::boolean OR i.expires_at>clock_timestamp())
    ORDER BY i.expires_at DESC LIMIT 1`, [event,user,includeExpired]);
  return result.rows[0] ?? null;
}
export async function resolveInvitation(client: PoolClient, id: string, status: 'confirmed'|'declined') {
  const result = await client.query(`UPDATE participation_invitations SET status=$2,resolved_at=clock_timestamp()
    WHERE id=$1 AND status='pending' AND expires_at>clock_timestamp() RETURNING id`, [id,status]);
  return !!result.rowCount;
}
export async function grantParticipant(client: PoolClient, event: string, user: string) {
  await client.query(`INSERT INTO event_memberships(event_id,user_id,role_code,assigned_by)
    VALUES($1,$2,'participant',$2) ON CONFLICT(event_id,user_id,role_code)
    DO UPDATE SET status='active',revoked_at=NULL`, [event,user]);
}
