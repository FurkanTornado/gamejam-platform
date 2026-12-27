import type { PoolClient } from 'pg';
import { getDatabasePool } from '@/lib/db/pool';
import { AppError, toAppError } from '@/lib/errors/app-error';
import type { AuthenticatedPrincipal } from '@/lib/auth/roles';
import { findEventBySlugForAuth } from '@/lib/auth/auth-repository';
import { findVisibleEventBySlugForPrincipal } from '@/lib/events/event-repository';
import { createGamePreviewToken } from '@/lib/games/game-access';
import { findActiveTeamForUser, hasActiveRole } from '@/lib/teams/team-repository';
import { computeRankedScores, rationalToFixed, decimalToRational, scaleDecimalToHundredths } from './jury-math';
import {
  createAssignment,
  endAssignment,
  enqueueResultsPublishedEmails,
  getActiveTeamMembersMap,
  getPublishedVoteCounts,
  getRubric,
  getVisiblePublishedSnapshot,
  hasAnyEvaluationForEvent,
  isJuryAssignedToGame,
  isUserOnGameTeam,
  listAssignments,
  listAwardDefinitions,
  listEvaluationHistory,
  listEvaluationsForEvent,
  listExclusions,
  listJuryMembers,
  listPinnedGamesForEvent,
  listResultSnapshots,
  lockEvent,
  reconcileElapsedPublishedSnapshots,
  upsertRubric,
} from './jury-repository';
import {
  JURY_CRITERION_KEY_RE,
  normalizeScoreInputKey,
  type AwardKind,
  type RubricCriterion,
  type SnapshotAward,
  type SnapshotGameResult,
  type SnapshotVoteSummary,
} from './jury-types';

const POSITIVE_BIGINT_RE = /^[1-9]\d{0,17}$/;
const INVALID_UNICODE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?:^|[^\uD800-\uDBFF])[\uDC00-\uDFFF]/;
const ISTANBUL_LOCAL_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/;

export class EvaluationConflictError extends AppError {
  constructor(
    message: string,
    public readonly currentRevision: number,
    public readonly currentStatus: string,
    public readonly currentUpdatedAt: string,
  ) {
    super('CONFLICT', message);
    this.name = 'EvaluationConflictError';
  }
}

function parseId(value: unknown, label: string): string {
  if (typeof value !== 'string' || !POSITIVE_BIGINT_RE.test(value)) {
    throw new AppError('VALIDATION_ERROR', `${label} geçersiz.`);
  }
  return value;
}

function parseText(value: unknown, max: number, label: string, required = false): string {
  if (value === undefined || value === null) {
    if (required) throw new AppError('VALIDATION_ERROR', `${label} gereklidir.`);
    return '';
  }
  if (typeof value !== 'string' || value.includes('\0') || INVALID_UNICODE.test(value)) {
    throw new AppError('VALIDATION_ERROR', `${label} geçersiz.`);
  }
  const trimmed = value.trim();
  if (required && !trimmed) {
    throw new AppError('VALIDATION_ERROR', `${label} gereklidir.`);
  }
  if (trimmed.length > max) {
    throw new AppError('VALIDATION_ERROR', `${label} en fazla ${max} karakter olabilir.`);
  }
  return trimmed;
}

function parseObject(value: unknown, label = 'İstek gövdesi'): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new AppError('VALIDATION_ERROR', `${label} geçersiz.`);
  }
  return value as Record<string, unknown>;
}

function parseFiniteNumber(value: unknown, label: string): number {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new AppError('VALIDATION_ERROR', `${label} geçerli bir sayı olmalıdır.`);
    return value;
  }
  if (typeof value === 'string' && /^-?\d+(?:\.\d{1,2})?$/.test(value.trim())) {
    const parsed = Number(value.trim());
    if (Number.isFinite(parsed)) return parsed;
  }
  throw new AppError('VALIDATION_ERROR', `${label} geçerli bir sayı olmalıdır.`);
}

export function parseIstanbulTimestampInput(value: unknown, label: string): string | null {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || value.includes('\0') || INVALID_UNICODE.test(value)) {
    throw new AppError('VALIDATION_ERROR', `${label} geçersiz.`);
  }
  const trimmed = value.trim();
  if (!trimmed) return null;
  let candidate: Date;
  if (ISTANBUL_LOCAL_RE.test(trimmed)) {
    const withSeconds = trimmed.length === 16 ? `${trimmed}:00` : trimmed;
    candidate = new Date(`${withSeconds}+03:00`);
  } else if (/(?:Z|[+-]\d{2}:\d{2})$/.test(trimmed)) {
    candidate = new Date(trimmed);
  } else {
    throw new AppError('VALIDATION_ERROR', `${label} geçerli bir tarih/saat olmalıdır.`);
  }
  if (!Number.isFinite(candidate.getTime())) {
    throw new AppError('VALIDATION_ERROR', `${label} geçerli bir tarih/saat olmalıdır.`);
  }
  return candidate.toISOString();
}

export function validateRubricCriteria(raw: unknown): RubricCriterion[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new AppError('VALIDATION_ERROR', 'En az bir değerlendirme ölçütü tanımlanmalıdır.');
  }
  if (raw.length > 20) {
    throw new AppError('VALIDATION_ERROR', 'En fazla 20 ölçüt tanımlanabilir.');
  }

  const seenKeys = new Set<string>();
  const criteria: RubricCriterion[] = [];
  const ZERO = BigInt(0);
  const HUNDRED_SCALED = BigInt(10000);
  let weightTotalHundredths = ZERO;

  for (let i = 0; i < raw.length; i += 1) {
    const item = parseObject(raw[i], `Ölçüt ${i + 1}`);
    const name = parseText(item.name, 120, `Ölçüt ${i + 1} adı`, true);
    const description = parseText(item.description, 500, `Ölçüt ${i + 1} açıklaması`, false);
    const rawKey = typeof item.key === 'string' && item.key.trim()
      ? item.key.trim()
      : normalizeScoreInputKey(name);
    if (!JURY_CRITERION_KEY_RE.test(rawKey)) {
      throw new AppError('VALIDATION_ERROR', `Ölçüt ${i + 1} anahtarı geçersiz.`);
    }
    if (seenKeys.has(rawKey)) {
      throw new AppError('VALIDATION_ERROR', `Ölçüt anahtarı benzersiz olmalıdır: ${rawKey}`);
    }
    seenKeys.add(rawKey);

    if (item.minScore === undefined || item.minScore === null || item.minScore === '') {
      throw new AppError('VALIDATION_ERROR', `Ölçüt ${i + 1} en düşük puanı belirtilmelidir.`);
    }
    if (item.maxScore === undefined || item.maxScore === null || item.maxScore === '') {
      throw new AppError('VALIDATION_ERROR', `Ölçüt ${i + 1} en yüksek puanı belirtilmelidir.`);
    }
    if (item.weight === undefined || item.weight === null || item.weight === '') {
      throw new AppError('VALIDATION_ERROR', `Ölçüt ${i + 1} ağırlığı belirtilmelidir.`);
    }

    const minScore = parseFiniteNumber(item.minScore, `Ölçüt ${i + 1} en düşük puanı`);
    const maxScore = parseFiniteNumber(item.maxScore, `Ölçüt ${i + 1} en yüksek puanı`);
    const weight = parseFiniteNumber(item.weight, `Ölçüt ${i + 1} ağırlığı`);

    if (minScore < 0 || maxScore < 0) {
      throw new AppError('VALIDATION_ERROR', `Ölçüt ${i + 1} puan aralığı negatif olamaz.`);
    }
    if (maxScore <= minScore) {
      throw new AppError('VALIDATION_ERROR', `Ölçüt ${i + 1} en yüksek puanı en düşük puandan büyük olmalıdır.`);
    }
    if (maxScore > 10000) {
      throw new AppError('VALIDATION_ERROR', `Ölçüt ${i + 1} en yüksek puanı çok büyük.`);
    }
    const minScaled = scaleDecimalToHundredths(minScore);
    const maxScaled = scaleDecimalToHundredths(maxScore);
    if (minScaled === null || maxScaled === null) {
      throw new AppError('VALIDATION_ERROR', `Ölçüt ${i + 1} puan aralığı en fazla iki ondalık basamak içerebilir.`);
    }

    const weightScaled = scaleDecimalToHundredths(weight);
    if (weightScaled === null || weightScaled <= ZERO || weightScaled > HUNDRED_SCALED) {
      throw new AppError('VALIDATION_ERROR', `Ölçüt ${i + 1} ağırlığı pozitif ve en fazla 100 olmalıdır.`);
    }
    weightTotalHundredths += weightScaled;

    criteria.push({ key: rawKey, name, description, minScore, maxScore, weight });
  }

  if (weightTotalHundredths !== HUNDRED_SCALED) {
    throw new AppError('VALIDATION_ERROR', 'Ölçüt ağırlıklarının toplamı tam 100 olmalıdır.');
  }

  return criteria;
}

