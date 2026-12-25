import { istanbulDay } from '@/lib/applications/istanbul-day.mjs';
import { createHash, randomBytes } from 'node:crypto';
import { AppError } from '@/lib/errors/app-error';
import type { GameJamEvent } from '@/lib/events/event';
import {
  BAUN_MAILBOX_CHANNELS,
  DOCUMENT_KINDS,
  STUDENT_CERTIFICATE_MAX_BYTES,
  TRANSCRIPT_MAX_BYTES,
  type ApplicationFieldConfig,
  type ApplicationInput,
  type BaunMailboxChannel,
  type CustomApplicationField,
  type DocumentKind,
  type EventApplicationConfig,
  type FacultyDepartmentGroup,
  type OptionalFieldToggle,
} from '@/lib/applications/types';

const OGR_BALIKESIR_PATTERN = /^[a-z0-9._%+-]+@ogr\.balikesir\.edu\.tr$/;
const BAUN_STUDENT_PATTERN = /^[a-z0-9._%+-]+@baun\.edu\.tr$/;
const STUDENT_NUMBER_PATTERN = /^[A-Za-z0-9_-]{4,32}$/;
const PHONE_PATTERN = /^[0-9+\-()\s]{7,25}$/;
const CUSTOM_FIELD_KEY_PATTERN = /^[a-z][a-z0-9_]{1,31}$/;

function asObject(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new AppError('VALIDATION_ERROR', `${label} geçerli bir nesne olmalıdır.`);
  }
  return value as Record<string, unknown>;
}

function readTrimmedString(value: unknown, label: string, maxLength: number, required = true): string {
  if (value === undefined || value === null) {
    if (required) {
      throw new AppError('VALIDATION_ERROR', `${label} zorunludur.`);
    }
    return '';
  }
  if (typeof value !== 'string') {
    throw new AppError('VALIDATION_ERROR', `${label} metin olmalıdır.`);
  }
  const trimmed = value.trim();
  if (required && !trimmed) {
    throw new AppError('VALIDATION_ERROR', `${label} boş bırakılamaz.`);
  }
  if (trimmed.length > maxLength) {
    throw new AppError('VALIDATION_ERROR', `${label} en fazla ${maxLength} karakter olabilir.`);
  }
  return trimmed;
}

function readOptionalHttpsUrl(value: unknown, label: string, required: boolean): string {
  const urlText = readTrimmedString(value, label, 300, required);
  if (!urlText) return '';
  let parsed: URL;
  try {
    parsed = new URL(urlText);
  } catch {
    throw new AppError('VALIDATION_ERROR', `${label} geçerli bir HTTPS adresi olmalıdır.`);
  }
  if (parsed.protocol !== 'https:') {
    throw new AppError('VALIDATION_ERROR', `${label} yalnızca https:// bağlantısı kabul eder.`);
  }
  return parsed.toString();
}

export function classifyBaunEmail(rawEmail: unknown): {
  normalizedEmail: string;
  channel: BaunMailboxChannel;
} {
  const normalizedEmail = readTrimmedString(rawEmail, 'BAÜN e-posta adresi', 160, true).toLowerCase();

  if (OGR_BALIKESIR_PATTERN.test(normalizedEmail)) {
    return {
      normalizedEmail,
      channel: 'baun_outlook',
    };
  }

  if (BAUN_STUDENT_PATTERN.test(normalizedEmail)) {
    return {
      normalizedEmail,
      channel: 'baun_student_mail',
    };
  }

  throw new AppError(
    'VALIDATION_ERROR',
    `Yalnız ${BAUN_MAILBOX_CHANNELS.baun_outlook.domain} (Outlook) veya ${BAUN_MAILBOX_CHANNELS.baun_student_mail.domain} (BAÜN Öğrenci Mail) adresleri kabul edilir.`,
  );
}

export function isWithinRegistrationWindow(
  event: Pick<GameJamEvent, 'status' | 'registrationOpenDate' | 'registrationCloseDate'>,
  now: Date = new Date(),
): boolean {
  if (event.status !== 'published') {
    return false;
  }
  const todayIstanbul = istanbulDay(now);
  if (event.registrationOpenDate && todayIstanbul < event.registrationOpenDate) {
    return false;
  }
  if (event.registrationCloseDate && todayIstanbul > event.registrationCloseDate) {
    return false;
  }
  return true;
}

export function assertWithinRegistrationWindow(
  event: Pick<GameJamEvent, 'status' | 'registrationOpenDate' | 'registrationCloseDate'>,
  now: Date = new Date(),
): void {
  if (event.status !== 'published') {
    throw new AppError('VALIDATION_ERROR', 'Bu etkinlik şu anda başvuruya açık değildir.');
  }
  const todayIstanbul = istanbulDay(now);
  if (event.registrationOpenDate && todayIstanbul < event.registrationOpenDate) {
    throw new AppError('VALIDATION_ERROR', 'Etkinlik başvuru dönemi henüz başlamamıştır.');
  }
  if (event.registrationCloseDate && todayIstanbul > event.registrationCloseDate) {
    throw new AppError('VALIDATION_ERROR', 'Etkinlik başvuru süresi sona ermiştir.');
  }
}

