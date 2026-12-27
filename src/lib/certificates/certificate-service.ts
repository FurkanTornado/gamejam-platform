import { randomBytes } from 'node:crypto';
import type { PoolClient } from 'pg';
import { getDatabasePool } from '@/lib/db/pool';
import { AppError, toAppError } from '@/lib/errors/app-error';
import type { AuthenticatedPrincipal } from '@/lib/auth/roles';
import { findEventBySlugForAuth } from '@/lib/auth/auth-repository';
import { findVisibleEventBySlugForPrincipal } from '@/lib/events/event-repository';
import { hasActiveRole, lockEvent } from '@/lib/teams/team-repository';
import { enforceRateLimit, extractClientIpForHmac } from '@/lib/voting/rate-limit';
import {
  ALLOWED_TEMPLATE_PLACEHOLDERS,
  CERTIFICATE_NUMBER_RE,
  CERTIFICATE_TYPES,
  CERTIFICATE_TYPE_LABELS,
  DEFAULT_CERTIFICATE_TEMPLATE,
  type CertificateTemplate,
  type CertificateType,
} from './certificate-types';
import type { SnapshotAward, SnapshotGameResult } from '@/lib/jury/jury-types';

const CERT_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const POSITIVE_BIGINT_RE = /^[1-9]\d{0,17}$/;
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const INVALID_UNICODE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?:^|[^\uD800-\uDBFF])[\uDC00-\uDFFF]/;

function assertValidText(val: unknown, label: string, max: number, required = true): string {
  if (val === undefined || val === null) {
    if (required) throw new AppError('VALIDATION_ERROR', `${label} gereklidir.`);
    return '';
  }
  if (typeof val !== 'string' || val.includes('\0') || INVALID_UNICODE.test(val)) {
    throw new AppError('VALIDATION_ERROR', `${label} geçersiz.`);
  }
  const trimmed = val.trim();
  if (required && !trimmed) throw new AppError('VALIDATION_ERROR', `${label} gereklidir.`);
  if (trimmed.length > max) throw new AppError('VALIDATION_ERROR', `${label} en fazla ${max} karakter olabilir.`);
  return trimmed;
}

function generateCertificateNumber(): string {
  const bytes = randomBytes(16);
  const chars = Array.from(bytes, (b) => CERT_ALPHABET[b % CERT_ALPHABET.length]).join('');
  return `GJ-${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8, 12)}-${chars.slice(12, 16)}`;
}

function isBelowAttendanceThreshold(attended: number, denominator: number, threshold: number): boolean {
  if (denominator <= 0) return false;
  const text = String(threshold);
  if (/^\d+(?:\.\d{1,8})?$/.test(text)) {
    const dotIndex = text.indexOf('.');
    const decimals = dotIndex >= 0 ? text.length - dotIndex - 1 : 0;
    const scale = 10 ** decimals;
    const scaledThreshold = Number(dotIndex >= 0 ? `${text.slice(0, dotIndex)}${text.slice(dotIndex + 1)}` : text);
    return attended * 100 * scale < scaledThreshold * denominator;
  }
  return (attended / denominator) * 100 < threshold;
}

function parseTemplate(raw: unknown): CertificateTemplate {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new AppError('VALIDATION_ERROR', 'Belge şablonu geçersiz.');
  }
  const obj = raw as Record<string, unknown>;
  const title = assertValidText(obj.title, 'Belge başlığı', 160);
  const bodyTemplate = assertValidText(obj.bodyTemplate, 'Belge metni', 1500);
  const signerName = assertValidText(obj.signerName, 'İmza adı', 160);
  const signerTitle = assertValidText(obj.signerTitle, 'İmza unvanı', 160, false);
  const accentColor = assertValidText(obj.accentColor, 'Vurgu rengi', 7);

  if (!HEX_COLOR_RE.test(accentColor)) {
    throw new AppError('VALIDATION_ERROR', 'Vurgu rengi #rrggbb biçiminde olmalıdır.');
  }

  // Strictly validate placeholders in bodyTemplate
  const placeholderMatches = bodyTemplate.matchAll(/\{\{\s*([^}]*?)\s*\}\}/g);
  for (const match of placeholderMatches) {
    const key = match[1].trim();
    if (!ALLOWED_TEMPLATE_PLACEHOLDERS.has(key)) {
      throw new AppError(
        'VALIDATION_ERROR',
        `İzin verilmeyen şablon alanı: {{${key}}}. İzinli alanlar: {{ad}}, {{etkinlik}}, {{tur}}, {{yil}}, {{odul}}, {{oyun}}.`,
      );
    }
  }
  // Reject unbalanced braces
  const stripped = bodyTemplate.replace(/\{\{\s*[a-z]+\s*\}\}/g, '');
  if (stripped.includes('{{') || stripped.includes('}}')) {
    throw new AppError('VALIDATION_ERROR', 'Şablon metninde geçersiz süslü parantez kullanımı var.');
  }

  return { title, bodyTemplate, signerName, signerTitle, accentColor };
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
      throw new AppError(
        hasAny ? 'FORBIDDEN' : 'NOT_FOUND',
        hasAny ? 'Bu işlem için organizatör yetkisi gerekir.' : 'Etkinlik bulunamadı.',
      );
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
    throw toAppError(error, 'INTERNAL', 'Sertifika işlemi tamamlanamadı.');
  } finally {
    client.release();
  }
}

