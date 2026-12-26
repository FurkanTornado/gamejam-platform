export const BAUN_MAILBOX_CHANNEL_CODES = ['baun_outlook', 'baun_student_mail', 'event_notification'] as const;
export type BaunMailboxChannel = (typeof BAUN_MAILBOX_CHANNEL_CODES)[number];

export type BaunMailboxInfo = {
  channel: BaunMailboxChannel;
  domain: string;
  label: string;
  portalUrl: string | null;
  note: string;
};

/**
 * Separate university mailboxes observed by the user.
 * No shared address, aliasing, or automatic forwarding is assumed between them.
 */
export const BAUN_MAILBOX_CHANNELS: Record<BaunMailboxChannel, BaunMailboxInfo> = {
  baun_outlook: {
    channel: 'baun_outlook',
    domain: '@ogr.balikesir.edu.tr',
    label: 'Outlook (@ogr.balikesir.edu.tr)',
    portalUrl: null,
    note: 'Bu adres Outlook posta kutusuna aittir; @baun.edu.tr ile ortak adres veya yönlendirme varsayılmaz.',
  },
  baun_student_mail: {
    channel: 'baun_student_mail',
    domain: '@baun.edu.tr',
    label: 'BAÜN Öğrenci Mail (@baun.edu.tr)',
    portalUrl: 'https://ogrenci.baun.edu.tr',
    note: 'Bu adres BAÜN Öğrenci Mail (https://ogrenci.baun.edu.tr) posta kutusuna aittir; @ogr.balikesir.edu.tr ile ortak adres veya yönlendirme varsayılmaz.',
  },
  event_notification: {
    channel: 'event_notification',
    domain: '',
    label: 'Etkinlik bildirimi (yerel sentetik kutu)',
    portalUrl: null,
    note: 'Yalnız yerel sentetik teslim kullanılır; dış e-posta sağlayıcısına bağlanmaz.',
  },
};

export const DOCUMENT_KINDS = ['transcript', 'student_certificate'] as const;
export type DocumentKind = (typeof DOCUMENT_KINDS)[number];

export const DOCUMENT_SCAN_STATUSES = ['pending', 'clean', 'rejected', 'error'] as const;
export type DocumentScanStatus = (typeof DOCUMENT_SCAN_STATUSES)[number];

export const DOCUMENT_STORAGE_ZONES = ['quarantine', 'private_clean', 'deleted'] as const;
export type DocumentStorageZone = (typeof DOCUMENT_STORAGE_ZONES)[number];

export const RETENTION_POLICY_STATUSES = ['pending_user_decision', 'approved_policy'] as const;
export type RetentionPolicyStatus = (typeof RETENTION_POLICY_STATUSES)[number];

export const APPLICATION_STATUSES = [
  'draft',
  'submitted',
  'under_review',
  'accepted',
  'waitlisted',
  'rejected',
  'withdrawn',
] as const;
export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];

export const EMAIL_VERIFICATION_STATUSES = ['unverified', 'pending', 'verified'] as const;
export type EmailVerificationStatus = (typeof EMAIL_VERIFICATION_STATUSES)[number];

export const STUDENT_STATUS_VERIFICATIONS = [
  'unverified',
  'pending_review',
  'verified',
  'rejected',
] as const;
export type StudentStatusVerification = (typeof STUDENT_STATUS_VERIFICATIONS)[number];

export const OUTBOX_MESSAGE_TYPES = [
  'email_verification',
  'application_received',
  'application_updated',
  'student_status_reviewed',
  'selection_accepted', 'selection_rejected', 'selection_waitlisted', 'waitlist_invited',
  'training_schedule_changed', 'teams_finalized', 'team_membership_changed', 'jam_extended',
  'game_published', 'game_unpublished',
  'event_announcement',
  'reminder_application_deadline', 'reminder_participation_deadline',
  'reminder_training_start', 'reminder_game_submission_deadline', 'reminder_jury_deadline',
  'results_published',
] as const;
export type OutboxMessageType = (typeof OUTBOX_MESSAGE_TYPES)[number];

export const OUTBOX_STATUSES = [
  'pending',
  'processing',
  'sent',
  'retry_scheduled',
  'failed',
  'cancelled',
] as const;
export type OutboxStatus = (typeof OUTBOX_STATUSES)[number];

/** Maximum file sizes and quotas for local Stage 1 private storage. */
export const TRANSCRIPT_MAX_BYTES = 10 * 1024 * 1024; // 10 MB per W02 MVP plan
export const STUDENT_CERTIFICATE_MAX_BYTES = 10 * 1024 * 1024; // 10 MB PDF ceiling
export const APPLICATION_ACTIVE_QUOTA_BYTES = 20 * 1024 * 1024; // 20 MB per application
export const USER_EVENT_UPLOAD_QUOTA_BYTES = 25 * 1024 * 1024; // 25 MB cumulative per user/event
export const EMAIL_VERIFICATION_TTL_MINUTES = 30;

