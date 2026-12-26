import type { Pool, PoolClient } from 'pg';
import { getDatabasePool } from '@/lib/db/pool';
import { fetchBudgetDashboardData, fetchPayoutSummaryData } from '@/lib/budget/budget-repository';
import type { ReportFilters } from './reports-types';

type Db = Pick<Pool, 'query'> | Pick<PoolClient, 'query'>;

function parameters(eventId: string, filters: ReportFilters) {
  return [
    eventId,
    filters.from || null,
    filters.to || null,
    filters.faculty || null,
    filters.department || null,
    filters.classYear ?? null,
    filters.category || null,
  ];
}

function appWhere(alias: string) {
  return alias + '.event_id = $1::bigint' +
    ' AND ($2::date IS NULL OR (' + alias + '.submitted_at AT TIME ZONE \u0027Europe/Istanbul\u0027)::date >= $2::date)' +
    ' AND ($3::date IS NULL OR (' + alias + '.submitted_at AT TIME ZONE \u0027Europe/Istanbul\u0027)::date <= $3::date)' +
    ' AND ($4::text IS NULL OR ' + alias + '.faculty = $4)' +
    ' AND ($5::text IS NULL OR ' + alias + '.department = $5)' +
    ' AND ($6::integer IS NULL OR ' + alias + '.class_year = $6)' +
    ' AND ($7::text IS NULL OR ' + alias + '.category = $7)';
}

function demographicMatch(userExpression: string) {
  return '($4::text IS NULL AND $5::text IS NULL AND $6::integer IS NULL AND $7::text IS NULL) OR EXISTS (' +
    'SELECT 1 FROM event_applications filtered_app ' +
    'WHERE filtered_app.event_id = $1::bigint AND filtered_app.applicant_user_id = ' + userExpression +
    ' AND ($4::text IS NULL OR filtered_app.faculty = $4)' +
    ' AND ($5::text IS NULL OR filtered_app.department = $5)' +
    ' AND ($6::integer IS NULL OR filtered_app.class_year = $6)' +
    ' AND ($7::text IS NULL OR filtered_app.category = $7))';
}

export async function getReportFilterOptions(db: Db, eventId: string) {
  const [faculties, departments, classYears, categories] = await Promise.all([
    db.query<{ value: string }>('SELECT DISTINCT faculty AS value FROM event_applications WHERE event_id = $1::bigint ORDER BY faculty', [eventId]),
    db.query<{ value: string }>('SELECT DISTINCT department AS value FROM event_applications WHERE event_id = $1::bigint ORDER BY department', [eventId]),
    db.query<{ value: number }>('SELECT DISTINCT class_year AS value FROM event_applications WHERE event_id = $1::bigint ORDER BY class_year', [eventId]),
    db.query<{ value: string }>('SELECT DISTINCT category AS value FROM event_applications WHERE event_id = $1::bigint ORDER BY category', [eventId]),
  ]);
  return {
    faculties: faculties.rows.map((row) => row.value),
    departments: departments.rows.map((row) => row.value),
    classYears: classYears.rows.map((row) => row.value),
    categories: categories.rows.map((row) => row.value),
  };
}