async function getTemplate(client: PoolClient, eventId: string): Promise<CertificateTemplate> {
  const res = await client.query<CertificateTemplate>(
    `SELECT title,
            body_template AS "bodyTemplate",
            signer_name AS "signerName",
            signer_title AS "signerTitle",
            accent_color AS "accentColor"
     FROM event_certificate_templates
     WHERE event_id = $1::bigint`,
    [eventId],
  );
  return res.rows[0] ?? { ...DEFAULT_CERTIFICATE_TEMPLATE };
}

export type EligibilityCandidate = {
  userId: string;
  recipientName: string;
  certificateType: CertificateType;
  awardKey: string;
  awardLabel: string;
  gameTitle: string;
  resultSnapshotId: string | null;
  eligible: boolean;
  eligibilityStatus: 'eligible' | 'no_attendance' | 'ineligible';
  requiresIndividualApproval: boolean;
  reason: string;
  alreadyIssuedNumber: string | null;
};

export type MismatchedAwardCertificate = {
  id: string;
  certificateNumber: string;
  userId: string;
  recipientName: string;
  awardKey: string;
  awardLabel: string;
  gameTitle: string;
  issuedSnapshotNumber: number | null;
  currentSnapshotNumber: number | null;
  reason: string;
};

async function computeEligibility(client: PoolClient, eventId: string): Promise<{
  threshold: number;
  realizedTrainingsCount: number;
  candidates: EligibilityCandidate[];
}> {
  const thresholdRes = await client.query<{ threshold: number }>(
    'SELECT attendance_threshold::float AS threshold FROM event_training_settings WHERE event_id = $1::bigint',
    [eventId],
  );
  const realizedCountRes = await client.query<{ cnt: number }>(
    `SELECT count(*)::int AS cnt
     FROM training_sessions
     WHERE event_id = $1::bigint
       AND status <> 'cancelled'
       AND starts_at <= clock_timestamp()`,
    [eventId],
  );
  const existingValidRes = await client.query<{
    userId: string;
    certificateType: CertificateType;
    awardKey: string;
    certificateNumber: string;
  }>(
    `SELECT user_id AS "userId",
            certificate_type AS "certificateType",
            award_key AS "awardKey",
            certificate_number AS "certificateNumber"
     FROM event_certificates
     WHERE event_id = $1::bigint AND status = 'valid'`,
    [eventId],
  );
  const participantRes = await client.query<{ userId: string; name: string }>(
    `SELECT em.user_id AS "userId",
            COALESCE(NULLIF(up.display_name, ''), u.name) AS name
     FROM event_memberships em
     JOIN "user" u ON u.id = em.user_id
     LEFT JOIN user_profiles up ON up.user_id = u.id
     WHERE em.event_id = $1::bigint AND em.role_code = 'participant' AND em.status = 'active'
     ORDER BY name, em.user_id`,
    [eventId],
  );
  const attendanceRes = await client.query<{ userId: string; trainingStatus: string; status: string }>(
    `SELECT ta.user_id AS "userId",
            ts.status AS "trainingStatus",
            ta.status AS status
     FROM training_attendance ta
     JOIN training_sessions ts ON ts.event_id = ta.event_id AND ts.id = ta.training_id
     WHERE ta.event_id = $1::bigint`,
    [eventId],
  );
  const staffRes = await client.query<{ userId: string; name: string; roleCode: 'instructor' | 'assistant'; realizedCount: number }>(
    `SELECT em.user_id AS "userId",
            COALESCE(NULLIF(up.display_name, ''), u.name) AS name,
            em.role_code AS "roleCode",
            count(ts.id) FILTER (WHERE ts.status <> 'cancelled' AND ts.starts_at <= clock_timestamp())::int AS "realizedCount"
     FROM event_memberships em
     JOIN "user" u ON u.id = em.user_id
     LEFT JOIN user_profiles up ON up.user_id = u.id
     LEFT JOIN training_staff st
       ON st.event_id = em.event_id AND st.user_id = em.user_id AND st.role_code = em.role_code
     LEFT JOIN training_sessions ts ON ts.event_id = st.event_id AND ts.id = st.training_id
     WHERE em.event_id = $1::bigint
       AND em.role_code IN ('instructor', 'assistant')
       AND em.status = 'active'
     GROUP BY em.user_id, up.display_name, u.name, em.role_code
     ORDER BY em.role_code, name`,
    [eventId],
  );
  const juryRes = await client.query<{ userId: string; name: string; submittedCount: number }>(
    `SELECT em.user_id AS "userId",
            COALESCE(NULLIF(up.display_name, ''), u.name) AS name,
            count(ev.id) FILTER (WHERE ev.status = 'submitted')::int AS "submittedCount"
     FROM event_memberships em
     JOIN "user" u ON u.id = em.user_id
     LEFT JOIN user_profiles up ON up.user_id = u.id
     LEFT JOIN event_jury_evaluations ev
       ON ev.event_id = em.event_id AND ev.jury_user_id = em.user_id
     WHERE em.event_id = $1::bigint AND em.role_code = 'jury' AND em.status = 'active'
     GROUP BY em.user_id, up.display_name, u.name
     ORDER BY name`,
    [eventId],
  );
  const snapshotRes = await client.query<{
    id: string;
    results: SnapshotGameResult[];
    awards: SnapshotAward[];
  }>(
    `SELECT id::text AS id, results, awards
     FROM event_result_snapshots
     WHERE event_id = $1::bigint
       AND status = 'published'
       AND publish_at IS NOT NULL
       AND publish_at <= clock_timestamp()
     ORDER BY publish_at DESC, snapshot_number DESC
     LIMIT 1`,
    [eventId],
  );

  const threshold = Number(thresholdRes.rows[0]?.threshold ?? 75);
  const realizedTrainingsCount = realizedCountRes.rows[0]?.cnt ?? 0;
  const existingMap = new Map<string, string>();
  for (const row of existingValidRes.rows) {
    existingMap.set(`${row.userId}:${row.certificateType}:${row.awardKey}`, row.certificateNumber);
  }

  const attendanceByUser = new Map<string, Array<{ trainingStatus: string; status: string }>>();
  for (const row of attendanceRes.rows) {
    const list = attendanceByUser.get(row.userId) ?? [];
    list.push({ trainingStatus: row.trainingStatus, status: row.status });
    attendanceByUser.set(row.userId, list);
  }

  const candidates: EligibilityCandidate[] = [];

  // 1. Participants
  for (const participant of participantRes.rows) {
    const rows = (attendanceByUser.get(participant.userId) ?? []).filter(
      (r) => r.trainingStatus !== 'cancelled',
    );
    const excusedRows = rows.filter((r) => r.status === 'excused');
    const eligibleRows = rows.filter((r) => r.status !== 'excused');

    let eligible = false;
    let eligibilityStatus: 'eligible' | 'no_attendance' | 'ineligible' = 'ineligible';
    let requiresIndividualApproval = false;
    let reason = '';

    if (realizedTrainingsCount === 0) {
      eligible = true;
      eligibilityStatus = 'eligible';
      reason = 'Gerçekleşmiş eğitim bulunmadığından eşik sağlandı';
    } else if (eligibleRows.length === 0 && excusedRows.length === 0) {
      eligible = false;
      eligibilityStatus = 'no_attendance';
      requiresIndividualApproval = true;
      reason = 'Yoklama kaydı yok (toplu üretime girmez; organizatör tek tek onaylayarak verebilir)';
    } else if (eligibleRows.length === 0 && excusedRows.length > 0) {
      eligible = true;
      eligibilityStatus = 'eligible';
      reason = 'Mazeretli kayıt nedeniyle devam koşulu sağlandı';
    } else {
      const denominator = eligibleRows.length;
      const attended = eligibleRows.filter((r) => r.status === 'present' || r.status === 'late').length;
      const below = isBelowAttendanceThreshold(attended, denominator, threshold);
      const rate = Math.round((attended / denominator) * 10000) / 100;
      eligible = !below;
      eligibilityStatus = below ? 'ineligible' : 'eligible';
      reason = below
        ? `Devam oranı yetersiz (%${rate} < %${threshold})`
        : `Devam koşulu sağlandı (${attended}/${denominator}, %${rate})`;
    }

    candidates.push({
      userId: participant.userId,
      recipientName: participant.name,
      certificateType: 'participant',
      awardKey: '',
      awardLabel: '',
      gameTitle: '',
      resultSnapshotId: null,
      eligible,
      eligibilityStatus,
      requiresIndividualApproval,
      reason,
      alreadyIssuedNumber: existingMap.get(`${participant.userId}:participant:`) ?? null,
    });
  }

  // 2. Instructors & Assistants
  for (const staff of staffRes.rows) {
    const eligible = staff.realizedCount > 0;
    candidates.push({
      userId: staff.userId,
      recipientName: staff.name,
      certificateType: staff.roleCode,
      awardKey: '',
      awardLabel: '',
      gameTitle: '',
      resultSnapshotId: null,
      eligible,
      eligibilityStatus: eligible ? 'eligible' : 'ineligible',
      requiresIndividualApproval: false,
      reason: eligible
        ? `${staff.realizedCount} gerçekleşmiş eğitimde görev aldı`
        : 'Gerçekleşmiş eğitim görevi bulunmuyor',
      alreadyIssuedNumber: existingMap.get(`${staff.userId}:${staff.roleCode}:`) ?? null,
    });
  }

  // 3. Jury
  for (const jury of juryRes.rows) {
    const eligible = jury.submittedCount > 0;
    candidates.push({
      userId: jury.userId,
      recipientName: jury.name,
      certificateType: 'jury',
      awardKey: '',
      awardLabel: '',
      gameTitle: '',
      resultSnapshotId: null,
      eligible,
      eligibilityStatus: eligible ? 'eligible' : 'ineligible',
      requiresIndividualApproval: false,
      reason: eligible
        ? `${jury.submittedCount} değerlendirme onayladı`
        : 'Onaylanmış değerlendirmesi bulunmuyor',
      alreadyIssuedNumber: existingMap.get(`${jury.userId}:jury:`) ?? null,
    });
  }

  // 4. Awards (only from visible published result snapshot!)
  const snapshot = snapshotRes.rows[0];
  if (snapshot && snapshot.awards.length > 0) {
    const teamIds = [...new Set(snapshot.results.map((r) => r.teamId).filter((id): id is string => Boolean(id)))];
    const teamMembersRes = teamIds.length > 0
      ? await client.query<{ teamId: string; userId: string; name: string }>(
          `SELECT tm.team_id::text AS "teamId",
                  tm.user_id AS "userId",
                  COALESCE(NULLIF(up.display_name, ''), u.name) AS name
           FROM event_team_memberships tm
           JOIN "user" u ON u.id = tm.user_id
           LEFT JOIN user_profiles up ON up.user_id = u.id
           WHERE tm.event_id = $1::bigint
             AND tm.team_id = ANY($2::bigint[])
             AND tm.active`,
          [eventId, teamIds],
        )
      : { rows: [] };

    const membersByTeam = new Map<string, Array<{ userId: string; name: string }>>();
    for (const m of teamMembersRes.rows) {
      const list = membersByTeam.get(m.teamId) ?? [];
      list.push({ userId: m.userId, name: m.name });
      membersByTeam.set(m.teamId, list);
    }

    for (const award of snapshot.awards) {
      const resultGame = snapshot.results.find((r) => r.gameId === award.gameId);
      if (!resultGame?.teamId) continue;
      const members = membersByTeam.get(resultGame.teamId) ?? [];
      for (const member of members) {
        candidates.push({
          userId: member.userId,
          recipientName: member.name,
          certificateType: 'award',
          awardKey: award.categoryKey,
          awardLabel: award.categoryLabel,
          gameTitle: award.gameTitle,
          resultSnapshotId: snapshot.id,
          eligible: true,
          eligibilityStatus: 'eligible',
          requiresIndividualApproval: false,
          reason: `Yayımlanmış sonuç ödülü: ${award.categoryLabel} (${award.gameTitle})`,
          alreadyIssuedNumber: existingMap.get(`${member.userId}:award:${award.categoryKey}`) ?? null,
        });
      }
    }
  }

  return { threshold, realizedTrainingsCount, candidates };
}

