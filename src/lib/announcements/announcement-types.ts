import type { EventRoleCode } from '@/lib/auth/roles';
import { AppError } from '@/lib/errors/app-error';

export const ANNOUNCEMENT_TARGET_ROLES: readonly EventRoleCode[] = [
  'organizer',
  'instructor',
  'assistant',
  'jury',
  'participant',
  'applicant',
] as const;

export const ANNOUNCEMENT_ROLE_LABELS: Readonly<Record<EventRoleCode, string>> = Object.freeze({
  organizer: 'Organizatör',
  instructor: 'Eğitmen',
  assistant: 'Yardımcı Eğitmen',
  jury: 'Jüri',
  participant: 'Katılımcı',
  applicant: 'Başvuru Sahibi',
});

export type AnnouncementStatus = 'draft' | 'scheduled' | 'published' | 'cancelled' | 'withdrawn';

export const REMINDER_TYPES = [
  'application_deadline',
  'participation_deadline',
  'training_start',
  'game_submission_deadline',
  'jury_deadline',
] as const;
export type ReminderType = (typeof REMINDER_TYPES)[number];

export const ACTIVE_REMINDER_TYPES: readonly ReminderType[] = [
  'application_deadline',
  'participation_deadline',
  'training_start',
  'game_submission_deadline',
] as const;

export const REMINDER_TYPE_LABELS: Readonly<Record<ReminderType, string>> = Object.freeze({
  application_deadline: 'Başvuru bitiş hatırlatması',
  participation_deadline: 'Katılım onayı son tarih hatırlatması',
  training_start: 'Eğitim başlangıç hatırlatması',
  game_submission_deadline: 'Oyun teslimi son tarih hatırlatması',
  jury_deadline: 'Jüri değerlendirme hatırlatması',
});

export const ALLOWED_TEMPLATE_FIELDS = ['etkinlik', 'tarih', 'baslik', 'ad', 'konum'] as const;
export type TemplateField = (typeof ALLOWED_TEMPLATE_FIELDS)[number];

const ALLOWED_TEMPLATE_SET: ReadonlySet<string> = new Set(ALLOWED_TEMPLATE_FIELDS);
const PLACEHOLDER_REGEX = /\{([a-zA-Z0-9_]+)\}/g;

export const DEFAULT_REMINDER_TEMPLATES: Readonly<
  Record<ReminderType, { leadMinutes: number; subjectTemplate: string; bodyTemplate: string }>
> = Object.freeze({
  application_deadline: {
    leadMinutes: 1440,
    subjectTemplate: '{etkinlik} — Başvuru süreniz yaklaşıyor',
    bodyTemplate:
      'Merhaba {ad}, {etkinlik} başvurunuz taslak durumunda. Son tarih: {tarih}. Lütfen başvurunuzu tamamlayın.',
  },
  participation_deadline: {
    leadMinutes: 1440,
    subjectTemplate: '{etkinlik} — Katılım onayınızı bekliyoruz',
    bodyTemplate:
      'Merhaba {ad}, {etkinlik} katılım onayınız için son tarih {tarih}. Lütfen yanıtınızı iletin.',
  },
  training_start: {
    leadMinutes: 120,
    subjectTemplate: '{etkinlik} — Eğitim başlıyor: {baslik}',
    bodyTemplate:
      'Merhaba {ad}, "{baslik}" eğitimi {tarih} tarihinde {konum} konumunda başlayacaktır.',
  },
  game_submission_deadline: {
    leadMinutes: 180,
    subjectTemplate: '{etkinlik} — Oyun teslimi son tarihi yaklaşıyor',
    bodyTemplate:
      'Merhaba {ad}, takımınız henüz {etkinlik} için oyun sürümü teslim etmedi. Son tarih: {tarih}.',
  },
  jury_deadline: {
    leadMinutes: 1440,
    subjectTemplate: '{etkinlik} — Jüri değerlendirme hatırlatması',
    bodyTemplate:
      'Merhaba {ad}, {etkinlik} değerlendirmeleri için son tarih {tarih}.',
  },
});