function validateOptionalFieldToggle(raw: unknown, label: string): OptionalFieldToggle {
  const obj = asObject(raw, label);
  if (typeof obj.enabled !== 'boolean' || typeof obj.required !== 'boolean') {
    throw new AppError('VALIDATION_ERROR', `${label} için enabled ve required boolean olmalıdır.`);
  }
  return {
    enabled: obj.enabled,
    required: obj.enabled ? obj.required : false,
  };
}

export function validateEventApplicationConfigInput(raw: unknown): {
  facultiesDepartments: FacultyDepartmentGroup[];
  fieldConfig: ApplicationFieldConfig;
} {
  const input = asObject(raw, 'Başvuru formu yapılandırması');

  if (!Array.isArray(input.facultiesDepartments) || input.facultiesDepartments.length === 0) {
    throw new AppError('VALIDATION_ERROR', 'En az bir fakülte/yüksekokul tanımlanmalıdır.');
  }
  if (input.facultiesDepartments.length > 40) {
    throw new AppError('VALIDATION_ERROR', 'En fazla 40 fakülte/yüksekokul tanımlanabilir.');
  }

  const seenFaculties = new Set<string>();
  const facultiesDepartments: FacultyDepartmentGroup[] = input.facultiesDepartments.map((entry, idx) => {
    const obj = asObject(entry, `Fakülte #${idx + 1}`);
    const faculty = readTrimmedString(obj.faculty, `Fakülte adı #${idx + 1}`, 120, true);
    const facultyKey = faculty.toLocaleLowerCase('tr-TR');
    if (seenFaculties.has(facultyKey)) {
      throw new AppError('VALIDATION_ERROR', `Fakülte adı yineleniyor: ${faculty}`);
    }
    seenFaculties.add(facultyKey);

    if (!Array.isArray(obj.departments) || obj.departments.length === 0) {
      throw new AppError('VALIDATION_ERROR', `${faculty} için en az bir bölüm tanımlanmalıdır.`);
    }
    if (obj.departments.length > 50) {
      throw new AppError('VALIDATION_ERROR', `${faculty} en fazla 50 bölüm içerebilir.`);
    }

    const seenDepts = new Set<string>();
    const departments = obj.departments.map((dept, deptIdx) => {
      const name = readTrimmedString(dept, `${faculty} bölüm #${deptIdx + 1}`, 120, true);
      const deptKey = name.toLocaleLowerCase('tr-TR');
      if (seenDepts.has(deptKey)) {
        throw new AppError('VALIDATION_ERROR', `${faculty} altında yinelenen bölüm: ${name}`);
      }
      seenDepts.add(deptKey);
      return name;
    });

    return { faculty, departments };
  });

  const rawFieldConfig = asObject(input.fieldConfig, 'Alan yapılandırması');
  const rawCustomFields = rawFieldConfig.customFields ?? [];
  if (!Array.isArray(rawCustomFields) || rawCustomFields.length > 12) {
    throw new AppError('VALIDATION_ERROR', 'Özel alanlar en fazla 12 öğeli bir liste olmalıdır.');
  }

  const seenCustomKeys = new Set<string>();
  const customFields: CustomApplicationField[] = rawCustomFields.map((item, idx) => {
    const obj = asObject(item, `Özel alan #${idx + 1}`);
    const key = readTrimmedString(obj.key, `Özel alan anahtarı #${idx + 1}`, 32, true);
    if (!CUSTOM_FIELD_KEY_PATTERN.test(key)) {
      throw new AppError(
        'VALIDATION_ERROR',
        `Özel alan anahtarı küçük harfle başlamalı ve yalnızca [a-z0-9_] içermelidir: ${key}`,
      );
    }
    if (seenCustomKeys.has(key)) {
      throw new AppError('VALIDATION_ERROR', `Özel alan anahtarı yineleniyor: ${key}`);
    }
    seenCustomKeys.add(key);
    const label = readTrimmedString(obj.label, `Özel alan etiketi #${idx + 1}`, 100, true);
    if (typeof obj.required !== 'boolean') {
      throw new AppError('VALIDATION_ERROR', `${label} zorunluluk değeri boolean olmalıdır.`);
    }
    const maxLength = Number(obj.maxLength ?? 500);
    if (!Number.isInteger(maxLength) || maxLength < 10 || maxLength > 2000) {
      throw new AppError('VALIDATION_ERROR', `${label} azami uzunluğu 10–2000 aralığında olmalıdır.`);
    }
    return { key, label, required: obj.required, maxLength };
  });

  const fieldConfig: ApplicationFieldConfig = {
    githubUrl: validateOptionalFieldToggle(rawFieldConfig.githubUrl, 'GitHub alanı'),
    portfolioUrl: validateOptionalFieldToggle(rawFieldConfig.portfolioUrl, 'Portfolyo alanı'),
    experienceSummary: validateOptionalFieldToggle(rawFieldConfig.experienceSummary, 'Deneyim alanı'),
    toolsUsed: validateOptionalFieldToggle(rawFieldConfig.toolsUsed, 'Araçlar alanı'),
    motivation: validateOptionalFieldToggle(rawFieldConfig.motivation, 'Motivasyon alanı'),
    customFields,
  };

  return { facultiesDepartments, fieldConfig };
}