async function computeMismatchedAwardCertificates(
  client: PoolClient,
  eventId: string,
): Promise<MismatchedAwardCertificate[]> {
  const validAwardCertsRes = await client.query<{
    id: string;
    certificateNumber: string;
    userId: string;
    recipientName: string;
    awardKey: string;
    awardLabel: string;
    gameTitle: string;
    resultSnapshotId: string | null;
    issuedSnapshotNumber: number | null;
  }>(
    `SELECT c.id::text AS id,
            c.certificate_number AS "certificateNumber",
            c.user_id AS "userId",
            c.recipient_name AS "recipientName",
            c.award_key AS "awardKey",
            c.award_label AS "awardLabel",
            c.game_title AS "gameTitle",
            c.result_snapshot_id::text AS "resultSnapshotId",
            s.snapshot_number AS "issuedSnapshotNumber"
     FROM event_certificates c
     LEFT JOIN event_result_snapshots s
       ON s.event_id = c.event_id AND s.id = c.result_snapshot_id
     WHERE c.event_id = $1::bigint
       AND c.certificate_type = 'award'
       AND c.status = 'valid'
     ORDER BY c.id DESC`,
    [eventId],
  );
  if (validAwardCertsRes.rows.length === 0) return [];

  const currentSnapRes = await client.query<{
    id: string;
    snapshotNumber: number;
    results: SnapshotGameResult[];
    awards: SnapshotAward[];
  }>(
    `SELECT id::text AS id, snapshot_number AS "snapshotNumber", results, awards
     FROM event_result_snapshots
     WHERE event_id = $1::bigint
       AND status = 'published'
       AND publish_at IS NOT NULL
       AND publish_at <= clock_timestamp()
     ORDER BY publish_at DESC, snapshot_number DESC
     LIMIT 1`,
    [eventId],
  );
  const currentSnap = currentSnapRes.rows[0] ?? null;

  if (!currentSnap) {
    return validAwardCertsRes.rows.map((cert) => ({
      id: cert.id,
      certificateNumber: cert.certificateNumber,
      userId: cert.userId,
      recipientName: cert.recipientName,
      awardKey: cert.awardKey,
      awardLabel: cert.awardLabel,
      gameTitle: cert.gameTitle,
      issuedSnapshotNumber: cert.issuedSnapshotNumber,
      currentSnapshotNumber: null,
      reason: 'Güncel yayımlanmış sonuç kaydı bulunmuyor.',
    }));
  }

  const currentTeamIds = [
    ...new Set(currentSnap.results.map((r) => r.teamId).filter((id): id is string => Boolean(id))),
  ];
  const memberSetByTeam = new Map<string, Set<string>>();
  if (currentTeamIds.length > 0) {
    const membersRes = await client.query<{ teamId: string; userId: string }>(
      `SELECT team_id::text AS "teamId", user_id AS "userId"
       FROM event_team_memberships
       WHERE event_id = $1::bigint
         AND team_id = ANY($2::bigint[])
         AND active`,
      [eventId, currentTeamIds],
    );
    for (const row of membersRes.rows) {
      const set = memberSetByTeam.get(row.teamId) ?? new Set<string>();
      set.add(row.userId);
      memberSetByTeam.set(row.teamId, set);
    }
  }

  const mismatched: MismatchedAwardCertificate[] = [];
  for (const cert of validAwardCertsRes.rows) {
    if (cert.resultSnapshotId === currentSnap.id) continue;

    const matchingCurrentAward = currentSnap.awards.some((award) => {
      if (award.categoryKey !== cert.awardKey) return false;
      if (award.categoryLabel !== cert.awardLabel) return false;
      if (award.gameTitle !== cert.gameTitle) return false;
      const resultGame = currentSnap.results.find((r) => r.gameId === award.gameId);
      if (!resultGame?.teamId) return false;
      return memberSetByTeam.get(resultGame.teamId)?.has(cert.userId) ?? false;
    });

    if (!matchingCurrentAward) {
      mismatched.push({
        id: cert.id,
        certificateNumber: cert.certificateNumber,
        userId: cert.userId,
        recipientName: cert.recipientName,
        awardKey: cert.awardKey,
        awardLabel: cert.awardLabel,
        gameTitle: cert.gameTitle,
        issuedSnapshotNumber: cert.issuedSnapshotNumber,
        currentSnapshotNumber: currentSnap.snapshotNumber,
        reason: `Güncel sonuç (#${currentSnap.snapshotNumber}) ile uyuşmuyor (belge kayıt #${cert.issuedSnapshotNumber ?? '?'})`,
      });
    }
  }
  return mismatched;
}

