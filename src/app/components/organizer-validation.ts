import type {
  ApplicationFieldConfig,
  CustomApplicationField,
  FacultyDepartmentGroup,
} from '@/lib/applications/types';
import type {
  EventCalendarItem,
  EventCategory,
  EventFaq,
  EventPerson,
  EventSponsor,
  EventStage,
  EventStatus,
  EventTheme,
  EventVisibility,
} from '@/lib/events/event';

/* ==========================================================================
   Sunucu doğrulama sınırlarının istemci kopyaları
   Kaynaklar:
   - src/lib/events/event-management.ts
   - src/lib/applications/validation.ts
   Son söz daima sunucu doğrulamasındadır.
   ========================================================================== */

export const EVENT_LIMITS = {
  nameMax: 180,
  slugMax: 120,
  yearMin: 1900,
  yearMax: 9999,
  descriptionMax: 5000,
  locationMax: 240,
  emailMax: 254,
  rulesMax: 10000,
  assetPathMax: 300,
  stagesMax: 30,
  stageNameMax: 120,
  categoriesMax: 30,
  categoryNameMax: 120,
  categoryCapacityMin: 0,
  categoryCapacityMax: 100000,
  calendarMax: 60,
  calendarLabelMax: 120,
  calendarDetailsMax: 1200,
  sponsorsMax: 40,
  sponsorNameMax: 120,
  sponsorWebsiteMax: 500,
  instructorsMax: 60,
  organizersMax: 60,
  personNameMax: 120,
  personRoleMax: 120,
  personBioMax: 1200,
  faqsMax: 60,
  faqQuestionMax: 300,
  faqAnswerMax: 3000,
} as const;

export const APPLICATION_CONFIG_LIMITS = {
  facultiesMin: 1,
  facultiesMax: 40,
  facultyNameMax: 120,
  departmentsMin: 1,
  departmentsMax: 50,
  departmentNameMax: 120,
  customFieldsMax: 12,
  customKeyMax: 32,
  customLabelMax: 100,
  customMaxLengthMin: 10,
  customMaxLengthMax: 2000,
} as const;

export const EVENT_STATUS_TRANSITIONS: Record<EventStatus, readonly EventStatus[]> = {
  draft: ['draft', 'published'],
  published: ['published', 'draft', 'archived'],
  archived: ['archived', 'draft'],
};

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ASSET_PATH_PATTERN = /^\/[A-Za-z0-9/_\-.]+$/;
const HEX_COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;
const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const CUSTOM_FIELD_KEY_PATTERN = /^[a-z][a-z0-9_]{1,31}$/;
const FONTS = new Set<EventTheme['fontFamily']>(['system', 'serif', 'mono', 'display']);
const LAYOUTS = new Set<EventTheme['homeLayout']>(['hero', 'compact', 'editorial']);

/* ==========================================================================
   Türkçe etiket yardımcıları (bilinmeyen kodlarda sayfa bozulmaz)
   ========================================================================== */

const EVENT_STATUS_LABELS: Record<string, string> = {
  draft: 'Taslak',
  published: 'Yayında',
  archived: 'Arşiv',
};

const APPLICATION_STATUS_LABELS: Record<string, string> = {
  draft: 'Taslak',
  submitted: 'Gönderildi',
  under_review: 'İnceleniyor',
  accepted: 'Kabul edildi',
  waitlisted: 'Yedek liste',
  rejected: 'Reddedildi',
  withdrawn: 'Geri çekildi',
};

const EMAIL_VERIFICATION_LABELS: Record<string, string> = {
  unverified: 'Doğrulanmadı',
  pending: 'Doğrulama bekliyor',
  verified: 'Doğrulandı',
};

const STUDENT_STATUS_LABELS: Record<string, string> = {
  unverified: 'Doğrulanmadı',
  pending_review: 'İnceleme bekliyor',
  verified: 'Doğrulandı',
  rejected: 'Reddedildi',
};