export function validateApplicationInput(
  raw: unknown,
  event: GameJamEvent,
  config: EventApplicationConfig,
): { input: ApplicationInput; mailboxChannel: BaunMailboxChannel } {
  const body = asObject(raw, 'Başvuru formu');

  const fullName = readTrimmedString(body.fullName, 'Ad-soyad', 120, true);
  const studentNumber = readTrimmedString(body.studentNumber, 'Öğrenci numarası', 32, true);
  if (!STUDENT_NUMBER_PATTERN.test(studentNumber)) {
    throw new AppError(
      'VALIDATION_ERROR',
      'Öğrenci numarası 4–32 karakter uzunluğunda harf, rakam, tire veya alt çizgi içermelidir.',
    );
  }

  const phone = readTrimmedString(body.phone, 'Telefon numarası', 25, true);
  if (!PHONE_PATTERN.test(phone)) {
    throw new AppError('VALIDATION_ERROR', 'Geçerli bir telefon numarası girilmelidir.');
  }

  const { normalizedEmail, channel: mailboxChannel } = classifyBaunEmail(body.universityEmail);

  const faculty = readTrimmedString(body.faculty, 'Fakülte/Yüksekokul', 120, true);
  const department = readTrimmedString(body.department, 'Bölüm', 120, true);

  const matchingFaculty = config.facultiesDepartments.find((entry) => entry.faculty === faculty);
  if (!matchingFaculty) {
    throw new AppError('VALIDATION_ERROR', 'Seçilen fakülte/yüksekokul etkinlik listesinde bulunmuyor.');
  }
  if (!matchingFaculty.departments.includes(department)) {
    throw new AppError('VALIDATION_ERROR', 'Seçilen bölüm ilgili fakülte listesinde bulunmuyor.');
  }

  const numericValue = (value: unknown): number =>
    typeof value === 'number' ? value :
    typeof value === 'string' && /^\d+(?:[.,]\d+)?$/.test(value.trim())
      ? Number(value.trim().replace(',', '.')) : NaN;
  const classYear = numericValue(body.classYear);
  if (!Number.isInteger(classYear) || classYear < 0 || classYear > 6) {
    throw new AppError('VALIDATION_ERROR', 'Sınıf bilgisi 0 (Hazırlık) ile 6 arasında tam sayı olmalıdır.');
  }

  const rawGpa = numericValue(body.gpa);
  if (!Number.isFinite(rawGpa) || rawGpa < 0 || rawGpa > 4) {
    throw new AppError('VALIDATION_ERROR', 'GNO değeri 0.00 ile 4.00 arasında olmalıdır.');
  }
  const gpa = Math.round(rawGpa * 100) / 100;

  const category = readTrimmedString(body.category, 'Kategori', 80, true);
  const configuredCategories = event.settings.categories.map((entry) => entry.name);
  if (configuredCategories.length > 0 && !configuredCategories.includes(category)) {
    throw new AppError('VALIDATION_ERROR', 'Seçilen kategori etkinlik kategorileri arasında bulunmuyor.');
  }

  const fc = config.fieldConfig;
  const githubUrl = fc.githubUrl.enabled
    ? readOptionalHttpsUrl(body.githubUrl, 'GitHub bağlantısı', fc.githubUrl.required)
    : '';
  const portfolioUrl = fc.portfolioUrl.enabled
    ? readOptionalHttpsUrl(body.portfolioUrl, 'Portfolyo bağlantısı', fc.portfolioUrl.required)
    : '';
  const experienceSummary = fc.experienceSummary.enabled
    ? readTrimmedString(body.experienceSummary, 'Deneyim', 2000, fc.experienceSummary.required)
    : '';
  const toolsUsed = fc.toolsUsed.enabled
    ? readTrimmedString(body.toolsUsed, 'Kullanılan araçlar', 1000, fc.toolsUsed.required)
    : '';
  const motivation = fc.motivation.enabled
    ? readTrimmedString(body.motivation, 'Motivasyon', 2000, fc.motivation.required)
    : '';

  const rawCustomAnswers =
    body.customAnswers === undefined || body.customAnswers === null
      ? {}
      : asObject(body.customAnswers, 'Ek alan yanıtları');
  const customAnswers: Record<string, string> = {};
  for (const field of fc.customFields) {
    customAnswers[field.key] = readTrimmedString(
      rawCustomAnswers[field.key],
      field.label,
      field.maxLength,
      field.required,
    );
  }

  return {
    input: {
      fullName,
      studentNumber,
      phone,
      universityEmail: normalizedEmail,
      faculty,
      department,
      classYear,
      gpa,
      category,
      githubUrl,
      portfolioUrl,
      experienceSummary,
      toolsUsed,
      motivation,
      customAnswers,
    },
    mailboxChannel,
  };
}