export async function getOrganizerCertificatesOverview(principal: AuthenticatedPrincipal, slug: string) {
  const event = await requireOrganizerForEvent(principal, slug);
  const client = await getDatabasePool().connect();
  try {
    const template = await getTemplate(client, event.id);
    const eligibility = await computeEligibility(client, event.id);
    const mismatchedAwardCertificates = await computeMismatchedAwardCertificates(client, event.id);
    const issuedRes = await client.query<{
      id: string;
      certificateNumber: string;
      userId: string;
      recipientName: string;
      certificateType: CertificateType;
      awardKey: string;
      awardLabel: string;
      gameTitle: string;
      status: 'valid' | 'revoked';
      issuedAt: string;
      revokedAt: string | null;
      revokeReason: string;
    }>(
      `SELECT id::text AS id,
              certificate_number AS "certificateNumber",
              user_id AS "userId",
              recipient_name AS "recipientName",
              certificate_type AS "certificateType",
              award_key AS "awardKey",
              award_label AS "awardLabel",
              game_title AS "gameTitle",
              status,
              issued_at::text AS "issuedAt",
              revoked_at::text AS "revokedAt",
              revoke_reason AS "revokeReason"
       FROM event_certificates
       WHERE event_id = $1::bigint
       ORDER BY id DESC`,
      [event.id],
    );
    const historyRes = await client.query<{
      id: string;
      certificateId: string;
      certificateNumber: string;
      action: string;
      actorName: string;
      reason: string;
      createdAt: string;
    }>(
      `SELECT h.id::text AS id,
              h.certificate_id::text AS "certificateId",
              c.certificate_number AS "certificateNumber",
              h.action,
              COALESCE(NULLIF(up.display_name, ''), u.name) AS "actorName",
              h.reason,
              h.created_at::text AS "createdAt"
       FROM event_certificate_history h
       JOIN event_certificates c ON c.event_id = h.event_id AND c.id = h.certificate_id
       JOIN "user" u ON u.id = h.actor_user_id
       LEFT JOIN user_profiles up ON up.user_id = u.id
       WHERE h.event_id = $1::bigint
       ORDER BY h.id DESC
       LIMIT 201`,
      [event.id],
    );

    return {
      event,
      template,
      attendanceThreshold: eligibility.threshold,
      realizedTrainingsCount: eligibility.realizedTrainingsCount,
      candidates: eligibility.candidates,
      mismatchedAwardCertificates,
      issued: issuedRes.rows,
      history: historyRes.rows.slice(0, 200),
      historyTruncated: historyRes.rows.length > 200,
    };
  } finally {
    client.release();
  }
}