export async function getApplicationReport(db: Db, eventId: string, filters: ReportFilters) {
  const values = parameters(eventId, filters);
  const [statusRows, faculties, departments, classYears, categories, repeatRows] = await Promise.all([
    db.query<{ status: string; count: number }>(
      'SELECT application_status AS status, COUNT(*)::int AS count FROM event_applications a WHERE ' + appWhere('a') + ' GROUP BY application_status ORDER BY application_status',
      values,
    ),
    db.query<{ label: string; count: number }>(
      'SELECT faculty AS label, COUNT(*)::int AS count FROM event_applications a WHERE ' + appWhere('a') + ' GROUP BY faculty ORDER BY faculty',
      values,
    ),
    db.query<{ label: string; count: number }>(
      'SELECT department AS label, COUNT(*)::int AS count FROM event_applications a WHERE ' + appWhere('a') + ' GROUP BY department ORDER BY department',
      values,
    ),
    db.query<{ label: string; count: number }>(
      'SELECT class_year::text AS label, COUNT(*)::int AS count FROM event_applications a WHERE ' + appWhere('a') + ' GROUP BY class_year ORDER BY class_year',
      values,
    ),
    db.query<{ label: string; count: number }>(
      'SELECT category AS label, COUNT(*)::int AS count FROM event_applications a WHERE ' + appWhere('a') + ' GROUP BY category ORDER BY category',
      values,
    ),
    db.query<{ count: number }>(
      'SELECT COUNT(*)::int AS count FROM event_applications a WHERE ' + appWhere('a') +
      ' AND EXISTS (SELECT 1 FROM event_applications previous JOIN events previous_event ON previous_event.id = previous.event_id JOIN events current_event ON current_event.id = a.event_id WHERE previous.applicant_user_id = a.applicant_user_id AND previous.event_id <> a.event_id AND previous_event.event_date < current_event.event_date)',
      values,
    ),
  ]);
  const total = statusRows.rows.reduce((sum, row) => sum + row.count, 0);
  const countFor = (status: string) => statusRows.rows.find((row) => row.status === status)?.count ?? 0;
  return {
    total,
    statuses: statusRows.rows,
    accepted: countFor('accepted'),
    rejected: countFor('rejected'),
    waitlisted: countFor('waitlisted'),
    repeats: repeatRows.rows[0]?.count ?? 0,
    breakdowns: {
      faculty: faculties.rows,
      department: departments.rows,
      classYear: classYears.rows,
      category: categories.rows,
    },
  };
}

export async function getTrainingReport(db: Db, eventId: string, filters: ReportFilters) {
  const values = parameters(eventId, filters);
  const match = demographicMatch('attendance.user_id');
  const result = await db.query<{
    title: string;
    starts_at: string;
    planned_minutes: number;
    present_count: number;
    late_count: number;
    excused_count: number;
    absent_count: number;
    attended_session: boolean;
  }>(
    'SELECT training.title, training.starts_at::text AS starts_at, training.planned_minutes,' +
    ' COUNT(attendance.id) FILTER (WHERE attendance.status = \u0027present\u0027)::int AS present_count,' +
    ' COUNT(attendance.id) FILTER (WHERE attendance.status = \u0027late\u0027)::int AS late_count,' +
    ' COUNT(attendance.id) FILTER (WHERE attendance.status = \u0027excused\u0027)::int AS excused_count,' +
    ' COUNT(attendance.id) FILTER (WHERE attendance.status = \u0027absent\u0027)::int AS absent_count,' +
    ' (COUNT(attendance.id) > 0) AS attended_session' +
    ' FROM training_sessions training' +
    ' LEFT JOIN training_attendance attendance ON attendance.event_id = training.event_id AND attendance.training_id = training.id' +
    ' AND (' + match + ')' +
    ' WHERE training.event_id = $1::bigint AND training.status <> \u0027cancelled\u0027' +
    ' AND ($2::date IS NULL OR (training.starts_at AT TIME ZONE \u0027Europe/Istanbul\u0027)::date >= $2::date)' +
    ' AND ($3::date IS NULL OR (training.starts_at AT TIME ZONE \u0027Europe/Istanbul\u0027)::date <= $3::date)' +
    ' GROUP BY training.id, training.title, training.starts_at, training.planned_minutes' +
    ' ORDER BY training.starts_at, training.id',
    values,
  );
  const sessions = result.rows.map((row) => {
    const present = Number(row.present_count);
    const late = Number(row.late_count);
    const excused = Number(row.excused_count);
    const absent = Number(row.absent_count);
    const denominator = present + late + absent;
    return {
      title: row.title,
      startsAt: row.starts_at,
      plannedMinutes: Number(row.planned_minutes),
      present,
      late,
      excused,
      absent,
      attendanceRate: denominator ? Math.round(((present + late) / denominator) * 10000) / 100 : null,
      attendedSession: row.attended_session,
    };
  });
  const plannedMinutes = sessions.reduce((sum, session) => sum + session.plannedMinutes, 0);
  const realizedMinutes = sessions.reduce((sum, session) => sum + (session.attendedSession ? session.plannedMinutes : 0), 0);
  const present = sessions.reduce((sum, session) => sum + session.present, 0);
  const late = sessions.reduce((sum, session) => sum + session.late, 0);
  const absent = sessions.reduce((sum, session) => sum + session.absent, 0);
  const excused = sessions.reduce((sum, session) => sum + session.excused, 0);
  const denominator = present + late + absent;
  return {
    sessions,
    present,
    late,
    absent,
    excused,
    attendanceRate: denominator ? Math.round(((present + late) / denominator) * 10000) / 100 : null,
    plannedMinutes,
    realizedMinutes,
  };
}

