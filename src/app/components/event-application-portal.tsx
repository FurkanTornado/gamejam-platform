'use client';

import { useRef, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import {
  BAUN_MAILBOX_CHANNELS,
  type ApplicationDetailView,
  type EventApplicationConfig,
} from '@/lib/applications/types';
import { ApplicantDocuments } from '@/app/components/applicant-documents';
import { ApplicantEmailVerification } from '@/app/components/applicant-email-verification';
import { ApplicantNotifications } from '@/app/components/applicant-notifications';
import { ApplicantStatusSummary } from '@/app/components/applicant-status-summary';
import { getApplicationStatusMeta } from '@/app/components/applicant-labels';
import styles from '@/app/components/applicant.module.css';

type Props = {
  eventSlug: string;
  eventName: string;
  categories: string[];
  config: EventApplicationConfig;
  initialDetail: ApplicationDetailView | null;
  registrationOpen: boolean;
  registrationClosedReason?: string;
  initialVerifyToken?: string;
};

type FieldErrorMap = Record<string, string>;

const OGR_EMAIL_RE = /^[a-z0-9._%+-]+@ogr\.balikesir\.edu\.tr$/i;
const BAUN_EMAIL_RE = /^[a-z0-9._%+-]+@baun\.edu\.tr$/i;
const STUDENT_NUMBER_RE = /^[A-Za-z0-9_-]{4,32}$/;
const PHONE_RE = /^[0-9+\-()\s]{7,25}$/;

function parseLocalizedNumber(raw: string): number {
  const trimmed = raw.trim();
  if (!/^\d+(?:[.,]\d+)?$/.test(trimmed)) return NaN;
  return Number(trimmed.replace(',', '.'));
}

function isHttpsUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function fieldDomId(key: string): string {
  return `field-${key}`;
}

function guessServerErrorField(message: string): string | null {
  const lower = message.toLocaleLowerCase('tr-TR');
  if (lower.includes('ad-soyad')) return 'fullName';
  if (lower.includes('öğrenci numarası')) return 'studentNumber';
  if (lower.includes('telefon')) return 'phone';
  if (lower.includes('e-posta') || lower.includes('@ogr.') || lower.includes('@baun.')) return 'universityEmail';
  if (lower.includes('fakülte')) return 'faculty';
  if (lower.includes('bölüm')) return 'department';
  if (lower.includes('sınıf')) return 'classYear';
  if (lower.includes('gno')) return 'gpa';
  if (lower.includes('kategori')) return 'category';
  if (lower.includes('github')) return 'githubUrl';
  if (lower.includes('portfolyo')) return 'portfolioUrl';
  if (lower.includes('deneyim')) return 'experienceSummary';
  if (lower.includes('araç')) return 'toolsUsed';
  if (lower.includes('motivasyon')) return 'motivation';
  return null;
}

export function EventApplicationPortal({
  eventSlug,
  eventName,
  categories,
  config,
  initialDetail,
  registrationOpen,
  registrationClosedReason,
  initialVerifyToken = '',
}: Props) {
  const router = useRouter();
  const [detail, setDetail] = useState<ApplicationDetailView | null>(initialDetail);
  const existing = detail?.application ?? null;

  const initialFaculty = existing?.faculty ?? config.facultiesDepartments[0]?.faculty ?? '';
  const initialDeptList =
    config.facultiesDepartments.find((entry) => entry.faculty === initialFaculty)?.departments ?? [];

  const [fullName, setFullName] = useState(existing?.fullName ?? '');
  const [studentNumber, setStudentNumber] = useState(existing?.studentNumber ?? '');
  const [phone, setPhone] = useState(existing?.phone ?? '');
  const [universityEmail, setUniversityEmail] = useState(existing?.universityEmail ?? '');
  const [faculty, setFaculty] = useState(initialFaculty);
  const [department, setDepartment] = useState(existing?.department ?? initialDeptList[0] ?? '');
  const [classYear, setClassYear] = useState(String(existing?.classYear ?? 2));
  const [gpa, setGpa] = useState(existing ? existing.gpa.toFixed(2) : '3.00');
  const [category, setCategory] = useState(existing?.category ?? categories[0] ?? 'Genel');
  const [githubUrl, setGithubUrl] = useState(existing?.githubUrl ?? '');
  const [portfolioUrl, setPortfolioUrl] = useState(existing?.portfolioUrl ?? '');
  const [experienceSummary, setExperienceSummary] = useState(existing?.experienceSummary ?? '');
  const [toolsUsed, setToolsUsed] = useState(existing?.toolsUsed ?? '');
  const [motivation, setMotivation] = useState(existing?.motivation ?? '');
  const [customAnswers, setCustomAnswers] = useState<Record<string, string>>(
    existing?.customAnswers ?? {},
  );

  const [fieldErrors, setFieldErrors] = useState<FieldErrorMap>({});
  const [formErrorMessage, setFormErrorMessage] = useState('');
  const [statusMessage, setStatusMessage] = useState('');
  const [busy, setBusy] = useState(false);

  const fieldRefs = useRef<Record<string, HTMLElement | null>>({});

  const selectedFacultyObj = config.facultiesDepartments.find((entry) => entry.faculty === faculty);
  const availableDepartments = selectedFacultyObj?.departments ?? [];

  const hasExtraFields =
    config.fieldConfig.githubUrl.enabled ||
    config.fieldConfig.portfolioUrl.enabled ||
    config.fieldConfig.experienceSummary.enabled ||
    config.fieldConfig.toolsUsed.enabled ||
    config.fieldConfig.motivation.enabled ||
    config.fieldConfig.customFields.length > 0;

  const canEditForm = registrationOpen && (!detail || detail.editable);

  function setRef(key: string) {
    return (el: HTMLElement | null) => {
      fieldRefs.current[key] = el;
    };
  }

  function clearFieldError(key: string) {
    setFieldErrors((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }

  function focusField(key: string) {
    const el = fieldRefs.current[key];
    if (!el) return;
    el.focus();
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  function handleFacultyChange(nextFaculty: string) {
    setFaculty(nextFaculty);
    clearFieldError('faculty');
    const nextDepts =
      config.facultiesDepartments.find((entry) => entry.faculty === nextFaculty)?.departments ?? [];
    setDepartment((prev) => (nextDepts.includes(prev) ? prev : nextDepts[0] ?? ''));
    clearFieldError('department');
  }

  function validateForm(): { errors: FieldErrorMap; order: string[] } {
    const errors: FieldErrorMap = {};
    const order: string[] = [];
    const add = (key: string, msg: string) => {
      errors[key] = msg;
      order.push(key);
    };

    const nameTrim = fullName.trim();
    if (!nameTrim) add('fullName', 'Ad-soyad zorunludur.');
    else if (nameTrim.length > 120) add('fullName', 'Ad-soyad en fazla 120 karakter olabilir.');

    const snTrim = studentNumber.trim();
    if (!snTrim) add('studentNumber', 'Öğrenci numarası zorunludur.');
    else if (!STUDENT_NUMBER_RE.test(snTrim)) {
      add(
        'studentNumber',
        'Öğrenci numarası 4–32 karakter uzunluğunda harf, rakam, tire veya alt çizgi içermelidir.',
      );
    }

    const phoneTrim = phone.trim();
    if (!phoneTrim) add('phone', 'Telefon numarası zorunludur.');
    else if (!PHONE_RE.test(phoneTrim)) add('phone', 'Geçerli bir telefon numarası girin.');

    const emailTrim = universityEmail.trim().toLowerCase();
    if (!emailTrim) add('universityEmail', 'Üniversite e-posta adresi zorunludur.');
    else if (!OGR_EMAIL_RE.test(emailTrim) && !BAUN_EMAIL_RE.test(emailTrim)) {
      add(
        'universityEmail',
        'Yalnız @ogr.balikesir.edu.tr veya @baun.edu.tr uzantılı adresler kabul edilir.',
      );
    }

    if (!faculty.trim()) add('faculty', 'Fakülte / yüksekokul seçimi zorunludur.');
    if (!department.trim()) add('department', 'Bölüm seçimi zorunludur.');

    const parsedYear = parseLocalizedNumber(classYear);
    if (!Number.isInteger(parsedYear) || parsedYear < 0 || parsedYear > 6) {
      add('classYear', 'Sınıf bilgisi 0 (Hazırlık) ile 6 arasında tam sayı olmalıdır.');
    }

    const parsedGpa = parseLocalizedNumber(gpa);
    if (!Number.isFinite(parsedGpa) || parsedGpa < 0 || parsedGpa > 4) {
      add('gpa', 'GNO değeri 0.00 ile 4.00 arasında olmalıdır.');
    }

    if (!category.trim()) add('category', 'Kategori seçimi zorunludur.');

    const fc = config.fieldConfig;
    if (fc.githubUrl.enabled) {
      const val = githubUrl.trim();
      if (fc.githubUrl.required && !val) add('githubUrl', 'GitHub bağlantısı zorunludur.');
      else if (val && !isHttpsUrl(val)) {
        add('githubUrl', 'GitHub bağlantısı https:// ile başlayan geçerli bir adres olmalıdır.');
      }
    }
    if (fc.portfolioUrl.enabled) {
      const val = portfolioUrl.trim();
      if (fc.portfolioUrl.required && !val) add('portfolioUrl', 'Portfolyo bağlantısı zorunludur.');
      else if (val && !isHttpsUrl(val)) {
        add('portfolioUrl', 'Portfolyo bağlantısı https:// ile başlayan geçerli bir adres olmalıdır.');
      }
    }
    if (fc.experienceSummary.enabled) {
      const val = experienceSummary.trim();
      if (fc.experienceSummary.required && !val) add('experienceSummary', 'Deneyim alanı zorunludur.');
      else if (val.length > 2000) add('experienceSummary', 'Deneyim en fazla 2000 karakter olabilir.');
    }
    if (fc.toolsUsed.enabled) {
      const val = toolsUsed.trim();
      if (fc.toolsUsed.required && !val) add('toolsUsed', 'Kullanılan araçlar alanı zorunludur.');
      else if (val.length > 1000) add('toolsUsed', 'Kullanılan araçlar en fazla 1000 karakter olabilir.');
    }
    if (fc.motivation.enabled) {
      const val = motivation.trim();
      if (fc.motivation.required && !val) add('motivation', 'Motivasyon alanı zorunludur.');
      else if (val.length > 2000) add('motivation', 'Motivasyon en fazla 2000 karakter olabilir.');
    }

    for (const field of fc.customFields) {
      const key = `custom:${field.key}`;
      const val = (customAnswers[field.key] ?? '').trim();
      if (field.required && !val) add(key, `${field.label} alanı zorunludur.`);
      else if (val.length > field.maxLength) {
        add(key, `${field.label} en fazla ${field.maxLength} karakter olabilir.`);
      }
    }

    return { errors, order };
  }

  // Only updates detail state; never resets form fields typed by the user.
  async function refreshOwnApplication() {
    const response = await fetch(`/api/events/${encodeURIComponent(eventSlug)}/applications/me`, {
      cache: 'no-store',
    });
    if (response.ok) {
      const payload = (await response.json()) as { detail: ApplicationDetailView | null };
      setDetail(payload.detail);
    }
  }

  async function handleSubmitApplication(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStatusMessage('');
    setFormErrorMessage('');

    const { errors, order } = validateForm();
    if (order.length > 0) {
      setFieldErrors(errors);
      setFormErrorMessage('Lütfen işaretli alanları kontrol edip düzeltin.');
      requestAnimationFrame(() => focusField(order[0]));
      return;
    }

    setFieldErrors({});
    setBusy(true);

    try {
      const method = existing ? 'PATCH' : 'POST';
      const response = await fetch(`/api/events/${encodeURIComponent(eventSlug)}/applications/me`, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fullName,
          studentNumber,
          phone,
          universityEmail,
          faculty,
          department,
          classYear: parseLocalizedNumber(classYear),
          gpa: parseLocalizedNumber(gpa),
          category,
          githubUrl,
          portfolioUrl,
          experienceSummary,
          toolsUsed,
          motivation,
          customAnswers,
        }),
      });
      const payload = (await response.json()) as {
        detail?: ApplicationDetailView;
        error?: { message?: string };
      };
      if (!response.ok || !payload.detail) {
        const msg = payload.error?.message ?? 'Başvuru kaydedilemedi. Lütfen tekrar deneyin.';
        const guessedKey = guessServerErrorField(msg);
        setFormErrorMessage(msg);
        if (guessedKey) {
          setFieldErrors({ [guessedKey]: msg });
          requestAnimationFrame(() => focusField(guessedKey));
        }
        return;
      }
      setDetail(payload.detail);
      setStatusMessage(
        existing
          ? 'Başvurunuz güncellendi.'
          : 'Başvurunuz kaydedildi. E-posta doğrulama kaydı oluşturuldu; şimdi doğrulama ve belge yükleme adımlarını tamamlayabilirsiniz.',
      );
      router.refresh();
    } catch {
      setFormErrorMessage('Başvuru isteği tamamlanamadı. Bağlantınızı kontrol edip tekrar deneyin.');
    } finally {
      setBusy(false);
    }
  }

  const errorEntries = Object.entries(fieldErrors);

  return (
    <div className={styles.stack}>
      {!registrationOpen && (
        <div className={`${styles.notice} ${styles.notice_pending}`} role="status">
          <p className={styles.noticeTitle}>Başvuru dönemi şu anda kapalı</p>
          <p className={styles.noticeText}>
            {registrationClosedReason ??
              'Yeni başvuru oluşturma, düzenleme ve belge değiştirme işlemleri şu anda yapılamaz. Mevcut başvuru durumunuzu aşağıdan takip edebilirsiniz.'}
          </p>
        </div>
      )}

      {statusMessage && (
        <div className={`${styles.notice} ${styles.notice_success}`} role="status">
          <p className={styles.noticeText}>{statusMessage}</p>
        </div>
      )}

      <ApplicantStatusSummary
        eventSlug={eventSlug}
        detail={detail}
        registrationOpen={registrationOpen}
      />

      {detail && !detail.editable && registrationOpen && (
        <section className={styles.card} aria-labelledby="duzenleme-kapali-baslik">
          <h2 id="duzenleme-kapali-baslik" className={styles.cardTitle}>
            Başvuru Düzenlemeye Kapalı
          </h2>
          <p className={styles.cardSubtitle}>
            Başvurunuz şu anda{' '}
            <strong>{getApplicationStatusMeta(detail.application.applicationStatus).label}</strong>{' '}
            aşamasındadır; bu nedenle form bilgileri değiştirilemez.
          </p>
        </section>
      )}

      {(!detail || detail.editable) && (
        <section
          id="basvuru-formu"
          className={styles.card}
          aria-labelledby="basvuru-formu-baslik"
        >
          <div className={styles.cardHeader}>
            <div>
              <h2 id="basvuru-formu-baslik" className={styles.cardTitle}>
                {existing ? `${eventName} Başvuru Formu — Düzenle` : `${eventName} Başvuru Formu`}
              </h2>
              <p className={styles.cardSubtitle}>
                Bilgilerinizi eksiksiz doldurun. Hata oluşursa yazdığınız hiçbir bilgi silinmez.
              </p>
            </div>
          </div>

          <p className={styles.requiredNote}>
            <span className={styles.requiredMark} aria-hidden="true">
              *
            </span>{' '}
            işaretli alanlar zorunludur.
          </p>

          {(formErrorMessage || errorEntries.length > 0) && (
            <div className={styles.errorSummary} role="alert" aria-live="assertive">
              <p className={styles.errorSummaryTitle}>
                {formErrorMessage || 'Formda düzeltilmesi gereken alanlar var.'}
              </p>
              {errorEntries.length > 0 && (
                <ul className={styles.errorSummaryList}>
                  {errorEntries.map(([key, msg]) => (
                    <li key={key}>
                      <a
                        className={styles.errorSummaryLink}
                        href={`#${fieldDomId(key)}`}
                        onClick={(e) => {
                          e.preventDefault();
                          focusField(key);
                        }}
                      >
                        {msg}
                      </a>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          <form className={styles.form} onSubmit={handleSubmitApplication} noValidate>
            <fieldset className={styles.fieldset}>
              <legend className={styles.legend}>Kişisel ve İletişim Bilgileri</legend>
              <div className={styles.fieldsetGrid}>
                <div className={styles.field}>
                  <label className={styles.label} htmlFor={fieldDomId('fullName')}>
                    Ad-Soyad
                    <span className={styles.requiredMark} aria-hidden="true">
                      *
                    </span>
                  </label>
                  <input
                    ref={setRef('fullName')}
                    id={fieldDomId('fullName')}
                    className={`${styles.control}${fieldErrors.fullName ? ` ${styles.controlInvalid}` : ''}`}
                    value={fullName}
                    onChange={(e) => {
                      setFullName(e.target.value);
                      clearFieldError('fullName');
                    }}
                    autoComplete="name"
                    aria-required="true"
                    aria-invalid={Boolean(fieldErrors.fullName)}
                    aria-describedby={fieldErrors.fullName ? `${fieldDomId('fullName')}-err` : undefined}
                    disabled={!canEditForm || busy}
                  />
                  {fieldErrors.fullName && (
                    <p id={`${fieldDomId('fullName')}-err`} className={styles.fieldError}>
                      {fieldErrors.fullName}
                    </p>
                  )}
                </div>

                <div className={styles.field}>
                  <label className={styles.label} htmlFor={fieldDomId('studentNumber')}>
                    Öğrenci Numarası
                    <span className={styles.requiredMark} aria-hidden="true">
                      *
                    </span>
                  </label>
                  <input
                    ref={setRef('studentNumber')}
                    id={fieldDomId('studentNumber')}
                    className={`${styles.control}${fieldErrors.studentNumber ? ` ${styles.controlInvalid}` : ''}`}
                    value={studentNumber}
                    onChange={(e) => {
                      setStudentNumber(e.target.value);
                      clearFieldError('studentNumber');
                    }}
                    inputMode="text"
                    aria-required="true"
                    aria-invalid={Boolean(fieldErrors.studentNumber)}
                    aria-describedby={
                      fieldErrors.studentNumber ? `${fieldDomId('studentNumber')}-err` : undefined
                    }
                    disabled={!canEditForm || busy}
                  />
                  {fieldErrors.studentNumber && (
                    <p id={`${fieldDomId('studentNumber')}-err`} className={styles.fieldError}>
                      {fieldErrors.studentNumber}
                    </p>
                  )}
                </div>

                <div className={styles.field}>
                  <label className={styles.label} htmlFor={fieldDomId('phone')}>
                    Telefon
                    <span className={styles.requiredMark} aria-hidden="true">
                      *
                    </span>
                  </label>
                  <input
                    ref={setRef('phone')}
                    id={fieldDomId('phone')}
                    type="tel"
                    className={`${styles.control}${fieldErrors.phone ? ` ${styles.controlInvalid}` : ''}`}
                    value={phone}
                    onChange={(e) => {
                      setPhone(e.target.value);
                      clearFieldError('phone');
                    }}
                    autoComplete="tel"
                    placeholder="05XX XXX XX XX"
                    aria-required="true"
                    aria-invalid={Boolean(fieldErrors.phone)}
                    aria-describedby={fieldErrors.phone ? `${fieldDomId('phone')}-err` : undefined}
                    disabled={!canEditForm || busy}
                  />
                  {fieldErrors.phone && (
                    <p id={`${fieldDomId('phone')}-err`} className={styles.fieldError}>
                      {fieldErrors.phone}
                    </p>
                  )}
                </div>

                <div className={styles.field}>
                  <label className={styles.label} htmlFor={fieldDomId('universityEmail')}>
                    Üniversite E-posta Adresi
                    <span className={styles.requiredMark} aria-hidden="true">
                      *
                    </span>
                  </label>
                  <input
                    ref={setRef('universityEmail')}
                    id={fieldDomId('universityEmail')}
                    type="email"
                    className={`${styles.control}${fieldErrors.universityEmail ? ` ${styles.controlInvalid}` : ''}`}
                    value={universityEmail}
                    onChange={(e) => {
                      setUniversityEmail(e.target.value);
                      clearFieldError('universityEmail');
                    }}
                    autoComplete="email"
                    placeholder="ad.soyad@ogr.balikesir.edu.tr"
                    aria-required="true"
                    aria-invalid={Boolean(fieldErrors.universityEmail)}
                    aria-describedby={
                      fieldErrors.universityEmail
                        ? `${fieldDomId('universityEmail')}-err`
                        : `${fieldDomId('universityEmail')}-hint`
                    }
                    disabled={!canEditForm || busy}
                  />
                  <p id={`${fieldDomId('universityEmail')}-hint`} className={styles.fieldHint}>
                    @ogr.balikesir.edu.tr veya @baun.edu.tr adresi girin.
                  </p>
                  {fieldErrors.universityEmail && (
                    <p id={`${fieldDomId('universityEmail')}-err`} className={styles.fieldError}>
                      {fieldErrors.universityEmail}
                    </p>
                  )}
                </div>
              </div>
              <p className={styles.mailboxNote}>
                <strong>Posta kutusu bilgisi:</strong> BAÜN posta kutuları ayrıdır —{' '}
                <strong>@ogr.balikesir.edu.tr</strong> (Outlook) ve <strong>@baun.edu.tr</strong>{' '}
                (BAÜN Öğrenci Mail:{' '}
                <a
                  className={styles.inlineLink}
                  href={BAUN_MAILBOX_CHANNELS.baun_student_mail.portalUrl ?? '#'}
                  rel="noreferrer"
                >
                  ogrenci.baun.edu.tr
                </a>
                ). Doğrulama bağlantısı yalnızca girdiğiniz adrese bağlanır.
              </p>
            </fieldset>

            <fieldset className={styles.fieldset}>
              <legend className={styles.legend}>Akademik Bilgiler</legend>
              <div className={styles.fieldsetGrid}>
                <div className={styles.field}>
                  <label className={styles.label} htmlFor={fieldDomId('faculty')}>
                    Fakülte / Yüksekokul
                    <span className={styles.requiredMark} aria-hidden="true">
                      *
                    </span>
                  </label>
                  <select
                    ref={setRef('faculty')}
                    id={fieldDomId('faculty')}
                    className={`${styles.control}${fieldErrors.faculty ? ` ${styles.controlInvalid}` : ''}`}
                    value={faculty}
                    onChange={(e) => handleFacultyChange(e.target.value)}
                    aria-required="true"
                    aria-invalid={Boolean(fieldErrors.faculty)}
                    aria-describedby={fieldErrors.faculty ? `${fieldDomId('faculty')}-err` : undefined}
                    disabled={!canEditForm || busy}
                  >
                    {config.facultiesDepartments.map((entry) => (
                      <option key={entry.faculty} value={entry.faculty}>
                        {entry.faculty}
                      </option>
                    ))}
                  </select>
                  {fieldErrors.faculty && (
                    <p id={`${fieldDomId('faculty')}-err`} className={styles.fieldError}>
                      {fieldErrors.faculty}
                    </p>
                  )}
                </div>

                <div className={styles.field}>
                  <label className={styles.label} htmlFor={fieldDomId('department')}>
                    Bölüm
                    <span className={styles.requiredMark} aria-hidden="true">
                      *
                    </span>
                  </label>
                  <select
                    ref={setRef('department')}
                    id={fieldDomId('department')}
                    className={`${styles.control}${fieldErrors.department ? ` ${styles.controlInvalid}` : ''}`}
                    value={department}
                    onChange={(e) => {
                      setDepartment(e.target.value);
                      clearFieldError('department');
                    }}
                    aria-required="true"
                    aria-invalid={Boolean(fieldErrors.department)}
                    aria-describedby={
                      fieldErrors.department ? `${fieldDomId('department')}-err` : undefined
                    }
                    disabled={!canEditForm || busy}
                  >
                    {availableDepartments.map((dept) => (
                      <option key={dept} value={dept}>
                        {dept}
                      </option>
                    ))}
                  </select>
                  {fieldErrors.department && (
                    <p id={`${fieldDomId('department')}-err`} className={styles.fieldError}>
                      {fieldErrors.department}
                    </p>
                  )}
                </div>

                <div className={styles.field}>
                  <label className={styles.label} htmlFor={fieldDomId('classYear')}>
                    Sınıf
                    <span className={styles.requiredMark} aria-hidden="true">
                      *
                    </span>
                  </label>
                  <input
                    ref={setRef('classYear')}
                    id={fieldDomId('classYear')}
                    type="number"
                    min={0}
                    max={6}
                    step={1}
                    className={`${styles.control}${fieldErrors.classYear ? ` ${styles.controlInvalid}` : ''}`}
                    value={classYear}
                    onChange={(e) => {
                      setClassYear(e.target.value);
                      clearFieldError('classYear');
                    }}
                    aria-required="true"
                    aria-invalid={Boolean(fieldErrors.classYear)}
                    aria-describedby={
                      fieldErrors.classYear
                        ? `${fieldDomId('classYear')}-err`
                        : `${fieldDomId('classYear')}-hint`
                    }
                    disabled={!canEditForm || busy}
                  />
                  <p id={`${fieldDomId('classYear')}-hint`} className={styles.fieldHint}>
                    0 = Hazırlık, 1–6 arası tam sayı.
                  </p>
                  {fieldErrors.classYear && (
                    <p id={`${fieldDomId('classYear')}-err`} className={styles.fieldError}>
                      {fieldErrors.classYear}
                    </p>
                  )}
                </div>

                <div className={styles.field}>
                  <label className={styles.label} htmlFor={fieldDomId('gpa')}>
                    GNO (Genel Not Ortalaması)
                    <span className={styles.requiredMark} aria-hidden="true">
                      *
                    </span>
                  </label>
                  <input
                    ref={setRef('gpa')}
                    id={fieldDomId('gpa')}
                    type="text"
                    inputMode="decimal"
                    className={`${styles.control}${fieldErrors.gpa ? ` ${styles.controlInvalid}` : ''}`}
                    value={gpa}
                    onChange={(e) => {
                      setGpa(e.target.value);
                      clearFieldError('gpa');
                    }}
                    placeholder="3,00"
                    aria-required="true"
                    aria-invalid={Boolean(fieldErrors.gpa)}
                    aria-describedby={
                      fieldErrors.gpa ? `${fieldDomId('gpa')}-err` : `${fieldDomId('gpa')}-hint`
                    }
                    disabled={!canEditForm || busy}
                  />
                  <p id={`${fieldDomId('gpa')}-hint`} className={styles.fieldHint}>
                    0.00 ile 4.00 arasında (virgül veya nokta kullanabilirsiniz).
                  </p>
                  {fieldErrors.gpa && (
                    <p id={`${fieldDomId('gpa')}-err`} className={styles.fieldError}>
                      {fieldErrors.gpa}
                    </p>
                  )}
                </div>
              </div>
            </fieldset>

            <fieldset className={styles.fieldset}>
              <legend className={styles.legend}>Katılım Kategorisi</legend>
              <div className={styles.fieldsetGrid}>
                <div className={`${styles.field} ${styles.fieldWide}`}>
                  <label className={styles.label} htmlFor={fieldDomId('category')}>
                    Kategori
                    <span className={styles.requiredMark} aria-hidden="true">
                      *
                    </span>
                  </label>
                  {categories.length > 0 ? (
                    <select
                      ref={setRef('category')}
                      id={fieldDomId('category')}
                      className={`${styles.control}${fieldErrors.category ? ` ${styles.controlInvalid}` : ''}`}
                      value={category}
                      onChange={(e) => {
                        setCategory(e.target.value);
                        clearFieldError('category');
                      }}
                      aria-required="true"
                      aria-invalid={Boolean(fieldErrors.category)}
                      aria-describedby={
                        fieldErrors.category ? `${fieldDomId('category')}-err` : undefined
                      }
                      disabled={!canEditForm || busy}
                    >
                      {categories.map((cat) => (
                        <option key={cat} value={cat}>
                          {cat}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      ref={setRef('category')}
                      id={fieldDomId('category')}
                      className={`${styles.control}${fieldErrors.category ? ` ${styles.controlInvalid}` : ''}`}
                      value={category}
                      onChange={(e) => {
                        setCategory(e.target.value);
                        clearFieldError('category');
                      }}
                      aria-required="true"
                      aria-invalid={Boolean(fieldErrors.category)}
                      aria-describedby={
                        fieldErrors.category ? `${fieldDomId('category')}-err` : undefined
                      }
                      disabled={!canEditForm || busy}
                    />
                  )}
                  {fieldErrors.category && (
                    <p id={`${fieldDomId('category')}-err`} className={styles.fieldError}>
                      {fieldErrors.category}
                    </p>
                  )}
                </div>
              </div>
            </fieldset>

            {hasExtraFields && (
              <fieldset className={styles.fieldset}>
                <legend className={styles.legend}>Ek Bilgiler ve Deneyim</legend>
                <div className={styles.fieldsetGrid}>
                  {config.fieldConfig.githubUrl.enabled && (
                    <div className={styles.field}>
                      <label className={styles.label} htmlFor={fieldDomId('githubUrl')}>
                        GitHub Bağlantısı
                        {config.fieldConfig.githubUrl.required ? (
                          <span className={styles.requiredMark} aria-hidden="true">
                            *
                          </span>
                        ) : (
                          ' (İsteğe bağlı)'
                        )}
                      </label>
                      <input
                        ref={setRef('githubUrl')}
                        id={fieldDomId('githubUrl')}
                        type="url"
                        className={`${styles.control}${fieldErrors.githubUrl ? ` ${styles.controlInvalid}` : ''}`}
                        value={githubUrl}
                        onChange={(e) => {
                          setGithubUrl(e.target.value);
                          clearFieldError('githubUrl');
                        }}
                        placeholder="https://github.com/kullanici"
                        aria-required={config.fieldConfig.githubUrl.required}
                        aria-invalid={Boolean(fieldErrors.githubUrl)}
                        aria-describedby={
                          fieldErrors.githubUrl ? `${fieldDomId('githubUrl')}-err` : undefined
                        }
                        disabled={!canEditForm || busy}
                      />
                      {fieldErrors.githubUrl && (
                        <p id={`${fieldDomId('githubUrl')}-err`} className={styles.fieldError}>
                          {fieldErrors.githubUrl}
                        </p>
                      )}
                    </div>
                  )}

                  {config.fieldConfig.portfolioUrl.enabled && (
                    <div className={styles.field}>
                      <label className={styles.label} htmlFor={fieldDomId('portfolioUrl')}>
                        Portfolyo Bağlantısı
                        {config.fieldConfig.portfolioUrl.required ? (
                          <span className={styles.requiredMark} aria-hidden="true">
                            *
                          </span>
                        ) : (
                          ' (İsteğe bağlı)'
                        )}
                      </label>
                      <input
                        ref={setRef('portfolioUrl')}
                        id={fieldDomId('portfolioUrl')}
                        type="url"
                        className={`${styles.control}${fieldErrors.portfolioUrl ? ` ${styles.controlInvalid}` : ''}`}
                        value={portfolioUrl}
                        onChange={(e) => {
                          setPortfolioUrl(e.target.value);
                          clearFieldError('portfolioUrl');
                        }}
                        placeholder="https://ornek.com"
                        aria-required={config.fieldConfig.portfolioUrl.required}
                        aria-invalid={Boolean(fieldErrors.portfolioUrl)}
                        aria-describedby={
                          fieldErrors.portfolioUrl ? `${fieldDomId('portfolioUrl')}-err` : undefined
                        }
                        disabled={!canEditForm || busy}
                      />
                      {fieldErrors.portfolioUrl && (
                        <p id={`${fieldDomId('portfolioUrl')}-err`} className={styles.fieldError}>
                          {fieldErrors.portfolioUrl}
                        </p>
                      )}
                    </div>
                  )}

                  {config.fieldConfig.toolsUsed.enabled && (
                    <div className={`${styles.field} ${styles.fieldWide}`}>
                      <label className={styles.label} htmlFor={fieldDomId('toolsUsed')}>
                        Kullanılan Araçlar
                        {config.fieldConfig.toolsUsed.required ? (
                          <span className={styles.requiredMark} aria-hidden="true">
                            *
                          </span>
                        ) : (
                          ' (İsteğe bağlı)'
                        )}
                      </label>
                      <input
                        ref={setRef('toolsUsed')}
                        id={fieldDomId('toolsUsed')}
                        className={`${styles.control}${fieldErrors.toolsUsed ? ` ${styles.controlInvalid}` : ''}`}
                        value={toolsUsed}
                        onChange={(e) => {
                          setToolsUsed(e.target.value);
                          clearFieldError('toolsUsed');
                        }}
                        placeholder="Unity, Godot, Blender, Aseprite…"
                        aria-required={config.fieldConfig.toolsUsed.required}
                        aria-invalid={Boolean(fieldErrors.toolsUsed)}
                        aria-describedby={
                          fieldErrors.toolsUsed ? `${fieldDomId('toolsUsed')}-err` : undefined
                        }
                        disabled={!canEditForm || busy}
                      />
                      {fieldErrors.toolsUsed && (
                        <p id={`${fieldDomId('toolsUsed')}-err`} className={styles.fieldError}>
                          {fieldErrors.toolsUsed}
                        </p>
                      )}
                    </div>
                  )}

                  {config.fieldConfig.experienceSummary.enabled && (
                    <div className={`${styles.field} ${styles.fieldWide}`}>
                      <label className={styles.label} htmlFor={fieldDomId('experienceSummary')}>
                        Deneyim Özeti
                        {config.fieldConfig.experienceSummary.required ? (
                          <span className={styles.requiredMark} aria-hidden="true">
                            *
                          </span>
                        ) : (
                          ' (İsteğe bağlı)'
                        )}
                      </label>
                      <textarea
                        ref={setRef('experienceSummary')}
                        id={fieldDomId('experienceSummary')}
                        className={`${styles.control} ${styles.textarea}${fieldErrors.experienceSummary ? ` ${styles.controlInvalid}` : ''}`}
                        value={experienceSummary}
                        onChange={(e) => {
                          setExperienceSummary(e.target.value);
                          clearFieldError('experienceSummary');
                        }}
                        aria-required={config.fieldConfig.experienceSummary.required}
                        aria-invalid={Boolean(fieldErrors.experienceSummary)}
                        aria-describedby={
                          fieldErrors.experienceSummary
                            ? `${fieldDomId('experienceSummary')}-err`
                            : undefined
                        }
                        disabled={!canEditForm || busy}
                      />
                      {fieldErrors.experienceSummary && (
                        <p id={`${fieldDomId('experienceSummary')}-err`} className={styles.fieldError}>
                          {fieldErrors.experienceSummary}
                        </p>
                      )}
                    </div>
                  )}

                  {config.fieldConfig.motivation.enabled && (
                    <div className={`${styles.field} ${styles.fieldWide}`}>
                      <label className={styles.label} htmlFor={fieldDomId('motivation')}>
                        Motivasyon
                        {config.fieldConfig.motivation.required ? (
                          <span className={styles.requiredMark} aria-hidden="true">
                            *
                          </span>
                        ) : (
                          ' (İsteğe bağlı)'
                        )}
                      </label>
                      <textarea
                        ref={setRef('motivation')}
                        id={fieldDomId('motivation')}
                        className={`${styles.control} ${styles.textarea}${fieldErrors.motivation ? ` ${styles.controlInvalid}` : ''}`}
                        value={motivation}
                        onChange={(e) => {
                          setMotivation(e.target.value);
                          clearFieldError('motivation');
                        }}
                        aria-required={config.fieldConfig.motivation.required}
                        aria-invalid={Boolean(fieldErrors.motivation)}
                        aria-describedby={
                          fieldErrors.motivation ? `${fieldDomId('motivation')}-err` : undefined
                        }
                        disabled={!canEditForm || busy}
                      />
                      {fieldErrors.motivation && (
                        <p id={`${fieldDomId('motivation')}-err`} className={styles.fieldError}>
                          {fieldErrors.motivation}
                        </p>
                      )}
                    </div>
                  )}

                  {config.fieldConfig.customFields.map((field) => {
                    const key = `custom:${field.key}`;
                    const err = fieldErrors[key];
                    return (
                      <div key={field.key} className={`${styles.field} ${styles.fieldWide}`}>
                        <label className={styles.label} htmlFor={fieldDomId(key)}>
                          {field.label}
                          {field.required ? (
                            <span className={styles.requiredMark} aria-hidden="true">
                              *
                            </span>
                          ) : (
                            ' (İsteğe bağlı)'
                          )}
                        </label>
                        <input
                          ref={setRef(key)}
                          id={fieldDomId(key)}
                          className={`${styles.control}${err ? ` ${styles.controlInvalid}` : ''}`}
                          value={customAnswers[field.key] ?? ''}
                          onChange={(e) => {
                            setCustomAnswers((prev) => ({
                              ...prev,
                              [field.key]: e.target.value,
                            }));
                            clearFieldError(key);
                          }}
                          maxLength={field.maxLength}
                          aria-required={field.required}
                          aria-invalid={Boolean(err)}
                          aria-describedby={err ? `${fieldDomId(key)}-err` : undefined}
                          disabled={!canEditForm || busy}
                        />
                        {err && (
                          <p id={`${fieldDomId(key)}-err`} className={styles.fieldError}>
                            {err}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              </fieldset>
            )}

            <div className={styles.formActions}>
              <button className={styles.btnPrimary} type="submit" disabled={!canEditForm || busy}>
                {busy
                  ? 'Kaydediliyor…'
                  : existing
                    ? 'Başvuruyu güncelle'
                    : 'Başvuruyu gönder'}
              </button>
              {!canEditForm && (
                <span className={styles.fieldHint}>
                  Başvuru dönemi kapalı olduğu için gönderim devre dışıdır.
                </span>
              )}
            </div>
          </form>
        </section>
      )}

      {detail && (
        <>
          <ApplicantEmailVerification
            eventSlug={eventSlug}
            detail={detail}
            initialVerifyToken={initialVerifyToken}
            onRefresh={refreshOwnApplication}
          />
          <ApplicantDocuments
            eventSlug={eventSlug}
            detail={detail}
            registrationOpen={registrationOpen}
            onRefresh={refreshOwnApplication}
          />
          <ApplicantNotifications messages={detail.outboxMessages} />
        </>
      )}
    </div>
  );
}