export async function saveCertificateTemplate(
  principal: AuthenticatedPrincipal,
  slug: string,
  body: unknown,
) {
  const event = await requireOrganizerForEvent(principal, slug);
  const template = parseTemplate(body);
  return withEventTx(event.id, async (client) => {
    await client.query(
      `INSERT INTO event_certificate_templates(
         event_id, title, body_template, signer_name, signer_title, accent_color, updated_by, updated_at
       )
       VALUES ($1::bigint, $2, $3, $4, $5, $6, $7, clock_timestamp())
       ON CONFLICT (event_id) DO UPDATE
         SET title = EXCLUDED.title,
             body_template = EXCLUDED.body_template,
             signer_name = EXCLUDED.signer_name,
             signer_title = EXCLUDED.signer_title,
             accent_color = EXCLUDED.accent_color,
             updated_by = EXCLUDED.updated_by,
             updated_at = clock_timestamp()`,
      [
        event.id,
        template.title,
        template.bodyTemplate,
        template.signerName,
        template.signerTitle,
        template.accentColor,
        principal.userId,
      ],
    );
    return { saved: true, template };
  });
}

export async function issueCertificates(
  principal: AuthenticatedPrincipal,
  slug: string,
  body: unknown,
) {
  const event = await requireOrganizerForEvent(principal, slug);
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new AppError('VALIDATION_ERROR', 'İstek gövdesi geçersiz.');
  }
  const obj = body as Record<string, unknown>;
  const mode = obj.mode === 'batch' ? 'batch' : 'single';

  return withEventTx(event.id, async (client) => {
    const eventRowRes = await client.query<{ name: string; year: number }>(
      'SELECT name, event_year AS year FROM events WHERE id = $1::bigint',
      [event.id],
    );
    const eventInfo = eventRowRes.rows[0];
    const template = await getTemplate(client, event.id);
    const { candidates } = await computeEligibility(client, event.id);

    let targets: EligibilityCandidate[];
    let singleNoAttendanceApproved = false;
    if (mode === 'batch') {
      const filterType = typeof obj.certificateType === 'string' && CERTIFICATE_TYPES.includes(obj.certificateType as CertificateType)
        ? (obj.certificateType as CertificateType)
        : null;
      targets = candidates.filter(
        (c) => c.eligible && !c.alreadyIssuedNumber && (!filterType || c.certificateType === filterType),
      );
    } else {
      const userId = assertValidText(obj.userId, 'Kullanıcı kimliği', 128, true);
      const certType = obj.certificateType as CertificateType;
      const awardKey = certType === 'award' ? assertValidText(obj.awardKey, 'Ödül anahtarı', 160, false) : '';
      if (!CERTIFICATE_TYPES.includes(certType)) {
        throw new AppError('VALIDATION_ERROR', 'Kullanıcı veya belge türü geçersiz.');
      }
      const match = candidates.find(
        (c) => c.userId === userId && c.certificateType === certType && c.awardKey === awardKey,
      );
      if (!match) {
        throw new AppError('NOT_FOUND', 'Bu kişi seçilen belge türü için aday listesinde bulunamadı.');
      }
      if (!match.eligible) {
        if (match.eligibilityStatus === 'no_attendance' && obj.confirmNoAttendance === true) {
          singleNoAttendanceApproved = true;
        } else if (match.eligibilityStatus === 'no_attendance') {
          throw new AppError('CONFLICT', 'Yoklama kaydı olmayan katılımcı için tek tek onay gereklidir.');
        } else {
          throw new AppError('CONFLICT', `Belge üretilemez: ${match.reason}`);
        }
      }
      if (match.alreadyIssuedNumber) {
        throw new AppError('CONFLICT', 'Bu kişi için bu türde geçerli bir belge zaten mevcut.');
      }
      targets = [match];
    }

    const created: Array<{ id: string; certificateNumber: string; recipientName: string; certificateType: CertificateType }> = [];
    for (const target of targets) {
      let inserted: { id: string; certificateNumber: string } | null = null;
      for (let attempt = 0; attempt < 5; attempt += 1) {
        const number = generateCertificateNumber();
        const res = await client.query<{ id: string; certificateNumber: string }>(
          `INSERT INTO event_certificates(
             event_id, certificate_number, user_id, certificate_type,
             award_key, result_snapshot_id, recipient_name, event_name, event_year,
             award_label, game_title, template_snapshot, issued_by
           )
           VALUES ($1::bigint, $2, $3, $4, $5, $6::bigint, $7, $8, $9, $10, $11, $12::jsonb, $13)
           ON CONFLICT (event_id, user_id, certificate_type, award_key) WHERE status = 'valid'
           DO NOTHING
           RETURNING id::text AS id, certificate_number AS "certificateNumber"`,
          [
            event.id,
            number,
            target.userId,
            target.certificateType,
            target.awardKey,
            target.resultSnapshotId,
            target.recipientName,
            eventInfo.name,
            eventInfo.year,
            target.awardLabel,
            target.gameTitle,
            JSON.stringify(template),
            principal.userId,
          ],
        );
        inserted = res.rows[0] ?? null;
        break;
      }
      if (!inserted) continue;
      await client.query(
        `INSERT INTO event_certificate_history(event_id, certificate_id, action, actor_user_id, reason)
         VALUES ($1::bigint, $2::bigint, 'issued', $3, $4)`,
        [
          event.id,
          inserted.id,
          principal.userId,
          mode === 'batch'
            ? 'Toplu üretim'
            : singleNoAttendanceApproved
              ? 'Tekil üretim (yoklama kaydı yok onayıyla)'
              : 'Tekil üretim',
        ],
      );
      created.push({
        id: inserted.id,
        certificateNumber: inserted.certificateNumber,
        recipientName: target.recipientName,
        certificateType: target.certificateType,
      });
    }

    return { issuedCount: created.length, certificates: created };
  });
}