export async function getDeliveryReport(db: Db, eventId: string, filters: ReportFilters) {
  const values = parameters(eventId, filters);
  const match = '($4::text IS NULL AND $5::text IS NULL AND $6::integer IS NULL AND $7::text IS NULL) OR EXISTS (' +
    'SELECT 1 FROM event_team_memberships team_member' +
    ' JOIN event_applications filtered_app ON filtered_app.event_id = team_member.event_id AND filtered_app.applicant_user_id = team_member.user_id' +
    ' WHERE team_member.event_id = team.event_id AND team_member.team_id = team.id' +
    ' AND team_member.active = true' +
    ' AND ($4::text IS NULL OR filtered_app.faculty = $4)' +
    ' AND ($5::text IS NULL OR filtered_app.department = $5)' +
    ' AND ($6::integer IS NULL OR filtered_app.class_year = $6)' +
    ' AND ($7::text IS NULL OR filtered_app.category = $7))';
  const result = await db.query<{
    team_count: number;
    submitted_team_count: number;
    unsubmitted_team_count: number;
    version_count: number;
    published_game_count: number;
  }>(
    'WITH eligible_teams AS (' +
    ' SELECT team.id FROM event_teams team' +
    ' WHERE team.event_id = $1::bigint AND team.active = true' +
    ' AND (' + match + ')' +
    ' ), relevant_games AS (' +
    ' SELECT game.id, game.team_id, game.published_version_id, game.published_at FROM event_games game' +
    ' WHERE game.event_id = $1::bigint AND game.is_demo = false' +
    ' ), team_games AS (' +
    ' SELECT game.id, game.team_id, game.published_version_id, game.published_at FROM relevant_games game' +
    ' JOIN eligible_teams team ON team.id = game.team_id' +
    ' ), filtered_versions AS (' +
    ' SELECT version.id, version.game_id FROM event_game_versions version' +
    ' JOIN relevant_games game ON game.id = version.game_id' +
    ' WHERE version.event_id = $1::bigint' +
    ' AND ($2::date IS NULL OR (version.submitted_at AT TIME ZONE \u0027Europe/Istanbul\u0027)::date >= $2::date)' +
    ' AND ($3::date IS NULL OR (version.submitted_at AT TIME ZONE \u0027Europe/Istanbul\u0027)::date <= $3::date)' +
    ' )' +
    ' SELECT (SELECT COUNT(*)::int FROM eligible_teams) AS team_count,' +
    ' (SELECT COUNT(DISTINCT team_id)::int FROM team_games game WHERE EXISTS (SELECT 1 FROM filtered_versions version WHERE version.game_id = game.id)) AS submitted_team_count,' +
    ' GREATEST((SELECT COUNT(*)::int FROM eligible_teams) - (SELECT COUNT(DISTINCT team_id)::int FROM team_games game WHERE EXISTS (SELECT 1 FROM filtered_versions version WHERE version.game_id = game.id)), 0)::int AS unsubmitted_team_count,' +
    ' (SELECT COUNT(*)::int FROM filtered_versions) AS version_count,' +
    ' (SELECT COUNT(*)::int FROM team_games game WHERE game.published_version_id IS NOT NULL' +
    ' AND ($2::date IS NULL OR (game.published_at AT TIME ZONE \u0027Europe/Istanbul\u0027)::date >= $2::date)' +
    ' AND ($3::date IS NULL OR (game.published_at AT TIME ZONE \u0027Europe/Istanbul\u0027)::date <= $3::date)) AS published_game_count',
    values,
  );
  return result.rows[0] ?? {
    team_count: 0,
    submitted_team_count: 0,
    unsubmitted_team_count: 0,
    version_count: 0,
    published_game_count: 0,
  };
}