async function requireEvent(slug: string) {
  const event = await findEventBySlugForAuth(slug.trim());
  if (!event) throw new AppError('NOT_FOUND', 'Etkinlik bulunamadı.');
  return event;
}

async function requireOrganizerForEvent(
  principal: AuthenticatedPrincipal,
  slug: string,
) {
  const event = await requireEvent(slug);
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

async function requireJuryForEvent(principal: AuthenticatedPrincipal, slug: string) {
  const event = await requireEvent(slug);
  const client = await getDatabasePool().connect();
  try {
    const isJury = await hasActiveRole(client, event.id, principal.userId, ['jury']);
    if (!isJury) {
      const hasAny =
        principal.globalRoles.includes('system_admin') ||
        (await hasActiveRole(client, event.id, principal.userId, [
          'organizer', 'instructor', 'assistant', 'participant', 'applicant',
        ]));
      throw new AppError(hasAny ? 'FORBIDDEN' : 'NOT_FOUND', hasAny ? 'Bu alan yalnız etkinlik jürisine açıktır.' : 'Etkinlik bulunamadı.');
    }
    return event;
  } finally {
    client.release();
  }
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
    throw toAppError(error, 'INTERNAL', 'Jüri veya sonuç işlemi tamamlanamadı.');
  } finally {
    client.release();
  }
}

async function computeMissingMatrix(client: PoolClient, eventId: string) {
  const pinnedGames = await listPinnedGamesForEvent(client, eventId);
  const juryMembers = await listJuryMembers(client, eventId);
  const assignments = await listAssignments(client, eventId);
  const exclusions = await listExclusions(client, eventId);
  const evaluations = await listEvaluationsForEvent(client, eventId);

  const activeAssignments = assignments.filter((a) => a.active);
  const activeExclusionSet = new Set(
    exclusions.filter((x) => x.active).map((x) => `${x.gameId}:${x.juryUserId}`),
  );
  const evalMap = new Map(evaluations.map((e) => [`${e.gameId}:${e.juryUserId}`, e]));
  const juryMap = new Map(juryMembers.map((j) => [j.userId, j]));

  const teamMemberPairs = new Set<string>();
  const tmRes = await client.query<{ teamId: string; userId: string }>(
    `SELECT team_id::text AS "teamId", user_id AS "userId"
     FROM event_team_memberships
     WHERE event_id = $1::bigint AND active`,
    [eventId],
  );
  for (const row of tmRes.rows) {
    teamMemberPairs.add(`${row.teamId}:${row.userId}`);
  }

  const missing: Array<{
    gameId: string;
    gameTitle: string;
    juryUserId: string;
    juryName: string;
    status: 'missing' | 'draft';
  }> = [];

  for (const game of pinnedGames) {
    const assignedIds = new Set<string>();
    for (const assignment of activeAssignments) {
      if (assignment.scope === 'all' || (assignment.scope === 'selected' && assignment.gameId === game.gameId)) {
        if (juryMap.has(assignment.juryUserId)) {
          assignedIds.add(assignment.juryUserId);
        }
      }
    }
    for (const juryUserId of assignedIds) {
      if (game.teamId && teamMemberPairs.has(`${game.teamId}:${juryUserId}`)) {
        continue;
      }
      if (activeExclusionSet.has(`${game.gameId}:${juryUserId}`)) {
        continue;
      }
      const evaluation = evalMap.get(`${game.gameId}:${juryUserId}`);
      if (!evaluation) {
        missing.push({
          gameId: game.gameId,
          gameTitle: game.title,
          juryUserId,
          juryName: juryMap.get(juryUserId)?.name ?? 'Jüri üyesi',
          status: 'missing',
        });
      } else if (evaluation.status === 'draft') {
        missing.push({
          gameId: game.gameId,
          gameTitle: game.title,
          juryUserId,
          juryName: juryMap.get(juryUserId)?.name ?? 'Jüri üyesi',
          status: 'draft',
        });
      }
    }
  }

  return {
    pinnedGames,
    juryMembers,
    assignments,
    exclusions,
    evaluations,
    missing,
  };
}

export async function getOrganizerJuryOverview(principal: AuthenticatedPrincipal, slug: string) {
  const event = await requireOrganizerForEvent(principal, slug);
  const client = await getDatabasePool().connect();
  try {
    const rubric = await getRubric(client, event.id);
    const matrix = await computeMissingMatrix(client, event.id);
    const history = await listEvaluationHistory(client, event.id);
    return {
      event,
      rubric,
      juryMembers: matrix.juryMembers,
      pinnedGames: matrix.pinnedGames.map(({ snapshot: _s, ...g }) => g),
      assignments: matrix.assignments,
      exclusions: matrix.exclusions,
      evaluations: matrix.evaluations,
      missing: matrix.missing,
      history: history.rows,
      historyTruncated: history.truncated,
    };
  } finally {
    client.release();
  }
}

export async function saveOrganizerRubric(
  principal: AuthenticatedPrincipal,
  slug: string,
  body: unknown,
) {
  const event = await requireOrganizerForEvent(principal, slug);
  const obj = parseObject(body);
  const criteria = validateRubricCriteria(obj.criteria);

  return withEventTx(event.id, async (client) => {
    if (await hasAnyEvaluationForEvent(client, event.id)) {
      throw new AppError('CONFLICT', 'İlk değerlendirme kaydedildikten sonra ölçütler değiştirilemez.');
    }
    await upsertRubric(client, event.id, criteria, principal.userId);
    return { saved: true, criteria };
  });
}

export async function assignJuryMember(
  principal: AuthenticatedPrincipal,
  slug: string,
  body: unknown,
) {
  const event = await requireOrganizerForEvent(principal, slug);
  const obj = parseObject(body);
  const juryUserId = parseText(obj.juryUserId, 128, 'Jüri üyesi', true);
  const scope = obj.scope === 'all' ? 'all' : obj.scope === 'selected' ? 'selected' : null;
  if (!scope) {
    throw new AppError('VALIDATION_ERROR', 'Atama kapsamı "all" veya "selected" olmalıdır.');
  }
  const gameId = scope === 'selected' ? parseId(obj.gameId, 'Oyun kimliği') : null;

  return withEventTx(event.id, async (client) => {
    const isJury = await hasActiveRole(client, event.id, juryUserId, ['jury']);
    if (!isJury) {
      throw new AppError('VALIDATION_ERROR', 'Seçilen kişinin bu etkinlikte etkin jüri rolü olmalıdır.');
    }
    if (scope === 'selected' && gameId) {
      const gameRes = await client.query<{ teamId: string | null; isDemo: boolean }>(
        'SELECT team_id::text AS "teamId", is_demo AS "isDemo" FROM event_games WHERE event_id = $1::bigint AND id = $2::bigint',
        [event.id, gameId],
      );
      const game = gameRes.rows[0];
      if (!game || game.isDemo) {
        throw new AppError('NOT_FOUND', 'Oyun bulunamadı.');
      }
      if (await isUserOnGameTeam(client, event.id, game.teamId, juryUserId)) {
        throw new AppError('CONFLICT', 'Jüri üyesi kendi takımının oyununa atanamaz.');
      }
    }
    try {
      const id = await createAssignment(client, event.id, juryUserId, scope, gameId, principal.userId);
      return { id };
    } catch (error) {
      const pgCode = (error as { code?: string })?.code;
      if (pgCode === '23505') {
        throw new AppError('CONFLICT', 'Bu jüri ataması zaten etkin.');
      }
      throw error;
    }
  });
}