const DOCUMENT_KIND_LABELS: Record<string, string> = {
  transcript: 'Transkript',
  student_certificate: 'Öğrenci belgesi',
};

const DOCUMENT_SCAN_LABELS: Record<string, string> = {
  pending: 'Taranıyor',
  clean: 'Temiz',
  rejected: 'Reddedildi',
  error: 'Tarama hatası',
};

const MAILBOX_CHANNEL_LABELS: Record<string, string> = {
  baun_outlook: 'Outlook (@ogr.balikesir.edu.tr)',
  baun_student_mail: 'BAÜN Öğrenci Mail (@baun.edu.tr)',
};

function lookupLabel(map: Record<string, string>, raw: unknown): string {
  if (typeof raw !== 'string' || !raw.trim()) return 'Bilinmiyor';
  if (Object.hasOwn(map, raw)) return map[raw];
  return `Bilinmeyen durum (${raw})`;
}

export function formatEventStatusTr(status: unknown): string {
  return lookupLabel(EVENT_STATUS_LABELS, status);
}

export function formatApplicationStatusTr(status: unknown): string {
  return lookupLabel(APPLICATION_STATUS_LABELS, status);
}

export function formatEmailVerificationStatusTr(status: unknown): string {
  return lookupLabel(EMAIL_VERIFICATION_LABELS, status);
}

export function formatStudentStatusTr(status: unknown): string {
  return lookupLabel(STUDENT_STATUS_LABELS, status);
}

export function formatDocumentKindTr(kind: unknown): string {
  if (typeof kind !== 'string' || !kind.trim()) return 'Belge';
  if (Object.hasOwn(DOCUMENT_KIND_LABELS, kind)) return DOCUMENT_KIND_LABELS[kind];
  return `Diğer belge (${kind})`;
}

export function formatDocumentScanStatusTr(status: unknown): string {
  return lookupLabel(DOCUMENT_SCAN_LABELS, status);
}

export function formatMailboxChannelTr(channel: unknown): string {
  if (typeof channel !== 'string' || !channel.trim()) return 'Üniversite e-postası';
  if (Object.hasOwn(MAILBOX_CHANNEL_LABELS, channel)) return MAILBOX_CHANNEL_LABELS[channel];
  return channel;
}

export function formatClassYearTr(classYear: number): string {
  if (classYear === 0) return 'Hazırlık';
  if (Number.isInteger(classYear) && classYear > 0) return `${classYear}. sınıf`;
  return String(classYear);
}

export function formatEventDateTrSafe(isoDate: string): string {
  if (!isValidIsoDate(isoDate)) return isoDate || 'Tarih belirtilmedi';
  return new Intl.DateTimeFormat('tr-TR', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'Europe/Istanbul',
  }).format(new Date(`${isoDate}T00:00:00+03:00`));
}

/* ==========================================================================
   Ortak yardımcılar
   ========================================================================== */