export function validateTemplatePlaceholders(template: string, label: string): void {
  const seen = template.matchAll(PLACEHOLDER_REGEX);
  for (const match of seen) {
    const key = match[1];
    if (!ALLOWED_TEMPLATE_SET.has(key)) {
      throw new AppError(
        'VALIDATION_ERROR',
        `${label} içinde izin verilmeyen alan: {${key}}. İzinli alanlar: {${ALLOWED_TEMPLATE_FIELDS.join('}, {')}}.`,
      );
    }
  }
}

/**
 * Single-pass replacement so substituted values containing braces are never re-expanded.
 */
export function renderReminderTemplate(
  template: string,
  values: Partial<Record<TemplateField, string>>,
): string {
  return template.replace(PLACEHOLDER_REGEX, (raw, key: string) => {
    if (!ALLOWED_TEMPLATE_SET.has(key)) return raw;
    return values[key as TemplateField] ?? '';
  });
}

export function formatIstanbulDateTime(isoOrDate: string | Date): string {
  const d = isoOrDate instanceof Date ? isoOrDate : new Date(isoOrDate);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('tr-TR', {
    timeZone: 'Europe/Istanbul',
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

const INVALID_UNICODE =
  /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?:^|[^\uD800-\uDBFF])[\uDC00-\uDFFF]/;

export function parseTurkeyDateTime(value: unknown, label: string, optional = false): string | null {
  if (optional && (value === null || value === undefined || value === '')) return null;
  if (typeof value !== 'string' || value.includes('\0') || INVALID_UNICODE.test(value)) {
    throw new AppError('VALIDATION_ERROR', `${label} geçersiz.`);
  }
  const raw = value.trim();
  if (optional && raw === '') return null;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(raw)) {
    throw new AppError('VALIDATION_ERROR', `${label} Türkiye saatiyle YYYY-AA-GGTSa:Dk biçiminde olmalıdır.`);
  }
  const year = Number(raw.slice(0, 4));
  const month = Number(raw.slice(5, 7));
  const day = Number(raw.slice(8, 10));
  const hour = Number(raw.slice(11, 13));
  const minute = Number(raw.slice(14, 16));
  if (year < 1900 || year > 9999) {
    throw new AppError('VALIDATION_ERROR', `${label} yılı geçersiz.`);
  }
  const probe = new Date(Date.UTC(year, month - 1, day, hour, minute));
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() !== month - 1 ||
    probe.getUTCDate() !== day ||
    probe.getUTCHours() !== hour ||
    probe.getUTCMinutes() !== minute
  ) {
    throw new AppError('VALIDATION_ERROR', `${label} takvimde geçersiz bir tarih.`);
  }
  return new Date(`${raw}:00+03:00`).toISOString();
}

export type OrganizerAnnouncementRecord = {
  id: string;
  title: string;
  body: string;
  targetRoles: EventRoleCode[];
  status: AnnouncementStatus;
  effectiveStatus: AnnouncementStatus;
  scheduledFor: string | null;
  publishedAt: string | null;
  withdrawnAt: string | null;
  withdrawReason: string;
  cancelledAt: string | null;
  revision: number;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
  readCount: number;
  history: {
    id: string;
    action: string;
    actorName: string;
    reason: string;
    cancelledMessages?: number | null;
    createdAt: string;
  }[];
};

export type MemberAnnouncementItem = {
  id: string;
  title: string;
  body: string;
  targetRoles: EventRoleCode[];
  publishedAt: string;
  isRead: boolean;
  readAt: string | null;
};

export type ReminderSettingRecord = {
  reminderType: ReminderType;
  label: string;
  supported: boolean;
  enabled: boolean;
  leadMinutes: number;
  subjectTemplate: string;
  bodyTemplate: string;
  revision: number;
  updatedAt: string | null;
};