export async function revokeJuryAssignment(
  principal: AuthenticatedPrincipal,
  slug: string,
  assignmentId: string,
  body: unknown,
) {
  const event = await requireOrganizerForEvent(principal, slug);
  const id = parseId(assignmentId, 'Atama kimliği');
  const obj = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  const reason = parseText(obj.reason, 1000, 'Gerekçe', false);

  return withEventTx(event.id, async (client) => {
    const ended = await endAssignment(client, event.id, id, principal.userId, reason);
    if (!ended) throw new AppError('NOT_FOUND', 'Etkin jüri ataması bulunamadı.');
    return { ended: true };
  });
}

export async function excludeJuryFromGame(
  principal: AuthenticatedPrincipal,
  slug: string,
  body: unknown,
) {
  const event = await requireOrganizerForEvent(principal, slug);
  const obj = parseObject(body);
  const gameId = parseId(obj.gameId, 'Oyun kimliği');
  const juryUserId = parseText(obj.juryUserId, 128, 'Jüri üyesi', true);
  const reason = parseText(obj.reason, 1000, 'Hariç tutma gerekçesi', true);

  return withEventTx(event.id, async (client) => {
    const gameRes = await client.query('SELECT 1 FROM event_games WHERE event_id = $1::bigint AND id = $2::bigint AND NOT is_demo', [event.id, gameId]);
    if (!gameRes.rowCount) throw new AppError('NOT_FOUND', 'Oyun bulunamadı.');
    const isJury = await hasActiveRole(client, event.id, juryUserId, ['jury']);
    if (!isJury) throw new AppError('VALIDATION_ERROR', 'Jüri üyesi bulunamadı.');

    const res = await client.query<{ id: string }>(
      `INSERT INTO event_jury_exclusions(event_id, game_id, jury_user_id, reason, actor_user_id)
       VALUES ($1::bigint, $2::bigint, $3, $4, $5)
       ON CONFLICT (event_id, game_id, jury_user_id) WHERE active DO NOTHING
       RETURNING id::text AS id`,
      [event.id, gameId, juryUserId, reason, principal.userId],
    );
    if (!res.rows[0]) {
      throw new AppError('CONFLICT', 'Bu jüri üyesi bu oyun için zaten hariç tutulmuş.');
    }
    return { id: res.rows[0].id };
  });
}

export async function revokeJuryExclusion(
  principal: AuthenticatedPrincipal,
  slug: string,
  exclusionId: string,
) {
  const event = await requireOrganizerForEvent(principal, slug);
  const id = parseId(exclusionId, 'Hariç tutma kimliği');
  return withEventTx(event.id, async (client) => {
    const res = await client.query(
      `UPDATE event_jury_exclusions
       SET active = false, revoked_at = clock_timestamp(), revoked_by = $3
       WHERE event_id = $1::bigint AND id = $2::bigint AND active`,
      [event.id, id, principal.userId],
    );
    if (!res.rowCount) throw new AppError('NOT_FOUND', 'Etkin hariç tutma kaydı bulunamadı.');
    return { revoked: true };
  });
}

export async function reopenJuryEvaluation(
  principal: AuthenticatedPrincipal,
  slug: string,
  evaluationId: string,
  body: unknown,
) {
  const event = await requireOrganizerForEvent(principal, slug);
  const id = parseId(evaluationId, 'Değerlendirme kimliği');
  const obj = parseObject(body);
  const reason = parseText(obj.reason, 1000, 'Yeniden açma gerekçesi', true);

  return withEventTx(event.id, async (client) => {
    const current = await client.query<{
      id: string;
      status: string;
      scores: Record<string, number>;
      teamFeedback: string;
      privateNote: string;
    }>(
      `SELECT id::text AS id, status, scores,
              team_feedback AS "teamFeedback", private_note AS "privateNote"
       FROM event_jury_evaluations
       WHERE event_id = $1::bigint AND id = $2::bigint
       FOR UPDATE`,
      [event.id, id],
    );
    const evalRow = current.rows[0];
    if (!evalRow) throw new AppError('NOT_FOUND', 'Değerlendirme bulunamadı.');
    if (evalRow.status !== 'submitted') {
      throw new AppError('CONFLICT', 'Yalnız onaylanmış değerlendirmeler yeniden açılabilir.');
    }

    await client.query("SET LOCAL gamejam.reopen_evaluation = 'on'");
    await client.query(
      `UPDATE event_jury_evaluations
       SET status = 'draft', submitted_at = NULL, revision = revision + 1, updated_at = clock_timestamp()
       WHERE event_id = $1::bigint AND id = $2::bigint`,
      [event.id, id],
    );
    await client.query(
      `INSERT INTO event_jury_evaluation_history(
         event_id, evaluation_id, action,
         before_status, after_status,
         before_scores, after_scores,
         before_team_feedback, after_team_feedback,
         before_private_note, after_private_note,
         actor_user_id, reason
       )
       VALUES ($1::bigint, $2::bigint, 'reopened', 'submitted', 'draft', $3::jsonb, $3::jsonb, $4, $4, $5, $5, $6, $7)`,
      [
        event.id,
        id,
        JSON.stringify(evalRow.scores),
        evalRow.teamFeedback,
        evalRow.privateNote,
        principal.userId,
        reason,
      ],
    );
    return { reopened: true };
  });
}

export async function getJuryWorkspace(principal: AuthenticatedPrincipal, slug: string) {
  const event = await requireJuryForEvent(principal, slug);
  const client = await getDatabasePool().connect();
  try {
    const rubric = await getRubric(client, event.id);
    const pinnedGames = await listPinnedGamesForEvent(client, event.id);
    const assignments = await listAssignments(client, event.id);
    const exclusions = await listExclusions(client, event.id);
    const myEvaluations = await client.query<{
      id: string;
      gameId: string;
      pinnedVersionId: string;
      scores: Record<string, number>;
      teamFeedback: string;
      privateNote: string;
      status: 'draft' | 'submitted';
      revision: number;
      submittedAt: string | null;
      updatedAt: string;
    }>(
      `SELECT id::text AS id, game_id::text AS "gameId", pinned_version_id::text AS "pinnedVersionId",
              scores, team_feedback AS "teamFeedback", private_note AS "privateNote",
              status, revision, submitted_at::text AS "submittedAt", updated_at::text AS "updatedAt"
       FROM event_jury_evaluations
       WHERE event_id = $1::bigint AND jury_user_id = $2`,
      [event.id, principal.userId],
    );

    const myActiveAssignments = assignments.filter((a) => a.active && a.juryUserId === principal.userId);
    const hasAll = myActiveAssignments.some((a) => a.scope === 'all');
    const selectedIds = new Set(myActiveAssignments.filter((a) => a.scope === 'selected' && a.gameId).map((a) => a.gameId!));
    const myExcludedIds = new Set(exclusions.filter((x) => x.active && x.juryUserId === principal.userId).map((x) => x.gameId));
    const evalByGame = new Map(myEvaluations.rows.map((e) => [e.gameId, e]));

    const assignedGames = [];
    for (const game of pinnedGames) {
      if (!hasAll && !selectedIds.has(game.gameId)) continue;
      if (await isUserOnGameTeam(client, event.id, game.teamId, principal.userId)) continue;
      const previewToken = await createGamePreviewToken(principal, game.pinnedVersionId);
      const snapshot = game.snapshot ?? {};
      const screenshotIds = Array.isArray(snapshot.screenshotFileIds) ? snapshot.screenshotFileIds.length : 0;
      assignedGames.push({
        gameId: game.gameId,
        slug: game.slug,
        title: game.title,
        teamName: game.teamName,
        pinnedVersionId: game.pinnedVersionId,
        versionNumber: game.versionNumber,
        shortDescription: String(snapshot.shortDescription ?? ''),
        description: String(snapshot.description ?? ''),
        instructions: String(snapshot.instructions ?? ''),
        genre: String(snapshot.genre ?? ''),
        engine: String(snapshot.engine ?? ''),
        hasHtml5: game.hasHtml5,
        hasDownload: game.hasDownload,
        hasCover: game.hasCover,
        screenshotCount: screenshotIds,
        previewToken,
        excluded: myExcludedIds.has(game.gameId),
        evaluation: evalByGame.get(game.gameId) ?? null,
      });
    }

    return {
      event,
      rubric: rubric ? { criteria: rubric.criteria, locked: rubric.locked } : null,
      games: assignedGames,
    };
  } finally {
    client.release();
  }
}