export function isValidIsoDate(value: string): boolean {
  if (!DATE_PATTERN.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

export function isValidLocalAssetPath(value: string): boolean {
  const path = value.trim();
  if (!path) return true;
  if (path.length > EVENT_LIMITS.assetPathMax) return false;
  return (
    path.startsWith('/') &&
    !path.startsWith('//') &&
    !path.includes('..') &&
    ASSET_PATH_PATTERN.test(path)
  );
}

export function moveListItem<T>(items: T[], index: number, direction: -1 | 1): T[] {
  const target = index + direction;
  if (target < 0 || target >= items.length) return items;
  const next = items.slice();
  const [moved] = next.splice(index, 1);
  next.splice(target, 0, moved);
  return next;
}

export function createClientUid(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

/* ==========================================================================
   Etkinlik oluşturma / düzenleme doğrulaması
   ========================================================================== */

export type EventCreateDraft = {
  name: string;
  year: string;
  eventDate: string;
  description: string;
};

export type EventEditorDraft = {
  slug: string;
  name: string;
  year: string;
  description: string;
  eventDate: string;
  location: string;
  contactEmail: string;
  rules: string;
  registrationOpenDate: string;
  registrationCloseDate: string;
  status: EventStatus;
  stages: Array<EventStage & { uid: string }>;
  categories: Array<{ uid: string; name: string; capacity: string }>;
  calendar: Array<EventCalendarItem & { uid: string }>;
  sponsors: Array<EventSponsor & { uid: string }>;
  instructors: Array<EventPerson & { uid: string }>;
  organizers: Array<EventPerson & { uid: string }>;
  faqs: Array<EventFaq & { uid: string }>;
  visibility: EventVisibility;
  theme: EventTheme;
};

export type EventCopyDraft = {
  name: string;
  year: string;
  eventDate: string;
  slug: string;
};

export type ValidationErrors = Record<string, string>;

export function validateEventCreateDraft(draft: EventCreateDraft): ValidationErrors {
  const errors: ValidationErrors = {};
  const name = draft.name.trim();
  const description = draft.description.trim();
  const eventDate = draft.eventDate.trim();
  const yearNum = draft.year.trim() === '' ? Number.NaN : Number(draft.year);

  if (!name) errors.name = 'Etkinlik adı boş olamaz.';
  else if (name.length > EVENT_LIMITS.nameMax) {
    errors.name = `Etkinlik adı en fazla ${EVENT_LIMITS.nameMax} karakter olabilir.`;
  }

  if (!eventDate) errors.eventDate = 'Etkinlik tarihi seçilmelidir.';
  else if (!isValidIsoDate(eventDate)) errors.eventDate = 'Geçerli bir takvim tarihi girin.';

  if (!Number.isInteger(yearNum) || yearNum < EVENT_LIMITS.yearMin || yearNum > EVENT_LIMITS.yearMax) {
    errors.year = `Yıl ${EVENT_LIMITS.yearMin} ile ${EVENT_LIMITS.yearMax} arasında tam sayı olmalıdır.`;
  } else if (isValidIsoDate(eventDate) && Number(eventDate.slice(0, 4)) !== yearNum) {
    errors.year = 'Etkinlik yılı, seçilen tarihin yılıyla eşleşmelidir.';
  }

  if (!description) errors.description = 'Kısa açıklama boş olamaz.';
  else if (description.length > EVENT_LIMITS.descriptionMax) {
    errors.description = `Kısa açıklama en fazla ${EVENT_LIMITS.descriptionMax} karakter olabilir.`;
  }

  return errors;
}

export function validateEventCopyDraft(draft: EventCopyDraft): ValidationErrors {
  const errors: ValidationErrors = {};
  const name = draft.name.trim();
  const eventDate = draft.eventDate.trim();
  const slug = draft.slug.trim();
  const yearNum = draft.year.trim() === '' ? Number.NaN : Number(draft.year);

  if (!name) errors.copyName = 'Yeni etkinlik adı boş olamaz.';
  else if (name.length > EVENT_LIMITS.nameMax) {
    errors.copyName = `Etkinlik adı en fazla ${EVENT_LIMITS.nameMax} karakter olabilir.`;
  }

  if (!eventDate) errors.copyEventDate = 'Etkinlik tarihi seçilmelidir.';
  else if (!isValidIsoDate(eventDate)) errors.copyEventDate = 'Geçerli bir takvim tarihi girin.';

  if (!Number.isInteger(yearNum) || yearNum < EVENT_LIMITS.yearMin || yearNum > EVENT_LIMITS.yearMax) {
    errors.copyYear = `Yıl ${EVENT_LIMITS.yearMin} ile ${EVENT_LIMITS.yearMax} arasında tam sayı olmalıdır.`;
  } else if (isValidIsoDate(eventDate) && Number(eventDate.slice(0, 4)) !== yearNum) {
    errors.copyYear = 'Etkinlik yılı, seçilen tarihin yılıyla eşleşmelidir.';
  }

  if (slug && (slug.length > EVENT_LIMITS.slugMax || !SLUG_PATTERN.test(slug))) {
    errors.copySlug = 'Bağlantı adı yalnızca küçük harf, sayı ve kısa çizgi içerebilir.';
  }

  return errors;
}

export function validateEventEditorDraft(
  draft: EventEditorDraft,
  initialStatus: EventStatus,
): ValidationErrors {
  const errors: ValidationErrors = {};
  const name = draft.name.trim();
  const description = draft.description.trim();
  const eventDate = draft.eventDate.trim();
  const location = draft.location.trim();
  const contactEmail = draft.contactEmail.trim();
  const rules = draft.rules.trim();
  const openDate = draft.registrationOpenDate.trim();
  const closeDate = draft.registrationCloseDate.trim();
  const yearNum = draft.year.trim() === '' ? Number.NaN : Number(draft.year);

  if (!name) errors.name = 'Etkinlik adı boş olamaz.';
  else if (name.length > EVENT_LIMITS.nameMax) {
    errors.name = `Etkinlik adı en fazla ${EVENT_LIMITS.nameMax} karakter olabilir.`;
  }

  if (!eventDate) errors.eventDate = 'Etkinlik tarihi seçilmelidir.';
  else if (!isValidIsoDate(eventDate)) errors.eventDate = 'Geçerli bir takvim tarihi girin.';

  if (!Number.isInteger(yearNum) || yearNum < EVENT_LIMITS.yearMin || yearNum > EVENT_LIMITS.yearMax) {
    errors.year = `Yıl ${EVENT_LIMITS.yearMin} ile ${EVENT_LIMITS.yearMax} arasında tam sayı olmalıdır.`;
  } else if (isValidIsoDate(eventDate) && Number(eventDate.slice(0, 4)) !== yearNum) {
    errors.year = 'Etkinlik yılı, etkinlik tarihinin yılıyla eşleşmelidir.';
  }

  if (!description) errors.description = 'Açıklama boş olamaz.';
  else if (description.length > EVENT_LIMITS.descriptionMax) {
    errors.description = `Açıklama en fazla ${EVENT_LIMITS.descriptionMax} karakter olabilir.`;
  }

  if (location.length > EVENT_LIMITS.locationMax) {
    errors.location = `Konum en fazla ${EVENT_LIMITS.locationMax} karakter olabilir.`;
  }

  if (contactEmail.length > EVENT_LIMITS.emailMax) {
    errors.contactEmail = `İletişim e-postası en fazla ${EVENT_LIMITS.emailMax} karakter olabilir.`;
  } else if (contactEmail && !EMAIL_PATTERN.test(contactEmail)) {
    errors.contactEmail = 'Geçerli bir e-posta adresi girin.';
  }

  if (rules.length > EVENT_LIMITS.rulesMax) {
    errors.rules = `Kurallar en fazla ${EVENT_LIMITS.rulesMax} karakter olabilir.`;
  }

  if (openDate && !isValidIsoDate(openDate)) {
    errors.registrationOpenDate = 'Geçerli bir başvuru başlangıç tarihi girin.';
  }
  if (closeDate && !isValidIsoDate(closeDate)) {
    errors.registrationCloseDate = 'Geçerli bir başvuru bitiş tarihi girin.';
  }
  if (openDate && closeDate && isValidIsoDate(openDate) && isValidIsoDate(closeDate) && openDate > closeDate) {
    errors.registrationCloseDate = 'Başvuru bitiş tarihi başlangıçtan önce olamaz.';
  }

  if (!EVENT_STATUS_TRANSITIONS[initialStatus].includes(draft.status)) {
    errors.status = `${formatEventStatusTr(initialStatus)} durumundan ${formatEventStatusTr(draft.status)} durumuna doğrudan geçilemez.`;
  }

  // Tema alanları
  for (const [key, label] of [
    ['accentColor', 'Vurgu rengi'],
    ['backgroundColor', 'Sayfa arka planı'],
    ['surfaceColor', 'Kart yüzeyi'],
    ['textColor', 'Metin rengi'],
  ] as const) {
    const val = draft.theme[key].trim();
    if (!HEX_COLOR_PATTERN.test(val)) {
      errors[`theme.${key}`] = `${label} #RRGGBB biçiminde olmalıdır.`;
    }
  }
  if (!FONTS.has(draft.theme.fontFamily)) {
    errors['theme.fontFamily'] = 'Desteklenen bir yazı tipi seçin.';
  }
  if (!LAYOUTS.has(draft.theme.homeLayout)) {
    errors['theme.homeLayout'] = 'Desteklenen bir sayfa düzeni seçin.';
  }
  for (const [key, label] of [
    ['logoPath', 'Logo dosya yolu'],
    ['coverPath', 'Kapak görseli yolu'],
    ['backgroundPath', 'Arka plan görseli yolu'],
  ] as const) {
    if (!isValidLocalAssetPath(draft.theme[key])) {
      errors[`theme.${key}`] = `${label} "/" ile başlayan yerel bir dosya yolu olmalıdır (örn. /events/kapak.webp).`;
    }
  }

  // Aşamalar
  if (draft.stages.length > EVENT_LIMITS.stagesMax) {
    errors.stages = `En fazla ${EVENT_LIMITS.stagesMax} aşama eklenebilir.`;
  }
  draft.stages.forEach((stage, i) => {
    const nameVal = stage.name.trim();
    if (!nameVal) errors[`stages.${i}.name`] = 'Aşama adı boş olamaz.';
    else if (nameVal.length > EVENT_LIMITS.stageNameMax) {
      errors[`stages.${i}.name`] = `Aşama adı en fazla ${EVENT_LIMITS.stageNameMax} karakter olabilir.`;
    }
    const startValid = isValidIsoDate(stage.startDate);
    const endValid = isValidIsoDate(stage.endDate);
    if (!startValid) errors[`stages.${i}.startDate`] = 'Geçerli bir başlangıç tarihi seçin.';
    if (!endValid) errors[`stages.${i}.endDate`] = 'Geçerli bir bitiş tarihi seçin.';
    if (startValid && endValid && stage.startDate > stage.endDate) {
      errors[`stages.${i}.endDate`] = 'Bitiş tarihi başlangıçtan önce olamaz.';
    }
  });

  // Kategoriler
  if (draft.categories.length > EVENT_LIMITS.categoriesMax) {
    errors.categories = `En fazla ${EVENT_LIMITS.categoriesMax} kategori eklenebilir.`;
  }
  draft.categories.forEach((category, i) => {
    const nameVal = category.name.trim();
    if (!nameVal) errors[`categories.${i}.name`] = 'Kategori adı boş olamaz.';
    else if (nameVal.length > EVENT_LIMITS.categoryNameMax) {
      errors[`categories.${i}.name`] = `Kategori adı en fazla ${EVENT_LIMITS.categoryNameMax} karakter olabilir.`;
    }
    const capacity = category.capacity.trim() === '' ? Number.NaN : Number(category.capacity);
    if (
      !Number.isInteger(capacity) ||
      capacity < EVENT_LIMITS.categoryCapacityMin ||
      capacity > EVENT_LIMITS.categoryCapacityMax
    ) {
      errors[`categories.${i}.capacity`] = `Kontenjan ${EVENT_LIMITS.categoryCapacityMin} ile ${EVENT_LIMITS.categoryCapacityMax} arasında tam sayı olmalıdır.`;
    }
  });

  // Takvim
  if (draft.calendar.length > EVENT_LIMITS.calendarMax) {
    errors.calendar = `En fazla ${EVENT_LIMITS.calendarMax} takvim kaydı eklenebilir.`;
  }
  draft.calendar.forEach((item, i) => {
    const labelVal = item.label.trim();
    if (!labelVal) errors[`calendar.${i}.label`] = 'Takvim başlığı boş olamaz.';
    else if (labelVal.length > EVENT_LIMITS.calendarLabelMax) {
      errors[`calendar.${i}.label`] = `Takvim başlığı en fazla ${EVENT_LIMITS.calendarLabelMax} karakter olabilir.`;
    }
    if (!isValidIsoDate(item.date)) errors[`calendar.${i}.date`] = 'Geçerli bir tarih seçin.';
    if (item.details.trim().length > EVENT_LIMITS.calendarDetailsMax) {
      errors[`calendar.${i}.details`] = `Açıklama en fazla ${EVENT_LIMITS.calendarDetailsMax} karakter olabilir.`;
    }
  });

  // Eğitmenler ve Organizatörler
  for (const [key, list, max, label] of [
    ['instructors', draft.instructors, EVENT_LIMITS.instructorsMax, 'Eğitmen'],
    ['organizers', draft.organizers, EVENT_LIMITS.organizersMax, 'Organizatör'],
  ] as const) {
    if (list.length > max) {
      errors[key] = `En fazla ${max} ${label.toLocaleLowerCase('tr-TR')} kaydı eklenebilir.`;
    }
    list.forEach((person, i) => {
      const nameVal = person.name.trim();
      if (!nameVal) errors[`${key}.${i}.name`] = `${label} adı boş olamaz.`;
      else if (nameVal.length > EVENT_LIMITS.personNameMax) {
        errors[`${key}.${i}.name`] = `Ad en fazla ${EVENT_LIMITS.personNameMax} karakter olabilir.`;
      }
      if (person.role.trim().length > EVENT_LIMITS.personRoleMax) {
        errors[`${key}.${i}.role`] = `Görev en fazla ${EVENT_LIMITS.personRoleMax} karakter olabilir.`;
      }
      if (person.bio.trim().length > EVENT_LIMITS.personBioMax) {
        errors[`${key}.${i}.bio`] = `Açıklama en fazla ${EVENT_LIMITS.personBioMax} karakter olabilir.`;
      }
    });
  }

  // Sponsorlar
  if (draft.sponsors.length > EVENT_LIMITS.sponsorsMax) {
    errors.sponsors = `En fazla ${EVENT_LIMITS.sponsorsMax} sponsor eklenebilir.`;
  }
  draft.sponsors.forEach((sponsor, i) => {
    const nameVal = sponsor.name.trim();
    if (!nameVal) errors[`sponsors.${i}.name`] = 'Sponsor adı boş olamaz.';
    else if (nameVal.length > EVENT_LIMITS.sponsorNameMax) {
      errors[`sponsors.${i}.name`] = `Sponsor adı en fazla ${EVENT_LIMITS.sponsorNameMax} karakter olabilir.`;
    }
    if (!isValidLocalAssetPath(sponsor.logoPath)) {
      errors[`sponsors.${i}.logoPath`] = 'Logo yolu "/" ile başlayan yerel bir dosya yolu olmalıdır.';
    }
    const website = sponsor.website.trim();
    if (website.length > EVENT_LIMITS.sponsorWebsiteMax) {
      errors[`sponsors.${i}.website`] = `Bağlantı en fazla ${EVENT_LIMITS.sponsorWebsiteMax} karakter olabilir.`;
    } else if (website && !/^https:\/\//i.test(website)) {
      errors[`sponsors.${i}.website`] = 'Sponsor bağlantısı https:// ile başlamalıdır.';
    }
  });

  // SSS
  if (draft.faqs.length > EVENT_LIMITS.faqsMax) {
    errors.faqs = `En fazla ${EVENT_LIMITS.faqsMax} soru eklenebilir.`;
  }
  draft.faqs.forEach((faq, i) => {
    const q = faq.question.trim();
    const a = faq.answer.trim();
    if (!q) errors[`faqs.${i}.question`] = 'Soru boş olamaz.';
    else if (q.length > EVENT_LIMITS.faqQuestionMax) {
      errors[`faqs.${i}.question`] = `Soru en fazla ${EVENT_LIMITS.faqQuestionMax} karakter olabilir.`;
    }
    if (!a) errors[`faqs.${i}.answer`] = 'Yanıt boş olamaz.';
    else if (a.length > EVENT_LIMITS.faqAnswerMax) {
      errors[`faqs.${i}.answer`] = `Yanıt en fazla ${EVENT_LIMITS.faqAnswerMax} karakter olabilir.`;
    }
  });

  return errors;
}

/* ==========================================================================
   Başvuru formu yapılandırması doğrulaması
   ========================================================================== */

export type FacultyDepartmentDraft = {
  uid: string;
  faculty: string;
  departments: Array<{ uid: string; name: string }>;
};

export type CustomFieldDraft = {
  uid: string;
  key: string;
  keyLocked: boolean;
  label: string;
  required: boolean;
  maxLength: string;
};

export type ApplicationConfigDraft = {
  facultiesDepartments: FacultyDepartmentDraft[];
  fieldConfig: Omit<ApplicationFieldConfig, 'customFields'> & {
    customFields: CustomFieldDraft[];
  };
};

export function serializeApplicationConfigDraft(draft: ApplicationConfigDraft): {
  facultiesDepartments: FacultyDepartmentGroup[];
  fieldConfig: ApplicationFieldConfig;
} {
  const customFields: CustomApplicationField[] = draft.fieldConfig.customFields.map((field) => ({
    key: field.key.trim(),
    label: field.label.trim(),
    required: field.required,
    maxLength: Number(field.maxLength),
  }));
  return {
    facultiesDepartments: draft.facultiesDepartments.map((group) => ({
      faculty: group.faculty.trim(),
      departments: group.departments.map((dept) => dept.name.trim()),
    })),
    fieldConfig: {
      githubUrl: {
        enabled: draft.fieldConfig.githubUrl.enabled,
        required: draft.fieldConfig.githubUrl.enabled ? draft.fieldConfig.githubUrl.required : false,
      },
      portfolioUrl: {
        enabled: draft.fieldConfig.portfolioUrl.enabled,
        required: draft.fieldConfig.portfolioUrl.enabled ? draft.fieldConfig.portfolioUrl.required : false,
      },
      experienceSummary: {
        enabled: draft.fieldConfig.experienceSummary.enabled,
        required: draft.fieldConfig.experienceSummary.enabled
          ? draft.fieldConfig.experienceSummary.required
          : false,
      },
      toolsUsed: {
        enabled: draft.fieldConfig.toolsUsed.enabled,
        required: draft.fieldConfig.toolsUsed.enabled ? draft.fieldConfig.toolsUsed.required : false,
      },
      motivation: {
        enabled: draft.fieldConfig.motivation.enabled,
        required: draft.fieldConfig.motivation.enabled ? draft.fieldConfig.motivation.required : false,
      },
      customFields,
    },
  };
}

export function validateApplicationConfigDraft(draft: ApplicationConfigDraft): ValidationErrors {
  const errors: ValidationErrors = {};

  if (draft.facultiesDepartments.length < APPLICATION_CONFIG_LIMITS.facultiesMin) {
    errors.faculties = 'En az bir fakülte veya yüksekokul tanımlanmalıdır.';
  } else if (draft.facultiesDepartments.length > APPLICATION_CONFIG_LIMITS.facultiesMax) {
    errors.faculties = `En fazla ${APPLICATION_CONFIG_LIMITS.facultiesMax} fakülte veya yüksekokul tanımlanabilir.`;
  }

  const seenFaculties = new Set<string>();
  draft.facultiesDepartments.forEach((group, fi) => {
    const faculty = group.faculty.trim();
    if (!faculty) {
      errors[`faculties.${fi}.faculty`] = 'Fakülte adı boş bırakılamaz.';
    } else if (faculty.length > APPLICATION_CONFIG_LIMITS.facultyNameMax) {
      errors[`faculties.${fi}.faculty`] = `Fakülte adı en fazla ${APPLICATION_CONFIG_LIMITS.facultyNameMax} karakter olabilir.`;
    } else {
      const fKey = faculty.toLocaleLowerCase('tr-TR');
      if (seenFaculties.has(fKey)) {
        errors[`faculties.${fi}.faculty`] = `Bu fakülte adı zaten listede var: ${faculty}`;
      }
      seenFaculties.add(fKey);
    }

    if (group.departments.length < APPLICATION_CONFIG_LIMITS.departmentsMin) {
      errors[`faculties.${fi}.departments`] = 'Her fakülte için en az bir bölüm tanımlanmalıdır.';
    } else if (group.departments.length > APPLICATION_CONFIG_LIMITS.departmentsMax) {
      errors[`faculties.${fi}.departments`] = `En fazla ${APPLICATION_CONFIG_LIMITS.departmentsMax} bölüm eklenebilir.`;
    }

    const seenDepts = new Set<string>();
    group.departments.forEach((dept, di) => {
      const name = dept.name.trim();
      if (!name) {
        errors[`faculties.${fi}.departments.${di}`] = 'Bölüm adı boş bırakılamaz.';
      } else if (name.length > APPLICATION_CONFIG_LIMITS.departmentNameMax) {
        errors[`faculties.${fi}.departments.${di}`] = `Bölüm adı en fazla ${APPLICATION_CONFIG_LIMITS.departmentNameMax} karakter olabilir.`;
      } else {
        const dKey = name.toLocaleLowerCase('tr-TR');
        if (seenDepts.has(dKey)) {
          errors[`faculties.${fi}.departments.${di}`] = `Bu bölüm adı aynı fakültede yineleniyor: ${name}`;
        }
        seenDepts.add(dKey);
      }
    });
  });

  if (draft.fieldConfig.customFields.length > APPLICATION_CONFIG_LIMITS.customFieldsMax) {
    errors.customFields = `En fazla ${APPLICATION_CONFIG_LIMITS.customFieldsMax} özel alan eklenebilir.`;
  }

  const seenKeys = new Set<string>();
  draft.fieldConfig.customFields.forEach((field, ci) => {
    const key = field.key.trim();
    if (!key) {
      errors[`customFields.${ci}.key`] = 'Alan anahtarı boş bırakılamaz.';
    } else if (!CUSTOM_FIELD_KEY_PATTERN.test(key)) {
      errors[`customFields.${ci}.key`] =
        'Anahtar küçük harfle başlamalı, 2–32 karakter olmalı ve yalnızca a-z, 0-9, alt çizgi (_) içermelidir.';
    } else if (seenKeys.has(key)) {
      errors[`customFields.${ci}.key`] = `Bu anahtar zaten kullanılıyor: ${key}`;
    } else {
      seenKeys.add(key);
    }

    const label = field.label.trim();
    if (!label) {
      errors[`customFields.${ci}.label`] = 'Alan etiketi boş bırakılamaz.';
    } else if (label.length > APPLICATION_CONFIG_LIMITS.customLabelMax) {
      errors[`customFields.${ci}.label`] = `Alan etiketi en fazla ${APPLICATION_CONFIG_LIMITS.customLabelMax} karakter olabilir.`;
    }

    const maxLen = field.maxLength.trim() === '' ? Number.NaN : Number(field.maxLength);
    if (
      !Number.isInteger(maxLen) ||
      maxLen < APPLICATION_CONFIG_LIMITS.customMaxLengthMin ||
      maxLen > APPLICATION_CONFIG_LIMITS.customMaxLengthMax
    ) {
      errors[`customFields.${ci}.maxLength`] = `Azami karakter sayısı ${APPLICATION_CONFIG_LIMITS.customMaxLengthMin} ile ${APPLICATION_CONFIG_LIMITS.customMaxLengthMax} arasında tam sayı olmalıdır.`;
    }
  });

  return errors;
}
