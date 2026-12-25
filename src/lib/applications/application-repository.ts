import type { Pool, PoolClient } from 'pg';
import { getDatabasePool } from '@/lib/db/pool';
import { createContentRevision } from '@/lib/concurrency/content-revision';
import { AppError } from '@/lib/errors/app-error';
import {
  DEFAULT_APPLICATION_FIELD_CONFIG,
  DEFAULT_FACULTIES_DEPARTMENTS,
  type ApplicationDocumentMetadata,
  type ApplicationFieldConfig,
  type ApplicationInput,
  type BaunMailboxChannel,
  type DocumentKind,
  type DocumentScanStatus,
  type EventApplicationConfig,
  type EventApplicationRecord,
  type FacultyDepartmentGroup,
  type InternalApplicationDocumentRecord,
  type StudentStatusVerification,
} from '@/lib/applications/types';

type Queryable = Pick<Pool, 'query'> | Pick<PoolClient, 'query'>;

function resolveDb(db?: Queryable): Queryable {
  return db ?? getDatabasePool();
}

type ApplicationRow = {
  id: string;
  eventId: string;
  eventSlug: string;
  applicantUserId: string;
  fullName: string;
  studentNumber: string;
  phone: string;
  universityEmail: string;
  emailMailboxChannel: BaunMailboxChannel;
  faculty: string;
  department: string;
  classYear: number;
  gpa: string;
  category: string;
  githubUrl: string;
  portfolioUrl: string;
  experienceSummary: string;
  toolsUsed: string;
  motivation: string;
  customAnswers: Record<string, string>;
  applicationStatus: EventApplicationRecord['applicationStatus'];
  emailVerificationStatus: EventApplicationRecord['emailVerificationStatus'];
  verifiedEmailAddress: string | null;
  emailVerifiedAt: string | null;
  studentStatusVerification: StudentStatusVerification;
  studentStatusReviewedBy: string | null;
  studentStatusReviewedAt: string | null;
  studentStatusReviewNote: string;
  resultSummary: string;
  submittedAt: string;
  createdAt: string;
  updatedAt: string;
};

function mapApplicationRow(row: ApplicationRow): EventApplicationRecord {
  return {
    ...row,
    gpa: Number(row.gpa),
    customAnswers: row.customAnswers ?? {},
  };
}

type InternalDocumentRow = Omit<InternalApplicationDocumentRecord, 'byteSize' | 'accessible'> & {
  byteSize: string;
};

function mapInternalDocumentRow(row: InternalDocumentRow): InternalApplicationDocumentRecord {
  const accessible =
    row.isActive &&
    row.deletedAt === null &&
    row.storageZone === 'private_clean' &&
    row.scanStatus === 'clean';
  return {
    ...row,
    byteSize: Number(row.byteSize),
    accessible,
  };
}

export function toPublicDocumentMetadata(
  doc: InternalApplicationDocumentRecord,
): ApplicationDocumentMetadata {
  return {
    id: doc.id,
    applicationId: doc.applicationId,
    eventId: doc.eventId,
    ownerUserId: doc.ownerUserId,
    documentKind: doc.documentKind,
    originalFilename: doc.originalFilename,
    safeStorageName: doc.safeStorageName,
    storageZone: doc.storageZone,
    declaredMimeType: doc.declaredMimeType,
    detectedMimeType: doc.detectedMimeType,
    byteSize: doc.byteSize,
    sha256: doc.sha256,
    scanStatus: doc.scanStatus,
    scanAdapter: doc.scanAdapter,
    scanDetail: doc.scanDetail,
    scannedAt: doc.scannedAt,
    retentionPolicyStatus: doc.retentionPolicyStatus,
    retentionExpiresAt: doc.retentionExpiresAt,
    isActive: doc.isActive,
    accessible: doc.accessible,
    createdAt: doc.createdAt,
  };
}