export async function saveJuryEvaluation(
  principal: AuthenticatedPrincipal,
  slug: string,
  gameIdParam: string,
  body: unknown,
) {
  const event = await requireJuryForEvent(principal, slug);
  const gameId = parseId(gameIdParam, 'Oyun kimliği');
  const obj = parseObject(body);

  // AC-14 guard: reject any attempt to target another jury member explicitly
  if (obj.juryUserId !== undefined && obj.juryUserId !== principal.userId) {
    throw new AppError('FORBIDDEN', 'Başka bir jüri üyesinin değerlendirmesini değiştiremezsiniz.');
  }

  const submit = Boolean(obj.submit);
  const teamFeedback = parseText(obj.teamFeedback, 5000, 'Takıma geri bildirim', false);
  const privateNote = parseText(obj.privateNote, 5000, 'Organizatöre özel not', false);
  const rawScores = parseObject(obj.scores ?? {}, 'Puanlar');

  if (obj.expectedRevision === undefined || typeof obj.expectedRevision !== 'number' || !Number.isInteger(obj.expectedRevision) || obj.expectedRevision < 0) {
    throw new AppError('VALIDATION_ERROR', 'Değerlendirme sürüm numarası geçersiz.');
  }
  const expectedRevision = obj.expectedRevision;

  return withEventTx(event.id, async (client) => {
    const rubric = await getRubric(client, event.id);
    if (!rubric || rubric.criteria.length === 0) {
      throw new AppError('CONFLICT', 'Değerlendirme ölçütleri henüz tanımlanmadı.');
    }

    const gameRes = await client.query<{
      id: string;
      teamId: string | null;
      pinnedVersionId: string | null;
      isDemo: boolean;
    }>(
      'SELECT id::text AS id, team_id::text AS "teamId", pinned_version_id::text AS "pinnedVersionId", is_demo AS "isDemo" FROM event_games WHERE event_id = $1::bigint AND id = $2::bigint',
      [event.id, gameId],
    );
    const game = gameRes.rows[0];
    if (!game || game.isDemo || !game.pinnedVersionId) {
      throw new AppError('NOT_FOUND', 'Değerlendirilebilir sabitlenmiş oyun bulunamadı.');
    }

    // If caller passes an evaluationId, verify it belongs to this jury + game + event
    if (obj.evaluationId !== undefined && obj.evaluationId !== null && obj.evaluationId !== '') {
      const evalId = parseId(obj.evaluationId, 'Değerlendirme kimliği');
      const ownerRes = await client.query<{ juryUserId: string; gameId: string }>(
        'SELECT jury_user_id AS "juryUserId", game_id::text AS "gameId" FROM event_jury_evaluations WHERE event_id = $1::bigint AND id = $2::bigint',
        [event.id, evalId],
      );
      if (!ownerRes.rows[0]) {
        throw new AppError('NOT_FOUND', 'Değerlendirme bulunamadı.');
      }
      if (ownerRes.rows[0].juryUserId !== principal.userId || ownerRes.rows[0].gameId !== gameId) {
        throw new AppError('FORBIDDEN', 'Başka bir jüri üyesinin değerlendirmesini değiştiremezsiniz.');
      }
    }

    const assigned = await isJuryAssignedToGame(client, event.id, principal.userId, gameId);
    if (!assigned) {
      throw new AppError('FORBIDDEN', 'Bu oyun size atanmamış.');
    }

    if (await isUserOnGameTeam(client, event.id, game.teamId, principal.userId)) {
      throw new AppError('FORBIDDEN', 'Kendi takımınızın oyununu puanlayamazsınız.');
    }

    const excludedRes = await client.query<{ excluded: boolean }>(
      'SELECT EXISTS(SELECT 1 FROM event_jury_exclusions WHERE event_id = $1::bigint AND game_id = $2::bigint AND jury_user_id = $3 AND active) AS excluded',
      [event.id, gameId, principal.userId],
    );
    if (excludedRes.rows[0]?.excluded) {
      throw new AppError('FORBIDDEN', 'Bu oyun değerlendirmesinden hariç tutuldunuz.');
    }

    // Validate scores against rubric criteria
    const criterionKeys = new Set(rubric.criteria.map((c) => c.key));
    for (const key of Object.keys(rawScores)) {
      if (!criterionKeys.has(key)) {
        throw new AppError('VALIDATION_ERROR', `Tanımsız ölçüt anahtarı: ${key}`);
      }
    }

    const validatedScores: Record<string, number> = {};
    for (const criterion of rubric.criteria) {
      const rawVal = rawScores[criterion.key];
      if (rawVal === undefined || rawVal === null || rawVal === '') {
        if (submit) {
          throw new AppError('VALIDATION_ERROR', `"${criterion.name}" ölçütü için puan girilmelidir.`);
        }
        continue;
      }
      const num = parseFiniteNumber(rawVal, criterion.name);
      if (scaleDecimalToHundredths(num) === null) {
        throw new AppError('VALIDATION_ERROR', `"${criterion.name}" puanı en fazla iki ondalık basamak içerebilir.`);
      }
      if (num < criterion.minScore || num > criterion.maxScore) {
        throw new AppError(
          'VALIDATION_ERROR',
          `"${criterion.name}" puanı ${criterion.minScore} ile ${criterion.maxScore} arasında olmalıdır.`,
        );
      }
      validatedScores[criterion.key] = num;
    }

    const existingRes = await client.query<{
      id: string;
      status: 'draft' | 'submitted';
      revision: number;
      scores: Record<string, number>;
      teamFeedback: string;
      privateNote: string;
      updatedAt: string;
    }>(
      `SELECT id::text AS id, status, revision, scores,
              team_feedback AS "teamFeedback", private_note AS "privateNote",
              updated_at::text AS "updatedAt"
       FROM event_jury_evaluations
       WHERE event_id = $1::bigint AND game_id = $2::bigint AND jury_user_id = $3
       FOR UPDATE`,
      [event.id, gameId, principal.userId],
    );

    const existing = existingRes.rows[0];
    if (!existing) {
      if (expectedRevision !== 0) {
        throw new EvaluationConflictError(
          'Değerlendirme kaydı başka bir oturumda değişti. Lütfen güncel durumu kontrol edip yeniden kaydedin.',
          0,
          'draft',
          new Date().toISOString(),
        );
      }
      const inserted = await client.query<{ id: string; revision: number; updatedAt: string; submittedAt: string | null }>(
        `INSERT INTO event_jury_evaluations(
           event_id, game_id, pinned_version_id, jury_user_id,
           scores, team_feedback, private_note, status, revision, submitted_at
         )
         VALUES ($1::bigint, $2::bigint, $3::bigint, $4, $5::jsonb, $6, $7, $8, 1,
                 CASE WHEN $8 = 'submitted' THEN clock_timestamp() ELSE NULL END)
         RETURNING id::text AS id, revision, updated_at::text AS "updatedAt", submitted_at::text AS "submittedAt"`,
        [
          event.id,
          gameId,
          game.pinnedVersionId,
          principal.userId,
          JSON.stringify(validatedScores),
          teamFeedback,
          privateNote,
          submit ? 'submitted' : 'draft',
        ],
      );
      const row = inserted.rows[0];
      await client.query(
        `INSERT INTO event_jury_evaluation_history(
           event_id, evaluation_id, action,
           before_status, after_status,
           before_scores, after_scores,
           before_team_feedback, after_team_feedback,
           before_private_note, after_private_note,
           actor_user_id
         )
         VALUES ($1::bigint, $2::bigint, $3, NULL, $4, NULL, $5::jsonb, NULL, $6, NULL, $7, $8)`,
        [
          event.id,
          row.id,
          submit ? 'submitted' : 'draft_saved',
          submit ? 'submitted' : 'draft',
          JSON.stringify(validatedScores),
          teamFeedback,
          privateNote,
          principal.userId,
        ],
      );
      return {
        id: row.id,
        status: submit ? 'submitted' : 'draft',
        revision: row.revision,
        scores: validatedScores,
        teamFeedback,
        privateNote,
        submittedAt: row.submittedAt,
        updatedAt: row.updatedAt,
      };
    }

    if (existing.status === 'submitted') {
      throw new AppError('CONFLICT', 'Onaylanmış değerlendirme değiştirilemez. Değişiklik için organizatörden yeniden açmasını isteyin.');
    }

    if (existing.revision !== expectedRevision) {
      throw new EvaluationConflictError(
        'Bu değerlendirme başka bir sekmede güncellenmiş. Yazdığınız metin korundu; güncel kaydın üstüne yeniden kaydedebilirsiniz.',
        existing.revision,
        existing.status,
        existing.updatedAt,
      );
    }

    const updated = await client.query<{ revision: number; updatedAt: string; submittedAt: string | null }>(
      `UPDATE event_jury_evaluations
       SET scores = $4::jsonb,
           team_feedback = $5,
           private_note = $6,
           status = $7,
           revision = revision + 1,
           submitted_at = CASE WHEN $7 = 'submitted' THEN clock_timestamp() ELSE NULL END,
           updated_at = clock_timestamp()
       WHERE event_id = $1::bigint AND id = $2::bigint AND jury_user_id = $3
       RETURNING revision, updated_at::text AS "updatedAt", submitted_at::text AS "submittedAt"`,
      [
        event.id,
        existing.id,
        principal.userId,
        JSON.stringify(validatedScores),
        teamFeedback,
        privateNote,
        submit ? 'submitted' : 'draft',
      ],
    );
    const row = updated.rows[0];
    await client.query(
      `INSERT INTO event_jury_evaluation_history(
         event_id, evaluation_id, action,
         before_status, after_status,
         before_scores, after_scores,
         before_team_feedback, after_team_feedback,
         before_private_note, after_private_note,
         actor_user_id
       )
       VALUES ($1::bigint, $2::bigint, $3, $4, $5, $6::jsonb, $7::jsonb, $8, $9, $10, $11, $12)`,
      [
        event.id,
        existing.id,
        submit ? 'submitted' : 'draft_saved',
        existing.status,
        submit ? 'submitted' : 'draft',
        JSON.stringify(existing.scores),
        JSON.stringify(validatedScores),
        existing.teamFeedback,
        teamFeedback,
        existing.privateNote,
        privateNote,
        principal.userId,
      ],
    );
    return {
      id: existing.id,
      status: submit ? 'submitted' : 'draft',
      revision: row.revision,
      scores: validatedScores,
      teamFeedback,
      privateNote,
      submittedAt: row.submittedAt,
      updatedAt: row.updatedAt,
    };
  });
}