export type FacultyDepartmentGroup = {
  faculty: string;
  departments: string[];
};

export type OptionalFieldToggle = {
  enabled: boolean;
  required: boolean;
};

export type CustomApplicationField = {
  key: string;
  label: string;
  required: boolean;
  maxLength: number;
};

export type ApplicationFieldConfig = {
  githubUrl: OptionalFieldToggle;
  portfolioUrl: OptionalFieldToggle;
  experienceSummary: OptionalFieldToggle;
  toolsUsed: OptionalFieldToggle;
  motivation: OptionalFieldToggle;
  customFields: CustomApplicationField[];
};

export type EventApplicationConfig = {
  eventId: string;
  facultiesDepartments: FacultyDepartmentGroup[];
  fieldConfig: ApplicationFieldConfig;
  updatedAt: string | null;
  revision: string;
};

export const DEFAULT_FACULTIES_DEPARTMENTS: FacultyDepartmentGroup[] = [
  {
    faculty: 'Mühendislik Fakültesi',
    departments: [
      'Bilgisayar Mühendisliği',
      'Elektrik-Elektronik Mühendisliği',
      'Endüstri Mühendisliği',
      'Makine Mühendisliği',
    ],
  },
  {
    faculty: 'Güzel Sanatlar Fakültesi',
    departments: ['Grafik Sanatlar', 'Resim', 'Heykel'],
  },
  {
    faculty: 'Fen-Edebiyat Fakültesi',
    departments: ['Matematik', 'Fizik', 'Türk Dili ve Edebiyatı'],
  },
  {
    faculty: 'Balıkesir Meslek Yüksekokulu',
    departments: ['Bilgisayar Programcılığı', 'Grafik Tasarımı'],
  },
];

export const DEFAULT_APPLICATION_FIELD_CONFIG: ApplicationFieldConfig = {
  githubUrl: { enabled: true, required: false },
  portfolioUrl: { enabled: true, required: false },
  experienceSummary: { enabled: true, required: false },
  toolsUsed: { enabled: true, required: false },
  motivation: { enabled: true, required: false },
  customFields: [],
};

export type ApplicationInput = {
  fullName: string;
  studentNumber: string;
  phone: string;
  universityEmail: string;
  faculty: string;
  department: string;
  classYear: number;
  gpa: number;
  category: string;
  githubUrl: string;
  portfolioUrl: string;
  experienceSummary: string;
  toolsUsed: string;
  motivation: string;
  customAnswers: Record<string, string>;
};

/** Public/safe document metadata exposed to authorized callers (never exposes host disk path). */
export type ApplicationDocumentMetadata = {
  id: string;
  applicationId: string;
  eventId: string;
  ownerUserId: string;
  documentKind: DocumentKind;
  originalFilename: string;
  safeStorageName: string;
  storageZone: DocumentStorageZone;
  declaredMimeType: string;
  detectedMimeType: string;
  byteSize: number;
  sha256: string;
  scanStatus: DocumentScanStatus;
  scanAdapter: string;
  scanDetail: string;
  scannedAt: string | null;
  retentionPolicyStatus: RetentionPolicyStatus;
  retentionExpiresAt: string | null;
  isActive: boolean;
  accessible: boolean;
  createdAt: string;
};

/** Internal document record including relative storage path for server-side reads only. */
export type InternalApplicationDocumentRecord = ApplicationDocumentMetadata & {
  storageRelativePath: string;
  deletedAt: string | null;
  deletedBy: string | null;
};

export type OutboxMessageSummary = {
  id: string;
  deduplicationKey: string;
  eventId: string | null;
  applicationId: string | null;
  recipientEmail: string;
  mailboxChannel: BaunMailboxChannel;
  messageType: OutboxMessageType;
  subject: string;
  status: OutboxStatus;
  attemptCount: number;
  maxAttempts: number;
  nextAttemptAt: string;
  lastError: string;
  sentAt: string | null;
  createdAt: string;
};

export type SyntheticLocalMailboxMessage = {
  id: string;
  outboxId: string;
  recipientEmail: string;
  mailboxChannel: BaunMailboxChannel;
  mailboxPortalLabel: string;
  subject: string;
  bodyText: string;
  deliveredAt: string;
};

export type EventApplicationRecord = {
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
  gpa: number;
  category: string;
  githubUrl: string;
  portfolioUrl: string;
  experienceSummary: string;
  toolsUsed: string;
  motivation: string;
  customAnswers: Record<string, string>;
  applicationStatus: ApplicationStatus;
  emailVerificationStatus: EmailVerificationStatus;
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

export type ApplicationDetailView = {
  application: EventApplicationRecord;
  documents: ApplicationDocumentMetadata[];
  outboxMessages: OutboxMessageSummary[];
  editable: boolean;
  mailboxInfo: BaunMailboxInfo;
};