export async function getJuryReportCounts(db: Db, eventId: string) {
  const [evaluations, votes] = await Promise.all([
    db.query<{ assigned: number; completed: number; evaluated_games: number }>(
      `WITH targets AS (
         SELECT DISTINCT assignment.jury_user_id, game.id AS game_id
         FROM event_jury_assignments assignment
         JOIN event_games game
           ON game.event_id = assignment.event_id
          AND (assignment.scope = 'all' OR game.id = assignment.game_id)
         WHERE assignment.event_id = $1::bigint
           AND assignment.active
           AND game.pinned_version_id IS NOT NULL
           AND NOT game.is_demo
       ), completed AS (
         SELECT target.jury_user_id, target.game_id
         FROM targets target
         JOIN event_jury_evaluations evaluation
           ON evaluation.event_id = $1::bigint
          AND evaluation.game_id = target.game_id
          AND evaluation.jury_user_id = target.jury_user_id
          AND evaluation.status = 'submitted'
       )
       SELECT (SELECT count(*)::int FROM targets) AS assigned,
              (SELECT count(*)::int FROM completed) AS completed,
              (SELECT count(DISTINCT game_id)::int FROM completed) AS evaluated_games`,
      [eventId],
    ),
    db.query<{ valid: number; invalid: number }>(
      `SELECT count(*) FILTER (WHERE status = 'valid')::int AS valid,
              count(*) FILTER (WHERE status = 'invalidated')::int AS invalid
       FROM event_public_votes WHERE event_id = $1::bigint`,
      [eventId],
    ),
  ]);
  return {
    assignedEvaluations: evaluations.rows[0]?.assigned ?? 0,
    completedEvaluations: evaluations.rows[0]?.completed ?? 0,
    evaluatedGames: evaluations.rows[0]?.evaluated_games ?? 0,
    validVotes: votes.rows[0]?.valid ?? 0,
    invalidVotes: votes.rows[0]?.invalid ?? 0,
  };
}

export async function getBudgetReport(db: Db, eventId: string, eventSlug: string) {
  const data = await fetchBudgetDashboardData(db, eventId, eventSlug);
  return data.summary;
}

export async function getPayoutReport(db: Db, eventId: string, filters: ReportFilters) {
  return fetchPayoutSummaryData(db, eventId, filters.from, filters.to);
}