// ---------------------------------------------------------------------------
// Results & Awards
// ---------------------------------------------------------------------------

async function buildComputedResultsPayload(client: PoolClient, eventId: string) {
  const rubric = await getRubric(client, eventId);
  if (!rubric || rubric.criteria.length === 0) {
    throw new AppError('CONFLICT', 'Sonuçları kesinleştirmek için önce değerlendirme ölçütleri tanımlanmalıdır.');
  }

  const matrix = await computeMissingMatrix(client, eventId);
  if (matrix.missing.length > 0) {
    throw new AppError(
      'CONFLICT',
      `Sonuçlar kesinleştirilemez: ${matrix.missing.length} atanmış değerlendirme eksik veya taslak durumunda.`,
    );
  }

  const excludedSet = new Set(
    matrix.exclusions.filter((x) => x.active).map((x) => `${x.gameId}:${x.juryUserId}`),
  );

  const submittedByGame = new Map<string, Array<{ juryUserId: string; scores: Record<string, number> }>>();
  for (const evaluation of matrix.evaluations) {
    if (evaluation.status !== 'submitted') continue;
    if (excludedSet.has(`${evaluation.gameId}:${evaluation.juryUserId}`)) continue;
    const list = submittedByGame.get(evaluation.gameId) ?? [];
    list.push({ juryUserId: evaluation.juryUserId, scores: evaluation.scores });
    submittedByGame.set(evaluation.gameId, list);
  }

  const { ranked } = computeRankedScores(
    rubric.criteria,
    matrix.pinnedGames.map((g) => ({
      gameId: g.gameId,
      slug: g.slug,
      evaluations: submittedByGame.get(g.gameId) ?? [],
    })),
  );

  if (ranked.length === 0) {
    throw new AppError('CONFLICT', 'En az bir onaylı değerlendirmesi olan oyun olmadan sonuç kesinleştirilemez.');
  }

  const gameById = new Map(matrix.pinnedGames.map((g) => [g.gameId, g]));
  const membersByTeam = await getActiveTeamMembersMap(client, eventId);

  const results: SnapshotGameResult[] = ranked.map((r) => {
    const game = gameById.get(r.gameId)!;
    const members = game.teamId ? (membersByTeam.get(game.teamId) ?? []) : [];
    return {
      gameId: game.gameId,
      slug: game.slug,
      title: game.title,
      versionId: game.pinnedVersionId,
      versionNumber: game.versionNumber,
      teamId: game.teamId,
      teamName: game.teamName,
      members: members.map((m) => ({ name: m.name, roleType: m.roleType })),
      score: r.finalScoreFixed,
      criterionAverages: r.criterionAveragesFixed,
      rank: r.rank,
      tied: r.tied,
      evaluationCount: r.evaluationCount,
    };
  });

  const voteSummary: SnapshotVoteSummary[] = await getPublishedVoteCounts(client, eventId);
  const awardDefs = await listAwardDefinitions(client, eventId);
  const awards: SnapshotAward[] = [];

  const rankDefs = awardDefs.filter((d) => d.kind === 'rank' && d.rankPosition !== null);
  const effectiveRankDefs = rankDefs.length > 0
    ? rankDefs.map((d) => ({ rankPosition: d.rankPosition!, label: d.label }))
    : [
        { rankPosition: 1, label: 'Birincilik Ödülü' },
        { rankPosition: 2, label: 'İkincilik Ödülü' },
        { rankPosition: 3, label: 'Üçüncülük Ödülü' },
      ];

  for (const rankDef of effectiveRankDefs) {
    for (const game of results) {
      if (game.rank === rankDef.rankPosition) {
        awards.push({
          categoryKey: `rank:${rankDef.rankPosition}`,
          categoryLabel: rankDef.label,
          kind: 'rank',
          gameId: game.gameId,
          gameSlug: game.slug,
          gameTitle: game.title,
          teamName: game.teamName,
          reason: `${rankDef.rankPosition}. sıra`,
          rank: rankDef.rankPosition,
        });
      }
    }
  }

  const peoplesChoiceDef = awardDefs.find((d) => d.kind === 'peoples_choice');
  const maxVotes = voteSummary.reduce((max, row) => Math.max(max, row.voteCount), 0);
  if (maxVotes > 0) {
    const label = peoplesChoiceDef?.label ?? 'Halkın Favorisi';
    for (const row of voteSummary) {
      if (row.voteCount === maxVotes) {
        const resultGame = results.find((r) => r.gameId === row.gameId);
        const gameInfo = gameById.get(row.gameId);
        awards.push({
          categoryKey: 'peoples_choice',
          categoryLabel: label,
          kind: 'peoples_choice',
          gameId: row.gameId,
          gameSlug: row.gameSlug,
          gameTitle: row.gameTitle,
          teamName: resultGame?.teamName ?? gameInfo?.teamName ?? 'Takım',
          reason: `${row.voteCount} geçerli oy`,
          rank: null,
        });
      }
    }
  }

  for (const special of awardDefs.filter((d) => d.kind === 'special' && d.gameId)) {
    const g = gameById.get(special.gameId!);
    if (!g) continue;
    awards.push({
      categoryKey: `special:${special.id}`,
      categoryLabel: special.label,
      kind: 'special',
      gameId: g.gameId,
      gameSlug: g.slug,
      gameTitle: g.title,
      teamName: g.teamName,
      reason: special.reason,
      rank: null,
    });
  }

  return {
    results,
    awards,
    voteSummary,
    rubricSnapshot: rubric.criteria,
  };
}