export async function revokeCertificate(
  principal: AuthenticatedPrincipal,
  slug: string,
  body: unknown,
) {
  const event = await requireOrganizerForEvent(principal, slug);
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new AppError('VALIDATION_ERROR', 'İstek gövdesi geçersiz.');
  }
  const obj = body as Record<string, unknown>;
  const certId = typeof obj.certificateId === 'string' && POSITIVE_BIGINT_RE.test(obj.certificateId)
    ? obj.certificateId
    : null;
  if (!certId) throw new AppError('VALIDATION_ERROR', 'Belge kimliği geçersiz.');
  const reason = assertValidText(obj.reason, 'İptal gerekçesi', 1000, true);

  return withEventTx(event.id, async (client) => {
    const res = await client.query<{ status: string }>(
      'SELECT status FROM event_certificates WHERE event_id = $1::bigint AND id = $2::bigint FOR UPDATE',
      [event.id, certId],
    );
    const cert = res.rows[0];
    if (!cert) throw new AppError('NOT_FOUND', 'Belge bulunamadı.');
    if (cert.status === 'revoked') {
      throw new AppError('CONFLICT', 'Bu belge zaten iptal edilmiş.');
    }
    await client.query(
      `UPDATE event_certificates
       SET status = 'revoked', revoked_by = $3, revoked_at = clock_timestamp(), revoke_reason = $4
       WHERE event_id = $1::bigint AND id = $2::bigint`,
      [event.id, certId, principal.userId, reason],
    );
    await client.query(
      `INSERT INTO event_certificate_history(event_id, certificate_id, action, actor_user_id, reason)
       VALUES ($1::bigint, $2::bigint, 'revoked', $3, $4)`,
      [event.id, certId, principal.userId, reason],
    );
    return { revoked: true };
  });
}