export async function findEventApplicationConfigByEventId(
  eventId: string,
  db?: Queryable,
): Promise<EventApplicationConfig> {
  const result = await resolveDb(db).query<{
    eventId: string;
    facultiesDepartments: FacultyDepartmentGroup[];
    fieldConfig: ApplicationFieldConfig;
    updatedAt: string;
  }>(
    `SELECT
       event_id::text AS "eventId",
       faculties_departments AS "facultiesDepartments",
       field_config AS "fieldConfig",
       updated_at::text AS "updatedAt"
     FROM event_application_configs
     WHERE event_id = $1::bigint
     LIMIT 1`,
    [eventId],
  );

  const config = result.rows[0] ?? {
    eventId,
    facultiesDepartments: DEFAULT_FACULTIES_DEPARTMENTS,
    fieldConfig: DEFAULT_APPLICATION_FIELD_CONFIG,
    updatedAt: null,
  };
  return {
    ...config,
    revision: createContentRevision({
      facultiesDepartments: config.facultiesDepartments,
      fieldConfig: config.fieldConfig,
    }),
  };
}

export async function upsertEventApplicationConfig(
  eventId: string,
  facultiesDepartments: FacultyDepartmentGroup[],
  fieldConfig: ApplicationFieldConfig,
  updatedBy: string,
  expectedRevision: string,
): Promise<EventApplicationConfig> {
  const client = await getDatabasePool().connect();
  try {
    await client.query('BEGIN');
    const eventResult = await client.query('SELECT id FROM events WHERE id = $1::bigint FOR UPDATE', [eventId]);
    if (!eventResult.rows[0]) throw new AppError('NOT_FOUND', 'Etkinlik bulunamadı.');

    const current = await findEventApplicationConfigByEventId(eventId, client);
    if (current.revision !== expectedRevision) {
      throw new AppError(
        'CONFLICT',
        'Başvuru ayarları başka bir sekmede veya organizatör tarafından değiştirildi. Yazdıkların korundu; güncel ayarları yükleyip yeniden düzenleyebilirsin.',
      );
    }

    const result = await client.query<{
      eventId: string;
      facultiesDepartments: FacultyDepartmentGroup[];
      fieldConfig: ApplicationFieldConfig;
      updatedAt: string;
    }>(
      `INSERT INTO event_application_configs (
         event_id,
         faculties_departments,
         field_config,
         updated_by,
         updated_at
       )
       VALUES ($1::bigint, $2::jsonb, $3::jsonb, $4, CURRENT_TIMESTAMP)
       ON CONFLICT (event_id) DO UPDATE SET
         faculties_departments = EXCLUDED.faculties_departments,
         field_config = EXCLUDED.field_config,
         updated_by = EXCLUDED.updated_by,
         updated_at = CURRENT_TIMESTAMP
       RETURNING
         event_id::text AS "eventId",
         faculties_departments AS "facultiesDepartments",
         field_config AS "fieldConfig",
         updated_at::text AS "updatedAt"`,
      [eventId, JSON.stringify(facultiesDepartments), JSON.stringify(fieldConfig), updatedBy],
    );
    await client.query('COMMIT');
    const saved = result.rows[0];
    return {
      ...saved,
      revision: createContentRevision({
        facultiesDepartments: saved.facultiesDepartments,
        fieldConfig: saved.fieldConfig,
      }),
    };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

const APPLICATION_SELECT_COLUMNS = `
  a.id::text AS id,
  a.event_id::text AS "eventId",
  e.slug AS "eventSlug",
  a.applicant_user_id AS "applicantUserId",
  a.full_name AS "fullName",
  a.student_number AS "studentNumber",
  a.phone,
  a.university_email AS "universityEmail",
  a.email_mailbox_channel AS "emailMailboxChannel",
  a.faculty,
  a.department,
  a.class_year AS "classYear",
  a.gpa::text AS gpa,
  a.category,
  a.github_url AS "githubUrl",
  a.portfolio_url AS "portfolioUrl",
  a.experience_summary AS "experienceSummary",
  a.tools_used AS "toolsUsed",
  a.motivation,
  a.custom_answers AS "customAnswers",
  a.application_status AS "applicationStatus",
  a.email_verification_status AS "emailVerificationStatus",
  a.verified_email_address AS "verifiedEmailAddress",
  a.email_verified_at::text AS "emailVerifiedAt",
  a.student_status_verification AS "studentStatusVerification",
  a.student_status_reviewed_by AS "studentStatusReviewedBy",
  a.student_status_reviewed_at::text AS "studentStatusReviewedAt",
  a.student_status_review_note AS "studentStatusReviewNote",
  a.result_summary AS "resultSummary",
  a.submitted_at::text AS "submittedAt",
  a.created_at::text AS "createdAt",
  a.updated_at::text AS "updatedAt"
`;

export async function findApplicationByEventAndUser(
  eventId: string,
  userId: string,
  db?: Queryable,
): Promise<EventApplicationRecord | null> {
  const result = await resolveDb(db).query<ApplicationRow>(
    `SELECT ${APPLICATION_SELECT_COLUMNS}
     FROM event_applications AS a
     JOIN events AS e ON e.id = a.event_id
     WHERE a.event_id = $1::bigint
       AND a.applicant_user_id = $2
     LIMIT 1`,
    [eventId, userId],
  );
  return result.rows[0] ? mapApplicationRow(result.rows[0]) : null;
}

// Serialize document changes for one application. Always acquire this lock before
// changing its documents, including when a scan finishes or a document is deleted.
export async function lockApplicationForDocuments(
  client: PoolClient,
  applicationId: string,
): Promise<void> {
  await client.query(
    'SELECT id FROM event_applications WHERE id = $1::bigint FOR UPDATE',
    [applicationId],
  );
}

export async function lockApplicationByEventAndUser(
  client: PoolClient,
  eventId: string,
  userId: string,
): Promise<EventApplicationRecord | null> {
  const locked = await client.query(
    'SELECT id FROM event_applications WHERE event_id = $1::bigint AND applicant_user_id = $2 FOR UPDATE',
    [eventId, userId],
  );
  return locked.rowCount ? findApplicationByEventAndUser(eventId, userId, client) : null;
}

export async function lockApplicationByIdInEvent(
  client: PoolClient, eventId: string, applicationId: string,
): Promise<EventApplicationRecord | null> {
  const locked = await client.query(
    'SELECT id FROM event_applications WHERE event_id = $1::bigint AND id = $2::bigint FOR UPDATE',
    [eventId, applicationId],
  );
  return locked.rowCount ? findApplicationByIdInEvent(eventId, applicationId, client) : null;
}

export async function findApplicationByIdInEvent(
  eventId: string,
  applicationId: string,
  db?: Queryable,
): Promise<EventApplicationRecord | null> {
  const result = await resolveDb(db).query<ApplicationRow>(
    `SELECT ${APPLICATION_SELECT_COLUMNS}
     FROM event_applications AS a
     JOIN events AS e ON e.id = a.event_id
     WHERE a.event_id = $1::bigint
       AND a.id = $2::bigint
     LIMIT 1`,
    [eventId, applicationId],
  );
  return result.rows[0] ? mapApplicationRow(result.rows[0]) : null;
}

export async function listApplicationsByEventId(
  eventId: string,
  db?: Queryable,
): Promise<EventApplicationRecord[]> {
  const result = await resolveDb(db).query<ApplicationRow>(
    `SELECT ${APPLICATION_SELECT_COLUMNS}
     FROM event_applications AS a
     JOIN events AS e ON e.id = a.event_id
     WHERE a.event_id = $1::bigint
     ORDER BY a.created_at DESC, a.id DESC`,
    [eventId],
  );
  return result.rows.map(mapApplicationRow);
}

export async function insertEventApplication(
  client: PoolClient,
  params: {
    eventId: string;
    eventSlug: string;
    applicantUserId: string;
    input: ApplicationInput;
    mailboxChannel: BaunMailboxChannel;
  },
): Promise<EventApplicationRecord> {
  const { input } = params;
  const result = await client.query<ApplicationRow>(
    `INSERT INTO event_applications (
       event_id,
       applicant_user_id,
       full_name,
       student_number,
       phone,
       university_email,
       email_mailbox_channel,
       faculty,
       department,
       class_year,
       gpa,
       category,
       github_url,
       portfolio_url,
       experience_summary,
       tools_used,
       motivation,
       custom_answers,
       application_status,
       email_verification_status,
       student_status_verification
     )
     VALUES (
       $1::bigint, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::numeric(3,2), $12,
       $13, $14, $15, $16, $17, $18::jsonb, 'submitted', 'pending', 'unverified'
     )
     RETURNING
       id::text AS id,
       event_id::text AS "eventId",
       $19::text AS "eventSlug",
       applicant_user_id AS "applicantUserId",
       full_name AS "fullName",
       student_number AS "studentNumber",
       phone,
       university_email AS "universityEmail",
       email_mailbox_channel AS "emailMailboxChannel",
       faculty,
       department,
       class_year AS "classYear",
       gpa::text AS gpa,
       category,
       github_url AS "githubUrl",
       portfolio_url AS "portfolioUrl",
       experience_summary AS "experienceSummary",
       tools_used AS "toolsUsed",
       motivation,
       custom_answers AS "customAnswers",
       application_status AS "applicationStatus",
       email_verification_status AS "emailVerificationStatus",
       verified_email_address AS "verifiedEmailAddress",
       email_verified_at::text AS "emailVerifiedAt",
       student_status_verification AS "studentStatusVerification",
       student_status_reviewed_by AS "studentStatusReviewedBy",
       student_status_reviewed_at::text AS "studentStatusReviewedAt",
       student_status_review_note AS "studentStatusReviewNote",
       result_summary AS "resultSummary",
       submitted_at::text AS "submittedAt",
       created_at::text AS "createdAt",
       updated_at::text AS "updatedAt"`,
    [
      params.eventId,
      params.applicantUserId,
      input.fullName,
      input.studentNumber,
      input.phone,
      input.universityEmail,
      params.mailboxChannel,
      input.faculty,
      input.department,
      input.classYear,
      input.gpa.toFixed(2),
      input.category,
      input.githubUrl,
      input.portfolioUrl,
      input.experienceSummary,
      input.toolsUsed,
      input.motivation,
      JSON.stringify(input.customAnswers),
      params.eventSlug,
    ],
  );

  return mapApplicationRow(result.rows[0]);
}

export async function updateEventApplicationFields(
  client: PoolClient,
  params: {
    applicationId: string;
    eventSlug: string;
    input: ApplicationInput;
    mailboxChannel: BaunMailboxChannel;
    resetEmailVerification: boolean;
  },
): Promise<EventApplicationRecord> {
  const { input } = params;
  const result = await client.query<ApplicationRow>(
    `UPDATE event_applications
     SET full_name = $2,
         student_number = $3,
         phone = $4,
         university_email = $5,
         email_mailbox_channel = $6,
         faculty = $7,
         department = $8,
         class_year = $9,
         gpa = $10::numeric(3,2),
         category = $11,
         github_url = $12,
         portfolio_url = $13,
         experience_summary = $14,
         tools_used = $15,
         motivation = $16,
         custom_answers = $17::jsonb,
         email_verification_status = CASE WHEN $18::boolean THEN 'pending' ELSE email_verification_status END,
         verified_email_address = CASE WHEN $18::boolean THEN NULL ELSE verified_email_address END,
         email_verified_at = CASE WHEN $18::boolean THEN NULL ELSE email_verified_at END,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = $1::bigint
     RETURNING
       id::text AS id,
       event_id::text AS "eventId",
       $19::text AS "eventSlug",
       applicant_user_id AS "applicantUserId",
       full_name AS "fullName",
       student_number AS "studentNumber",
       phone,
       university_email AS "universityEmail",
       email_mailbox_channel AS "emailMailboxChannel",
       faculty,
       department,
       class_year AS "classYear",
       gpa::text AS gpa,
       category,
       github_url AS "githubUrl",
       portfolio_url AS "portfolioUrl",
       experience_summary AS "experienceSummary",
       tools_used AS "toolsUsed",
       motivation,
       custom_answers AS "customAnswers",
       application_status AS "applicationStatus",
       email_verification_status AS "emailVerificationStatus",
       verified_email_address AS "verifiedEmailAddress",
       email_verified_at::text AS "emailVerifiedAt",
       student_status_verification AS "studentStatusVerification",
       student_status_reviewed_by AS "studentStatusReviewedBy",
       student_status_reviewed_at::text AS "studentStatusReviewedAt",
       student_status_review_note AS "studentStatusReviewNote",
       result_summary AS "resultSummary",
       submitted_at::text AS "submittedAt",
       created_at::text AS "createdAt",
       updated_at::text AS "updatedAt"`,
    [
      params.applicationId,
      input.fullName,
      input.studentNumber,
      input.phone,
      input.universityEmail,
      params.mailboxChannel,
      input.faculty,
      input.department,
      input.classYear,
      input.gpa.toFixed(2),
      input.category,
      input.githubUrl,
      input.portfolioUrl,
      input.experienceSummary,
      input.toolsUsed,
      input.motivation,
      JSON.stringify(input.customAnswers),
      params.resetEmailVerification,
      params.eventSlug,
    ],
  );

  return mapApplicationRow(result.rows[0]);
}

export async function ensureApplicantEventMembership(
  client: PoolClient,
  eventId: string,
  userId: string,
): Promise<void> {
  await client.query(
    `INSERT INTO event_memberships (event_id, user_id, role_code, status, assigned_by)
     VALUES ($1::bigint, $2, 'applicant', 'active', $2)
     ON CONFLICT (event_id, user_id, role_code)
     DO UPDATE SET status = 'active', revoked_at = NULL`,
    [eventId, userId],
  );
}

export async function invalidatePendingEmailVerifications(
  client: PoolClient,
  applicationId: string,
): Promise<void> {
  await client.query(
    `UPDATE application_email_verifications
     SET invalidated_at = CURRENT_TIMESTAMP
     WHERE application_id = $1::bigint
       AND consumed_at IS NULL
       AND invalidated_at IS NULL`,
    [applicationId],
  );
}

export async function insertEmailVerificationToken(
  client: PoolClient,
  params: {
    applicationId: string;
    eventId: string;
    targetEmail: string;
    mailboxChannel: BaunMailboxChannel;
    tokenHash: string;
    expiresAt: Date;
  },
): Promise<{ id: string }> {
  const result = await client.query<{ id: string }>(
    `INSERT INTO application_email_verifications (
       application_id,
       event_id,
       target_email,
       mailbox_channel,
       token_hash,
       expires_at
     )
     VALUES ($1::bigint, $2::bigint, $3, $4, $5, $6)
     RETURNING id::text AS id`,
    [
      params.applicationId,
      params.eventId,
      params.targetEmail.trim().toLowerCase(),
      params.mailboxChannel,
      params.tokenHash,
      params.expiresAt.toISOString(),
    ],
  );
  return result.rows[0];
}

export type EmailVerificationTokenLockRow = {
  id: string;
  applicationId: string;
  eventId: string;
  applicantUserId: string;
  applicationEmail: string;
  targetEmail: string;
  mailboxChannel: BaunMailboxChannel;
  expiresAt: string;
  consumedAt: string | null;
  invalidatedAt: string | null;
};

export async function lockEmailVerificationTokenByHash(
  client: PoolClient,
  tokenHash: string,
  eventId: string,
): Promise<EmailVerificationTokenLockRow | null> {
  // Discover the parent without locking the token, then lock the application first.
  const parent = await client.query<{ applicationId: string }>(
    'SELECT application_id::text AS "applicationId" FROM application_email_verifications WHERE token_hash = $1 AND event_id = $2::bigint',
    [tokenHash, eventId],
  );
  if (!parent.rows[0]) return null;
  await lockApplicationForDocuments(client, parent.rows[0].applicationId);
  const result = await client.query<EmailVerificationTokenLockRow>(
    `SELECT
       v.id::text AS id,
       v.application_id::text AS "applicationId",
       v.event_id::text AS "eventId",
       a.applicant_user_id AS "applicantUserId",
       a.university_email AS "applicationEmail",
       v.target_email AS "targetEmail",
       v.mailbox_channel AS "mailboxChannel",
       v.expires_at::text AS "expiresAt",
       v.consumed_at::text AS "consumedAt",
       v.invalidated_at::text AS "invalidatedAt"
     FROM application_email_verifications AS v
     JOIN event_applications AS a ON a.id = v.application_id AND a.event_id = v.event_id
     WHERE v.token_hash = $1
       AND v.event_id = $2::bigint
     FOR UPDATE OF v`,
    [tokenHash, eventId],
  );

  return result.rows[0] ?? null;
}

export async function markEmailVerificationConsumed(
  client: PoolClient,
  verificationId: string,
  applicationId: string,
  verifiedEmail: string,
): Promise<void> {
  await client.query(
    `UPDATE application_email_verifications
     SET consumed_at = CURRENT_TIMESTAMP
     WHERE id = $1::bigint`,
    [verificationId],
  );

  await client.query(
    `UPDATE event_applications
     SET email_verification_status = 'verified',
         verified_email_address = $2,
         email_verified_at = CURRENT_TIMESTAMP,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = $1::bigint`,
    [applicationId, verifiedEmail],
  );
}

export async function updateStudentStatusVerification(
  client: PoolClient,
  params: {
    applicationId: string;
    status: StudentStatusVerification;
    reviewedBy: string | null;
    note: string;
  },
): Promise<void> {
  const isReviewed = params.status === 'verified' || params.status === 'rejected';
  await client.query(
    `UPDATE event_applications
     SET student_status_verification = $2,
         student_status_reviewed_by = CASE WHEN $3::boolean THEN $4 ELSE NULL END,
         student_status_reviewed_at = CASE WHEN $3::boolean THEN CURRENT_TIMESTAMP ELSE NULL END,
         student_status_review_note = $5,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = $1::bigint`,
    [params.applicationId, params.status, isReviewed, params.reviewedBy, params.note],
  );
}

// Call only while holding the application row lock.
export async function resetStudentStatusFromActiveCertificate(client: PoolClient, applicationId: string): Promise<void> {
  const result = await client.query<{ clean: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM application_documents
       WHERE application_id = $1::bigint AND document_kind = 'student_certificate'
         AND is_active AND deleted_at IS NULL AND scan_status = 'clean' AND storage_zone = 'private_clean'
     ) AS clean`, [applicationId],
  );
  await updateStudentStatusVerification(client, {
    applicationId, status: result.rows[0].clean ? 'pending_review' : 'unverified', reviewedBy: null, note: '',
  });
}

const DOCUMENT_SELECT_COLUMNS = `
  id::text AS id,
  application_id::text AS "applicationId",
  event_id::text AS "eventId",
  owner_user_id AS "ownerUserId",
  document_kind AS "documentKind",
  original_filename AS "originalFilename",
  safe_storage_name AS "safeStorageName",
  storage_relative_path AS "storageRelativePath",
  storage_zone AS "storageZone",
  declared_mime_type AS "declaredMimeType",
  detected_mime_type AS "detectedMimeType",
  byte_size::text AS "byteSize",
  sha256,
  scan_status AS "scanStatus",
  scan_adapter AS "scanAdapter",
  scan_detail AS "scanDetail",
  scanned_at::text AS "scannedAt",
  retention_policy_status AS "retentionPolicyStatus",
  retention_expires_at::text AS "retentionExpiresAt",
  is_active AS "isActive",
  deleted_at::text AS "deletedAt",
  deleted_by AS "deletedBy",
  created_at::text AS "createdAt"
`;

export async function listActiveDocumentsForApplication(
  applicationId: string,
  db?: Queryable,
): Promise<InternalApplicationDocumentRecord[]> {
  const result = await resolveDb(db).query<InternalDocumentRow>(
    `SELECT ${DOCUMENT_SELECT_COLUMNS}
     FROM application_documents
     WHERE application_id = $1::bigint
       AND is_active = true
       AND deleted_at IS NULL
     ORDER BY document_kind ASC, id DESC`,
    [applicationId],
  );
  return result.rows.map(mapInternalDocumentRow);
}

export async function listActiveDocumentsForEvent(
  eventId: string,
  db?: Queryable,
): Promise<InternalApplicationDocumentRecord[]> {
  const result = await resolveDb(db).query<InternalDocumentRow>(
    `SELECT ${DOCUMENT_SELECT_COLUMNS}
     FROM application_documents
     WHERE event_id = $1::bigint
       AND is_active = true
       AND deleted_at IS NULL
     ORDER BY application_id ASC, document_kind ASC`,
    [eventId],
  );
  return result.rows.map(mapInternalDocumentRow);
}

export async function findDocumentByIdInEvent(
  eventId: string,
  documentId: string,
  db?: Queryable,
): Promise<InternalApplicationDocumentRecord | null> {
  const result = await resolveDb(db).query<InternalDocumentRow>(
    `SELECT ${DOCUMENT_SELECT_COLUMNS}
     FROM application_documents
     WHERE event_id = $1::bigint
       AND id = $2::bigint
     LIMIT 1`,
    [eventId, documentId],
  );
  return result.rows[0] ? mapInternalDocumentRow(result.rows[0]) : null;
}

export async function sumActiveDocumentBytesForApplicationExcludingKind(
  applicationId: string,
  excludedKind: DocumentKind,
  db?: Queryable,
): Promise<number> {
  const result = await resolveDb(db).query<{ total: string }>(
    `SELECT COALESCE(SUM(byte_size), 0)::text AS total
     FROM application_documents
     WHERE application_id = $1::bigint
       AND is_active = true
       AND deleted_at IS NULL
       AND document_kind <> $2`,
    [applicationId, excludedKind],
  );
  return Number(result.rows[0]?.total ?? 0);
}

export async function sumCumulativeUserEventUploadBytes(
  eventId: string,
  ownerUserId: string,
  db?: Queryable,
): Promise<number> {
  const result = await resolveDb(db).query<{ total: string }>(
    `SELECT COALESCE(SUM(byte_size), 0)::text AS total
     FROM application_documents
     WHERE event_id = $1::bigint
       AND owner_user_id = $2`,
    [eventId, ownerUserId],
  );
  return Number(result.rows[0]?.total ?? 0);
}

export async function deactivateActiveDocumentOfKind(
  client: PoolClient,
  applicationId: string,
  documentKind: DocumentKind,
  actorUserId: string,
): Promise<InternalApplicationDocumentRecord[]> {
  const result = await client.query<InternalDocumentRow>(
    `UPDATE application_documents
     SET is_active = false,
         storage_zone = 'deleted',
         deleted_at = CURRENT_TIMESTAMP,
         deleted_by = $3
     WHERE application_id = $1::bigint
       AND document_kind = $2
       AND is_active = true
       AND deleted_at IS NULL
     RETURNING ${DOCUMENT_SELECT_COLUMNS}`,
    [applicationId, documentKind, actorUserId],
  );
  return result.rows.map(mapInternalDocumentRow);
}

export async function insertQuarantinedDocument(
  client: PoolClient,
  params: {
    applicationId: string;
    eventId: string;
    ownerUserId: string;
    documentKind: DocumentKind;
    originalFilename: string;
    safeStorageName: string;
    storageRelativePath: string;
    declaredMimeType: 'application/pdf';
    detectedMimeType: 'application/pdf';
    byteSize: number;
    sha256: string;
  },
): Promise<InternalApplicationDocumentRecord> {
  const result = await client.query<InternalDocumentRow>(
    `INSERT INTO application_documents (
       application_id,
       event_id,
       owner_user_id,
       document_kind,
       original_filename,
       safe_storage_name,
       storage_relative_path,
       storage_zone,
       declared_mime_type,
       detected_mime_type,
       byte_size,
       sha256,
       scan_status,
       scan_adapter,
       retention_policy_status,
       retention_expires_at,
       is_active
     )
     VALUES (
       $1::bigint, $2::bigint, $3, $4, $5, $6, $7, 'quarantine',
       $8, $9, $10::bigint, $11, 'pending', 'pending',
       'pending_user_decision', NULL, true
     )
     RETURNING ${DOCUMENT_SELECT_COLUMNS}`,
    [
      params.applicationId,
      params.eventId,
      params.ownerUserId,
      params.documentKind,
      params.originalFilename,
      params.safeStorageName,
      params.storageRelativePath,
      params.declaredMimeType,
      params.detectedMimeType,
      params.byteSize,
      params.sha256,
    ],
  );
  return mapInternalDocumentRow(result.rows[0]);
}

export async function updateDocumentScanOutcome(
  client: PoolClient,
  params: {
    documentId: string;
    scanStatus: DocumentScanStatus;
    storageZone: 'quarantine' | 'private_clean';
    storageRelativePath: string;
    scanAdapter: string;
    scanDetail: string;
    scannedAt: string;
  },
): Promise<InternalApplicationDocumentRecord> {
  const result = await client.query<InternalDocumentRow>(
    `UPDATE application_documents
     SET scan_status = $2,
         storage_zone = $3,
         storage_relative_path = $4,
         scan_adapter = $5,
         scan_detail = $6,
         scanned_at = $7::timestamptz
     WHERE id = $1::bigint
     RETURNING ${DOCUMENT_SELECT_COLUMNS}`,
    [
      params.documentId,
      params.scanStatus,
      params.storageZone,
      params.storageRelativePath,
      params.scanAdapter,
      params.scanDetail,
      params.scannedAt,
    ],
  );
  return mapInternalDocumentRow(result.rows[0]);
}

export async function softDeleteDocumentById(
  client: PoolClient,
  documentId: string,
  actorUserId: string,
): Promise<InternalApplicationDocumentRecord | null> {
  const result = await client.query<InternalDocumentRow>(
    `UPDATE application_documents
     SET is_active = false,
         storage_zone = 'deleted',
         deleted_at = CURRENT_TIMESTAMP,
         deleted_by = $2
     WHERE id = $1::bigint
       AND deleted_at IS NULL
     RETURNING ${DOCUMENT_SELECT_COLUMNS}`,
    [documentId, actorUserId],
  );
  return result.rows[0] ? mapInternalDocumentRow(result.rows[0]) : null;
}