export async function getOrganizerResultsOverview(principal: AuthenticatedPrincipal, slug: string) {
  const event = await requireOrganizerForEvent(principal, slug);
  const client = await getDatabasePool().connect();
  try {
    const rubric = await getRubric(client, event.id);
    const matrix = await computeMissingMatrix(client, event.id);
    const awardDefinitions = await listAwardDefinitions(client, event.id);
    const snapshots = await listResultSnapshots(client, event.id);
    const voteCounts = await getPublishedVoteCounts(client, event.id);

    let previewRanked: SnapshotGameResult[] = [];
    if (rubric && rubric.criteria.length > 0) {
      const excludedSet = new Set(matrix.exclusions.filter((x) => x.active).map((x) => `${x.gameId}:${x.juryUserId}`));
      const submittedByGame = new Map<string, Array<{ juryUserId: string; scores: Record<string, number> }>>();
      for (const evaluation of matrix.evaluations) {
        if (evaluation.status !== 'submitted') continue;
        if (excludedSet.has(`${evaluation.gameId}:${evaluation.juryUserId}`)) continue;
        const list = submittedByGame.get(evaluation.gameId) ?? [];
        list.push({ juryUserId: evaluation.juryUserId, scores: evaluation.scores });
        submittedByGame.set(evaluation.gameId, list);
      }
      const { ranked } = computeRankedScores(
        rubric.criteria,
        matrix.pinnedGames.map((g) => ({
          gameId: g.gameId,
          slug: g.slug,
          evaluations: submittedByGame.get(g.gameId) ?? [],
        })),
      );
      const gameById = new Map(matrix.pinnedGames.map((g) => [g.gameId, g]));
      previewRanked = ranked.map((r) => {
        const g = gameById.get(r.gameId)!;
        return {
          gameId: g.gameId,
          slug: g.slug,
          title: g.title,
          versionId: g.pinnedVersionId,
          versionNumber: g.versionNumber,
          teamId: g.teamId,
          teamName: g.teamName,
          members: [],
          score: r.finalScoreFixed,
          criterionAverages: r.criterionAveragesFixed,
          rank: r.rank,
          tied: r.tied,
          evaluationCount: r.evaluationCount,
        };
      });
    }

    return {
      event,
      rubric,
      missingCount: matrix.missing.length,
      missing: matrix.missing,
      pinnedGames: matrix.pinnedGames.map(({ snapshot: _s, ...g }) => g),
      awardDefinitions,
      previewRanked,
      voteCounts,
      snapshots,
      serverNow: (await client.query<{ now: string }>('SELECT clock_timestamp()::text AS now')).rows[0].now,
    };
  } finally {
    client.release();
  }
}