export function isDocumentKind(value: string): value is DocumentKind {
  return (DOCUMENT_KINDS as readonly string[]).includes(value);
}

export function getDocumentMaxBytes(kind: DocumentKind): number {
  return kind === 'transcript' ? TRANSCRIPT_MAX_BYTES : STUDENT_CERTIFICATE_MAX_BYTES;
}

export function sanitizeDisplayFilename(rawName: string): string {
  const base = rawName.replaceAll('\\', '/').split('/').pop() ?? '';
  const cleaned = base.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  if (!cleaned || cleaned.length > 180) {
    throw new AppError('VALIDATION_ERROR', 'Geçerli bir PDF dosya adı gereklidir.');
  }
  if (!cleaned.toLowerCase().endsWith('.pdf')) {
    throw new AppError('VALIDATION_ERROR', 'Yalnızca .pdf uzantılı belgeler kabul edilir.');
  }
  return cleaned;
}

export function validatePdfUpload(input: {
  kind: DocumentKind;
  originalFilename: string;
  declaredMimeType: string;
  buffer: Buffer;
}): {
  originalFilename: string;
  safeStorageName: string;
  declaredMimeType: 'application/pdf';
  detectedMimeType: 'application/pdf';
  byteSize: number;
  sha256: string;
} {
  const originalFilename = sanitizeDisplayFilename(input.originalFilename);
  const declaredMime = input.declaredMimeType.trim().toLowerCase().split(';')[0] ?? '';
  if (declaredMime !== 'application/pdf') {
    throw new AppError('VALIDATION_ERROR', 'Yalnızca application/pdf MIME türü kabul edilir.');
  }

  const byteSize = input.buffer.byteLength;
  if (byteSize <= 0) {
    throw new AppError('VALIDATION_ERROR', 'Boş dosya yüklenemez.');
  }

  const maxBytes = getDocumentMaxBytes(input.kind);
  if (byteSize > maxBytes) {
    const maxMb = Math.round(maxBytes / (1024 * 1024));
    throw new AppError(
      'VALIDATION_ERROR',
      `${input.kind === 'transcript' ? 'Transkript' : 'Öğrenci belgesi'} boyutu en fazla ${maxMb} MB olabilir.`,
    );
  }

  // Content verification: PDF magic header (%PDF-1.x or %PDF-2.x) and %%EOF trailer
  const header = input.buffer.subarray(0, 8).toString('ascii');
  if (!/^%PDF-[12]\.\d/.test(header)) {
    throw new AppError('VALIDATION_ERROR', 'Dosya içeriği geçerli bir PDF başlığı (%PDF-) taşımıyor.');
  }

  const tailWindow = input.buffer.subarray(Math.max(0, byteSize - 2048)).toString('latin1');
  if (!tailWindow.includes('%%EOF')) {
    throw new AppError('VALIDATION_ERROR', 'Dosya içeriği geçerli bir PDF sonlandırma imzası (%%EOF) taşımıyor.');
  }

  const sha256 = createHash('sha256').update(input.buffer).digest('hex');
  const safeStorageName = `${randomBytes(16).toString('hex')}.pdf`;

  return {
    originalFilename,
    safeStorageName,
    declaredMimeType: 'application/pdf',
    detectedMimeType: 'application/pdf',
    byteSize,
    sha256,
  };
}

export function hashVerificationToken(rawToken: string): string {
  return createHash('sha256').update(rawToken).digest('hex');
}

export function generateVerificationToken(): { rawToken: string; tokenHash: string } {
  const rawToken = randomBytes(24).toString('hex');
  return {
    rawToken,
    tokenHash: hashVerificationToken(rawToken),
  };
}

/** PostgreSQL bigint identifiers are positive decimal integers. */
export function isDatabaseId(value: unknown): value is string {
  return typeof value === 'string' && /^[1-9]\d{0,18}$/.test(value) && (value.length < 19 || value <= '9223372036854775807');
}