export async function getComparisonRows(db: Db, eventIds: string[]) {
  if (eventIds.length === 0) return [];
  const result = await db.query<{
    event_id: string;
    slug: string;
    name: string;
    year: number;
    applications: number;
    accepted: number;
    attendance_rate: number | null;
    training_minutes: number;
    team_count: number;
    submitted_team_count: number;
    valid_vote_count: number;
    income_cents: string;
    expense_cents: string;
  }>(
    'WITH selected_events AS (SELECT id, slug, name, event_year FROM events WHERE id = ANY($1::bigint[])),' +
    ' app AS (SELECT event_id, COUNT(*)::int AS applications, COUNT(*) FILTER (WHERE application_status = \u0027accepted\u0027)::int AS accepted FROM event_applications WHERE event_id IN (SELECT id FROM selected_events) GROUP BY event_id),' +
    ' att AS (SELECT training.event_id, COUNT(*) FILTER (WHERE attendance.status IN (\u0027present\u0027,\u0027late\u0027))::numeric AS attended, COUNT(*) FILTER (WHERE attendance.status IN (\u0027present\u0027,\u0027late\u0027,\u0027absent\u0027))::numeric AS denominator FROM training_sessions training JOIN training_attendance attendance ON attendance.event_id = training.event_id AND attendance.training_id = training.id WHERE training.event_id IN (SELECT id FROM selected_events) AND training.status <> \u0027cancelled\u0027 GROUP BY training.event_id),' +
    ' training AS (SELECT event_id, SUM(planned_minutes)::int AS training_minutes FROM training_sessions WHERE event_id IN (SELECT id FROM selected_events) AND status <> \u0027cancelled\u0027 GROUP BY event_id),' +
    ' teams AS (SELECT event_id, COUNT(*) FILTER (WHERE active)::int AS team_count FROM event_teams WHERE event_id IN (SELECT id FROM selected_events) GROUP BY event_id),' +
    ' games AS (SELECT game.event_id, COUNT(DISTINCT game.team_id) FILTER (WHERE version.id IS NOT NULL)::int AS submitted_team_count FROM event_games game LEFT JOIN event_game_versions version ON version.event_id = game.event_id AND version.game_id = game.id WHERE game.event_id IN (SELECT id FROM selected_events) AND game.is_demo = false GROUP BY game.event_id),' +
    ' votes AS (SELECT event_id, COUNT(*) FILTER (WHERE status = \u0027valid\u0027)::int AS valid_votes FROM event_public_votes WHERE event_id IN (SELECT id FROM selected_events) GROUP BY event_id),' +
    ' items AS (SELECT event_id, SUM(actual_amount_cents) FILTER (WHERE direction = \u0027income\u0027)::numeric AS income, SUM(actual_amount_cents) FILTER (WHERE direction = \u0027expense\u0027)::numeric AS expense FROM event_budget_items WHERE event_id IN (SELECT id FROM selected_events) GROUP BY event_id),' +
    ' sponsors AS (SELECT event_id, SUM(cash_amount_cents)::numeric AS income FROM event_sponsors WHERE event_id IN (SELECT id FROM selected_events) GROUP BY event_id),' +
    ' catering AS (SELECT event_id, SUM(total_amount_cents)::numeric AS expense FROM event_catering_items WHERE event_id IN (SELECT id FROM selected_events) GROUP BY event_id),' +
    ' payouts AS (SELECT event_id, SUM(amount_cents)::numeric AS expense FROM instructor_payouts WHERE event_id IN (SELECT id FROM selected_events) AND status IN (\u0027approved\u0027,\u0027paid\u0027) GROUP BY event_id)' +
    ' SELECT event.id::text AS event_id, event.slug, event.name, event.event_year AS year,' +
    ' COALESCE(app.applications, 0)::int AS applications, COALESCE(app.accepted, 0)::int AS accepted,' +
    ' CASE WHEN COALESCE(att.denominator, 0) = 0 THEN NULL ELSE ROUND(att.attended * 100 / att.denominator, 2)::float END AS attendance_rate,' +
    ' COALESCE(training.training_minutes, 0)::int AS training_minutes, COALESCE(teams.team_count, 0)::int AS team_count,' +
    ' COALESCE(games.submitted_team_count, 0)::int AS submitted_team_count, COALESCE(votes.valid_votes, 0)::int AS valid_vote_count,' +
    ' (COALESCE(items.income, 0) + COALESCE(sponsors.income, 0))::text AS income_cents,' +
    ' (COALESCE(items.expense, 0) + COALESCE(catering.expense, 0) + COALESCE(payouts.expense, 0))::text AS expense_cents' +
    ' FROM selected_events event LEFT JOIN app ON app.event_id = event.id LEFT JOIN att ON att.event_id = event.id' +
    ' LEFT JOIN training ON training.event_id = event.id LEFT JOIN teams ON teams.event_id = event.id' +
    ' LEFT JOIN games ON games.event_id = event.id LEFT JOIN votes ON votes.event_id = event.id LEFT JOIN items ON items.event_id = event.id' +
    ' LEFT JOIN sponsors ON sponsors.event_id = event.id LEFT JOIN catering ON catering.event_id = event.id LEFT JOIN payouts ON payouts.event_id = event.id' +
    ' ORDER BY event.event_year DESC, event.name',
    [eventIds],
  );
  return result.rows;
}