export async function saveAwardDefinition(
  principal: AuthenticatedPrincipal,
  slug: string,
  body: unknown,
) {
  const event = await requireOrganizerForEvent(principal, slug);
  const obj = parseObject(body);
  const kind = obj.kind === 'rank' || obj.kind === 'peoples_choice' || obj.kind === 'special'
    ? (obj.kind as AwardKind)
    : null;
  if (!kind) throw new AppError('VALIDATION_ERROR', 'Ödül türü geçersiz.');
  const label = parseText(obj.label, 160, 'Ödül adı', true);
  let rankPosition: number | null = null;
  let gameId: string | null = null;
  let reason = '';

  if (kind === 'rank') {
    const pos = Number(obj.rankPosition);
    if (!Number.isInteger(pos) || pos < 1 || pos > 10) {
      throw new AppError('VALIDATION_ERROR', 'Derece sırası 1 ile 10 arasında tam sayı olmalıdır.');
    }
    rankPosition = pos;
  } else if (kind === 'special') {
    gameId = parseId(obj.gameId, 'Oyun kimliği');
    reason = parseText(obj.reason, 1000, 'Özel ödül gerekçesi', true);
  }

  return withEventTx(event.id, async (client) => {
    if (gameId) {
      const gameRes = await client.query('SELECT 1 FROM event_games WHERE event_id = $1::bigint AND id = $2::bigint AND NOT is_demo', [event.id, gameId]);
      if (!gameRes.rowCount) throw new AppError('NOT_FOUND', 'Oyun bulunamadı.');
    }
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO event_award_definitions(event_id, kind, label, rank_position, game_id, reason, created_by)
       VALUES ($1::bigint, $2, $3, $4, $5::bigint, $6, $7)
       RETURNING id::text AS id`,
      [event.id, kind, label, rankPosition, gameId, reason, principal.userId],
    );
    return { id: inserted.rows[0].id };
  });
}

export async function deleteAwardDefinition(
  principal: AuthenticatedPrincipal,
  slug: string,
  awardId: string,
) {
  const event = await requireOrganizerForEvent(principal, slug);
  const id = parseId(awardId, 'Ödül kimliği');
  return withEventTx(event.id, async (client) => {
    const res = await client.query('DELETE FROM event_award_definitions WHERE event_id = $1::bigint AND id = $2::bigint', [event.id, id]);
    if (!res.rowCount) throw new AppError('NOT_FOUND', 'Ödül tanımı bulunamadı.');
    return { deleted: true };
  });
}

export async function finalizeEventResults(principal: AuthenticatedPrincipal, slug: string) {
  const event = await requireOrganizerForEvent(principal, slug);
  return withEventTx(event.id, async (client) => {
    const voting = await client.query<{ active: boolean }>(
      `SELECT (ends_at IS NOT NULL AND ends_at > clock_timestamp()) AS active
       FROM event_voting_settings WHERE event_id = $1::bigint`, [event.id]);
    if (voting.rows[0]?.active) {
      throw new AppError('CONFLICT', 'Halk oylaması bitmeden sonuçlar kesinleştirilemez.');
    }
    const active = await client.query<{ id: string }>(
      `SELECT id::text AS id FROM event_result_snapshots
       WHERE event_id = $1::bigint AND status IN ('finalized', 'published')`,
      [event.id],
    );
    if (active.rows[0]) {
      throw new AppError('CONFLICT', 'Etkinliğin zaten etkin bir kesinleşmiş sonuç kaydı var.');
    }
    const payload = await buildComputedResultsPayload(client, event.id);
    const nextNumRes = await client.query<{ nextNum: number }>(
      'SELECT COALESCE(MAX(snapshot_number), 0)::int + 1 AS "nextNum" FROM event_result_snapshots WHERE event_id = $1::bigint',
      [event.id],
    );
    const inserted = await client.query<{ id: string; snapshotNumber: number }>(
      `INSERT INTO event_result_snapshots(
         event_id, snapshot_number, status, results, awards,
         peoples_choice_summary, rubric_snapshot, finalized_by
       )
       VALUES ($1::bigint, $2, 'finalized', $3::jsonb, $4::jsonb, $5::jsonb, $6::jsonb, $7)
       RETURNING id::text AS id, snapshot_number AS "snapshotNumber"`,
      [
        event.id,
        nextNumRes.rows[0].nextNum,
        JSON.stringify(payload.results),
        JSON.stringify(payload.awards),
        JSON.stringify(payload.voteSummary),
        JSON.stringify(payload.rubricSnapshot),
        principal.userId,
      ],
    );
    return { id: inserted.rows[0].id, snapshotNumber: inserted.rows[0].snapshotNumber };
  });
}

export async function revokeEventResults(
  principal: AuthenticatedPrincipal,
  slug: string,
  snapshotIdParam: string,
  body: unknown,
) {
  const event = await requireOrganizerForEvent(principal, slug);
  const snapshotId = parseId(snapshotIdParam, 'Sonuç kaydı kimliği');
  const obj = parseObject(body);
  const reason = parseText(obj.reason, 1000, 'Geri alma gerekçesi', true);

  return withEventTx(event.id, async (client) => {
    await reconcileElapsedPublishedSnapshots(client, event.id);
    const snapRes = await client.query<{
      status: string;
      visible: boolean;
    }>(
      `SELECT status,
              (status = 'published' AND publish_at IS NOT NULL AND publish_at <= clock_timestamp()) AS visible
       FROM event_result_snapshots
       WHERE event_id = $1::bigint AND id = $2::bigint
       FOR UPDATE`,
      [event.id, snapshotId],
    );
    const snap = snapRes.rows[0];
    if (!snap) throw new AppError('NOT_FOUND', 'Sonuç kaydı bulunamadı.');
    if (snap.visible) {
      throw new AppError('CONFLICT', 'Yayımlanmış sonuç geri alınamaz; gerekçeli düzeltme oluşturun.');
    }
    if (snap.status !== 'finalized' && snap.status !== 'published') {
      throw new AppError('CONFLICT', 'Bu sonuç kaydı geri alınamaz.');
    }
    await client.query(
      `UPDATE event_result_snapshots
       SET status = 'revoked', revoked_by = $3, revoked_at = clock_timestamp(), revoke_reason = $4
       WHERE event_id = $1::bigint AND id = $2::bigint`,
      [event.id, snapshotId, principal.userId, reason],
    );
    return { revoked: true };
  });
}

export async function publishEventResults(
  principal: AuthenticatedPrincipal,
  slug: string,
  snapshotIdParam: string,
  body: unknown,
) {
  const event = await requireOrganizerForEvent(principal, slug);
  const snapshotId = parseId(snapshotIdParam, 'Sonuç kaydı kimliği');
  const obj = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  const publishAtIso = parseIstanbulTimestampInput(obj.publishAt, 'Yayın zamanı');

  return withEventTx(event.id, async (client) => {
    await reconcileElapsedPublishedSnapshots(client, event.id);
    const snapRes = await client.query<{
      id: string;
      status: string;
      results: SnapshotGameResult[];
      awards: SnapshotAward[];
    }>(
      `SELECT id::text AS id, status, results, awards
       FROM event_result_snapshots
       WHERE event_id = $1::bigint AND id = $2::bigint
       FOR UPDATE`,
      [event.id, snapshotId],
    );
    const snap = snapRes.rows[0];
    if (!snap) throw new AppError('NOT_FOUND', 'Sonuç kaydı bulunamadı.');
    if (snap.status !== 'finalized') {
      throw new AppError('CONFLICT', 'Yalnız yayımlanmamış kesinleşmiş sonuç kaydı yayımlanabilir.');
    }

    const timeCheck = await client.query<{ isImmediate: boolean; effectivePublishAt: string }>(
      `SELECT (COALESCE($1::timestamptz, clock_timestamp()) <= clock_timestamp()) AS "isImmediate",
              COALESCE($1::timestamptz, clock_timestamp())::text AS "effectivePublishAt"`,
      [publishAtIso],
    );
    const isImmediate = timeCheck.rows[0].isImmediate;

    if (isImmediate) {
      // Atomically supersede any currently visible published snapshot in the same transaction
      await client.query(
        `UPDATE event_result_snapshots
         SET status = 'superseded'
         WHERE event_id = $1::bigint
           AND status = 'published'
           AND id <> $2::bigint`,
        [event.id, snapshotId],
      );
    }

    const updated = await client.query<{ publishAt: string; isNowVisible: boolean }>(
      `UPDATE event_result_snapshots
       SET status = 'published',
           publish_at = COALESCE($3::timestamptz, clock_timestamp()),
           published_by = $4,
           published_at = clock_timestamp()
       WHERE event_id = $1::bigint AND id = $2::bigint
       RETURNING publish_at::text AS "publishAt", (publish_at <= clock_timestamp()) AS "isNowVisible"`,
      [event.id, snapshotId, publishAtIso, principal.userId],
    );
    let queuedEmails = 0;
    if (updated.rows[0].isNowVisible) {
      queuedEmails = await enqueueResultsPublishedEmails(
        client,
        event.id,
        event.slug,
        event.name,
        snapshotId,
        snap.results,
        snap.awards,
      );
    }
    return {
      published: true,
      publishAt: updated.rows[0].publishAt,
      visibleNow: updated.rows[0].isNowVisible,
      queuedEmails,
    };
  });
}

export async function correctEventResults(
  principal: AuthenticatedPrincipal,
  slug: string,
  snapshotIdParam: string,
  body: unknown,
) {
  const event = await requireOrganizerForEvent(principal, slug);
  const snapshotId = parseId(snapshotIdParam, 'Sonuç kaydı kimliği');
  const obj = parseObject(body);
  const reason = parseText(obj.reason, 1000, 'Düzeltme gerekçesi', true);
  const publishImmediately = obj.publishImmediately !== false;
  const publishAtIso = publishImmediately ? parseIstanbulTimestampInput(obj.publishAt, 'Yayın zamanı') : null;

  return withEventTx(event.id, async (client) => {
    await reconcileElapsedPublishedSnapshots(client, event.id);
    const oldRes = await client.query<{ status: string; isVisible: boolean }>(
      `SELECT status,
              (status = 'published' AND publish_at IS NOT NULL AND publish_at <= clock_timestamp()) AS "isVisible"
       FROM event_result_snapshots
       WHERE event_id = $1::bigint AND id = $2::bigint
       FOR UPDATE`,
      [event.id, snapshotId],
    );
    const old = oldRes.rows[0];
    if (!old) throw new AppError('NOT_FOUND', 'Eski sonuç kaydı bulunamadı.');
    if (old.status !== 'published' || !old.isVisible) {
      throw new AppError('CONFLICT', 'Yalnız yayımlanmış görünür sonuç kaydı düzeltilebilir.');
    }

    const pendingRes = await client.query<{ exists: boolean }>(
      `SELECT EXISTS(
         SELECT 1 FROM event_result_snapshots
         WHERE event_id = $1::bigint
           AND id <> $2::bigint
           AND (status = 'finalized' OR (status = 'published' AND publish_at > clock_timestamp()))
       ) AS exists`,
      [event.id, snapshotId],
    );
    if (pendingRes.rows[0]?.exists) {
      throw new AppError('CONFLICT', 'Bu etkinlikte zaten bekleyen bir düzeltme kaydı bulunuyor.');
    }

    const payload = await buildComputedResultsPayload(client, event.id);
    const nextNumRes = await client.query<{ nextNum: number }>(
      'SELECT COALESCE(MAX(snapshot_number), 0)::int + 1 AS "nextNum" FROM event_result_snapshots WHERE event_id = $1::bigint',
      [event.id],
    );

    let effectiveIsImmediate = false;
    if (publishImmediately) {
      const timeCheck = await client.query<{ isImmediate: boolean }>(
        `SELECT (COALESCE($1::timestamptz, clock_timestamp()) <= clock_timestamp()) AS "isImmediate"`,
        [publishAtIso],
      );
      effectiveIsImmediate = timeCheck.rows[0].isImmediate;
      if (effectiveIsImmediate) {
        // Atomically supersede old published snapshot in the same transaction
        await client.query(
          `UPDATE event_result_snapshots SET status = 'superseded'
           WHERE event_id = $1::bigint AND status = 'published'`,
          [event.id],
        );
      }
    }

    const inserted = await client.query<{ id: string; snapshotNumber: number; isNowVisible: boolean }>(
      `INSERT INTO event_result_snapshots(
         event_id, snapshot_number, status, results, awards,
         peoples_choice_summary, rubric_snapshot, finalized_by,
         publish_at, published_by, published_at,
         supersedes_id, correction_reason
       )
       VALUES ($1::bigint, $2, $3, $4::jsonb, $5::jsonb, $6::jsonb, $7::jsonb, $8,
               CASE WHEN $3 = 'published' THEN COALESCE($11::timestamptz, clock_timestamp()) ELSE NULL END,
               CASE WHEN $3 = 'published' THEN $8 ELSE NULL END,
               CASE WHEN $3 = 'published' THEN clock_timestamp() ELSE NULL END,
               $9::bigint, $10)
       RETURNING id::text AS id, snapshot_number AS "snapshotNumber",
                 (status = 'published' AND publish_at <= clock_timestamp()) AS "isNowVisible"`,
      [
        event.id,
        nextNumRes.rows[0].nextNum,
        publishImmediately ? 'published' : 'finalized',
        JSON.stringify(payload.results),
        JSON.stringify(payload.awards),
        JSON.stringify(payload.voteSummary),
        JSON.stringify(payload.rubricSnapshot),
        principal.userId,
        snapshotId,
        reason,
        publishAtIso,
      ],
    );
    const newId = inserted.rows[0].id;
    let queuedEmails = 0;
    if (inserted.rows[0].isNowVisible) {
      queuedEmails = await enqueueResultsPublishedEmails(
        client,
        event.id,
        event.slug,
        event.name,
        newId,
        payload.results,
        payload.awards,
      );
    }
    return { id: newId, snapshotNumber: inserted.rows[0].snapshotNumber, queuedEmails };
  });
}

// ---------------------------------------------------------------------------
// Public Results & Winner Check (strictly gated by DB clock publish_at)
// ---------------------------------------------------------------------------

export async function getPublicResultsForEvent(slug: string, principal: AuthenticatedPrincipal | null = null) {
  const event = await findVisibleEventBySlugForPrincipal(slug.trim(), principal);
  if (!event) return null;

  const client = await getDatabasePool().connect();
  try {
    const snap = await getVisiblePublishedSnapshot(client, event.id);
    if (!snap) {
      // Strictly return NO scores, ranks, awards, or vote counts before publish_at!
      return {
        event: { slug: event.slug, name: event.name, status: event.status },
        published: false as const,
      };
    }

    let teamFeedback: Array<{ gameTitle: string; feedback: string }> = [];
    if (principal) {
      const team = await findActiveTeamForUser(client, event.id, principal.userId);
      if (team) {
        const fbRes = await client.query<{ gameTitle: string; feedback: string }>(
          `SELECT COALESCE(NULLIF(v.snapshot->>'title', ''), 'Oyun') AS "gameTitle",
                  e.team_feedback AS feedback
           FROM event_jury_evaluations e
           JOIN event_games g ON g.event_id = e.event_id AND g.id = e.game_id
           JOIN event_game_versions v ON v.id = e.pinned_version_id AND v.event_id = e.event_id
           LEFT JOIN event_jury_exclusions x
             ON x.event_id = e.event_id AND x.game_id = e.game_id
             AND x.jury_user_id = e.jury_user_id AND x.active
           WHERE e.event_id = $1::bigint
             AND g.team_id = $2::bigint
             AND e.status = 'submitted'
             AND x.id IS NULL
             AND btrim(e.team_feedback) <> ''
           ORDER BY e.id`,
          [event.id, team.teamId],
        );
        teamFeedback = fbRes.rows;
      }
    }

    const historyRes = await client.query<{
      snapshotNumber: number;
      correctionReason: string;
      publishedAt: string;
    }>(
      `SELECT snapshot_number AS "snapshotNumber",
              correction_reason AS "correctionReason",
              publish_at::text AS "publishedAt"
       FROM event_result_snapshots
       WHERE event_id = $1::bigint
         AND status IN ('published', 'superseded')
         AND publish_at IS NOT NULL
         AND publish_at <= clock_timestamp()
       ORDER BY snapshot_number DESC`,
      [event.id],
    );

    return {
      event: { slug: event.slug, name: event.name, status: event.status },
      published: true as const,
      snapshot: {
        snapshotNumber: snap.snapshotNumber,
        publishAt: snap.publishAt,
        correctionReason: snap.correctionReason,
        isCorrection: Boolean(snap.supersedesId),
        results: snap.results.map(({ gameId: _g, versionId: _v, teamId: _t, ...rest }) => rest),
        awards: snap.awards.map(({ gameId: _g, ...rest }) => rest),
        peoplesChoiceSummary: snap.peoplesChoiceSummary.map(({ gameId: _g, ...rest }) => rest),
        rubric: snap.rubricSnapshot.map((c) => ({
          key: c.key,
          name: c.name,
          weight: c.weight,
        })),
      },
      teamFeedback,
      history: historyRes.rows,
    };
  } finally {
    client.release();
  }
}

export type PublishedWinnerInfo = {
  eventName: string;
  eventSlug: string;
  teamName: string;
  rank: number;
  tied: boolean;
  score: string;
  awards: Array<{ categoryLabel: string; kind: AwardKind; reason: string }>;
  criterionAverages: Array<{ key: string; name: string; weight: number; average: string }>;
  publishAt: string;
};

export async function getLatestPublishedWinnerDestination(): Promise<string | null> {
  const result = await getDatabasePool().query<{
    eventId: string;
    eventSlug: string;
    results: SnapshotGameResult[];
  }>(
    `SELECT e.id::text AS "eventId", e.slug AS "eventSlug", s.results
     FROM event_result_snapshots s
     JOIN events e ON e.id = s.event_id
     WHERE e.status IN ('published', 'archived')
       AND COALESCE(e.settings #>> '{visibility,public}', 'false') = 'true'
       AND s.status = 'published'
       AND s.publish_at IS NOT NULL
       AND s.publish_at <= clock_timestamp()
     ORDER BY s.publish_at DESC, s.snapshot_number DESC, e.id DESC
     LIMIT 1`,
  );
  const row = result.rows[0];
  if (!row) return null;

  const firstPlace = row.results.filter((game) => game.rank === 1);
  if (firstPlace.length === 0) return null;
  if (firstPlace.length > 1 || firstPlace.some((game) => game.tied)) {
    return `/events/${encodeURIComponent(row.eventSlug)}/results`;
  }

  const game = firstPlace[0];
  const published = await getDatabasePool().query<{ visible: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM event_games
       WHERE event_id = $1::bigint AND slug = $2 AND published_version_id IS NOT NULL
     ) AS visible`,
    [row.eventId, game.slug],
  );
  return published.rows[0]?.visible
    ? `/games/${encodeURIComponent(game.slug)}`
    : `/events/${encodeURIComponent(row.eventSlug)}/results`;
}

/** Returns every rank-one game from the latest public result that is visible now. */
export async function getLatestPublishedWinnerGameSlugs(): Promise<string[]> {
  const result = await getDatabasePool().query<{ results: SnapshotGameResult[] }>(
    `SELECT s.results
     FROM event_result_snapshots s
     JOIN events e ON e.id = s.event_id
     WHERE e.status IN ('published', 'archived')
       AND COALESCE(e.settings #>> '{visibility,public}', 'false') = 'true'
       AND s.status = 'published'
       AND s.publish_at IS NOT NULL
       AND s.publish_at <= clock_timestamp()
     ORDER BY s.publish_at DESC, s.snapshot_number DESC, e.id DESC
     LIMIT 1`,
  );
  return [...new Set(
    (result.rows[0]?.results ?? [])
      .filter((game) => game.rank === 1 && typeof game.slug === 'string')
      .map((game) => game.slug),
  )];
}

/**
 * Returns winner showcase metadata ONLY when the event's visible published
 * snapshot places this game at rank 1. Before publish_at, always returns null
 * so zero winner information can leak via API, HTML, or RSC payloads.
 */
export async function getPublishedWinnerForGameSlug(gameSlug: string): Promise<PublishedWinnerInfo | null> {
  const result = await getDatabasePool().query<{
    eventName: string;
    eventSlug: string;
    results: SnapshotGameResult[];
    awards: SnapshotAward[];
    rubricSnapshot: RubricCriterion[];
    publishAt: string;
  }>(
    `SELECT e.name AS "eventName",
            e.slug AS "eventSlug",
            s.results,
            s.awards,
            s.rubric_snapshot AS "rubricSnapshot",
            s.publish_at::text AS "publishAt"
     FROM event_games g
     JOIN events e ON e.id = g.event_id
     JOIN event_result_snapshots s ON s.event_id = g.event_id
     WHERE g.slug = $1
       AND g.published_version_id IS NOT NULL
       AND s.status = 'published'
       AND s.publish_at IS NOT NULL
       AND s.publish_at <= clock_timestamp()
     ORDER BY s.publish_at DESC, s.snapshot_number DESC
     LIMIT 1`,
    [gameSlug],
  );
  const row = result.rows[0];
  if (!row) return null;

  const entry = row.results.find((r) => r.slug === gameSlug);
  if (!entry || entry.rank !== 1) return null;

  const gameAwards = row.awards
    .filter((a) => a.gameSlug === gameSlug)
    .map((a) => ({ categoryLabel: a.categoryLabel, kind: a.kind, reason: a.reason }));

  const criterionAverages = row.rubricSnapshot.map((c) => ({
    key: c.key,
    name: c.name,
    weight: c.weight,
    average: entry.criterionAverages[c.key] ?? '0.00',
  }));

  return {
    eventName: row.eventName,
    eventSlug: row.eventSlug,
    teamName: entry.teamName,
    rank: 1,
    tied: entry.tied,
    score: entry.score,
    awards: gameAwards,
    criterionAverages,
    publishAt: row.publishAt,
  };
}

export function formatNormalizedScore(value: string): string {
  return rationalToFixed(decimalToRational(value), 2);
}