export async function bulkRevokeMismatchedAwardCertificates(
  principal: AuthenticatedPrincipal,
  slug: string,
  body: unknown,
) {
  const event = await requireOrganizerForEvent(principal, slug);
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new AppError('VALIDATION_ERROR', 'İstek gövdesi geçersiz.');
  }
  const obj = body as Record<string, unknown>;
  const reason = assertValidText(obj.reason, 'İptal gerekçesi', 1000, true);
  let requestedIds: Set<string> | null = null;
  if (obj.certificateIds !== undefined) {
    if (!Array.isArray(obj.certificateIds)) {
      throw new AppError('VALIDATION_ERROR', 'Belge kimliği listesi geçersiz.');
    }
    requestedIds = new Set<string>();
    for (const rawId of obj.certificateIds) {
      if (typeof rawId !== 'string' || !POSITIVE_BIGINT_RE.test(rawId)) {
        throw new AppError('VALIDATION_ERROR', 'Belge kimliği geçersiz.');
      }
      requestedIds.add(rawId);
    }
  }

  return withEventTx(event.id, async (client) => {
    const mismatched = await computeMismatchedAwardCertificates(client, event.id);
    const targets = requestedIds
      ? mismatched.filter((m) => requestedIds!.has(m.id))
      : mismatched;

    const revokedNumbers: string[] = [];
    for (const target of targets) {
      const updated = await client.query<{ certificateNumber: string }>(
        `UPDATE event_certificates
         SET status = 'revoked', revoked_by = $3, revoked_at = clock_timestamp(), revoke_reason = $4
         WHERE event_id = $1::bigint AND id = $2::bigint AND status = 'valid'
         RETURNING certificate_number AS "certificateNumber"`,
        [event.id, target.id, principal.userId, reason],
      );
      if (updated.rows[0]) {
        await client.query(
          `INSERT INTO event_certificate_history(event_id, certificate_id, action, actor_user_id, reason)
           VALUES ($1::bigint, $2::bigint, 'revoked', $3, $4)`,
          [event.id, target.id, principal.userId, reason],
        );
        revokedNumbers.push(updated.rows[0].certificateNumber);
      }
    }

    return { revokedCount: revokedNumbers.length, revokedNumbers };
  });
}

export async function listMyCertificatesForEvent(principal: AuthenticatedPrincipal, slug: string) {
  const event = await findVisibleEventBySlugForPrincipal(slug.trim(), principal);
  if (!event) throw new AppError('NOT_FOUND', 'Etkinlik bulunamadı.');
  const res = await getDatabasePool().query<{
    certificateNumber: string;
    recipientName: string;
    eventName: string;
    eventYear: number;
    certificateType: CertificateType;
    awardLabel: string;
    gameTitle: string;
    status: 'valid' | 'revoked';
    issuedAt: string;
  }>(
    `SELECT certificate_number AS "certificateNumber",
            recipient_name AS "recipientName",
            event_name AS "eventName",
            event_year AS "eventYear",
            certificate_type AS "certificateType",
            award_label AS "awardLabel",
            game_title AS "gameTitle",
            status,
            issued_at::text AS "issuedAt"
     FROM event_certificates
     WHERE event_id = $1::bigint AND user_id = $2
     ORDER BY id DESC`,
    [event.id, principal.userId],
  );
  return { event: { slug: event.slug, name: event.name }, certificates: res.rows };
}

/**
 * Public verification view. NEVER exposes email, internal IDs, or revoke reason.
 */
export async function verifyCertificatePublic(
  rawNumber: string,
  headers?: Headers,
): Promise<
  | { status: 'not_found'; certificateNumber: string }
  | {
      status: 'valid' | 'revoked';
      certificateNumber: string;
      recipientName: string;
      eventName: string;
      eventYear: number;
      certificateType: CertificateType;
      typeLabel: string;
      awardLabel: string;
      gameTitle: string;
      issuedAt: string;
    }
> {
  if (headers) {
    await enforceRateLimit({
      scope: 'cert_verify_ip',
      rawKey: extractClientIpForHmac(headers),
      limit: 60,
      windowSeconds: 900,
    });
  }
  const normalized = rawNumber.trim().toUpperCase();
  if (!CERTIFICATE_NUMBER_RE.test(normalized)) {
    return { status: 'not_found', certificateNumber: normalized.slice(0, 40) };
  }
  const res = await getDatabasePool().query<{
    certificateNumber: string;
    recipientName: string;
    eventName: string;
    eventYear: number;
    certificateType: CertificateType;
    awardLabel: string;
    gameTitle: string;
    issuedAt: string;
    status: 'valid' | 'revoked';
  }>(
    `SELECT certificate_number AS "certificateNumber",
            recipient_name AS "recipientName",
            event_name AS "eventName",
            event_year AS "eventYear",
            certificate_type AS "certificateType",
            award_label AS "awardLabel",
            game_title AS "gameTitle",
            issued_at::text AS "issuedAt",
            status
     FROM event_certificates
     WHERE certificate_number = $1
     LIMIT 1`,
    [normalized],
  );
  const row = res.rows[0];
  if (!row) {
    return { status: 'not_found', certificateNumber: normalized };
  }
  return {
    status: row.status,
    certificateNumber: row.certificateNumber,
    recipientName: row.recipientName,
    eventName: row.eventName,
    eventYear: row.eventYear,
    certificateType: row.certificateType,
    typeLabel: CERTIFICATE_TYPE_LABELS[row.certificateType] ?? 'Belge',
    awardLabel: row.awardLabel,
    gameTitle: row.gameTitle,
    issuedAt: row.issuedAt,
  };
}

export async function renderAuthorizedCertificatePdf(
  principal: AuthenticatedPrincipal,
  rawNumber: string,
  baseUrl: string,
): Promise<{ buffer: Buffer; filename: string }> {
  const normalized = rawNumber.trim().toUpperCase();
  if (!CERTIFICATE_NUMBER_RE.test(normalized)) {
    throw new AppError('NOT_FOUND', 'Belge bulunamadı.');
  }
  const client = await getDatabasePool().connect();
  try {
    const res = await client.query<{
      eventId: string;
      userId: string;
      certificateNumber: string;
      recipientName: string;
      eventName: string;
      eventYear: number;
      certificateType: CertificateType;
      awardLabel: string;
      gameTitle: string;
      issuedAt: string;
      status: 'valid' | 'revoked';
      templateSnapshot: CertificateTemplate;
    }>(
      `SELECT event_id::text AS "eventId",
              user_id AS "userId",
              certificate_number AS "certificateNumber",
              recipient_name AS "recipientName",
              event_name AS "eventName",
              event_year AS "eventYear",
              certificate_type AS "certificateType",
              award_label AS "awardLabel",
              game_title AS "gameTitle",
              issued_at::text AS "issuedAt",
              status,
              template_snapshot AS "templateSnapshot"
       FROM event_certificates
       WHERE certificate_number = $1
       LIMIT 1`,
      [normalized],
    );
    const cert = res.rows[0];
    if (!cert) throw new AppError('NOT_FOUND', 'Belge bulunamadı.');

    const isOwner = cert.userId === principal.userId;
    const isAdmin = principal.globalRoles.includes('system_admin');
    const isOrg = isOwner || isAdmin ? false : await hasActiveRole(client, cert.eventId, principal.userId, ['organizer']);
    if (!isOwner && !isAdmin && !isOrg) {
      throw new AppError('FORBIDDEN', 'Bu belgeyi indirme yetkiniz yok.');
    }

    const safeOrigin = (() => {
      try {
        return new URL(baseUrl).origin;
      } catch {
        return process.env.BETTER_AUTH_URL || 'http://127.0.0.1:3000';
      }
    })();

    const { generateCertificatePdf } = await import('./certificate-pdf');
    const buffer = await generateCertificatePdf({
      certificateNumber: cert.certificateNumber,
      recipientName: cert.recipientName,
      eventName: cert.eventName,
      eventYear: cert.eventYear,
      certificateType: cert.certificateType,
      awardLabel: cert.awardLabel,
      gameTitle: cert.gameTitle,
      issuedAt: cert.issuedAt,
      status: cert.status,
      template: {
        ...DEFAULT_CERTIFICATE_TEMPLATE,
        ...cert.templateSnapshot,
      },
      verifyUrl: `${safeOrigin}/certificates/${cert.certificateNumber}`,
    });

    return {
      buffer,
      filename: `${cert.certificateNumber}.pdf`,
    };
  } finally {
    client.release();
  }
}
