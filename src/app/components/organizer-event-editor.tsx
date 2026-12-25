'use client';

import Link from 'next/link';
import { useEffect, useId, useMemo, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import type { EventStatus, EventTheme, GameJamEvent } from '@/lib/events/event';
import {
  CalendarEditor,
  CategoriesEditor,
  FaqsEditor,
  PeopleEditor,
  SponsorsEditor,
  StagesEditor,
} from '@/app/components/organizer-event-list-editors';
import {
  EVENT_LIMITS,
  EVENT_STATUS_TRANSITIONS,
  formatEventStatusTr,
  validateEventCopyDraft,
  validateEventEditorDraft,
  type EventEditorDraft,
  type ValidationErrors,
} from '@/app/components/organizer-validation';
import styles from '@/app/components/organizer-screens.module.css';

type Props = { event: GameJamEvent };

const SECTIONS = [
  { id: 'temel', label: 'Temel bilgiler' },
  { id: 'basvuru-tarihleri', label: 'Başvuru tarihleri' },
  { id: 'program', label: 'Program' },
  { id: 'kisiler', label: 'Kişiler' },
  { id: 'sponsorlar', label: 'Sponsorlar' },
  { id: 'sss', label: 'SSS' },
  { id: 'gorunum', label: 'Görünüm' },
  { id: 'yayin', label: 'Yayın' },
  { id: 'kopyala', label: 'Kopyala' },
] as const;

function buildDraftFromEvent(event: GameJamEvent): EventEditorDraft {
  return {
    slug: event.slug,
    name: event.name,
    year: String(event.year),
    description: event.description,
    eventDate: event.eventDate,
    location: event.location,
    contactEmail: event.contactEmail,
    rules: event.rules,
    registrationOpenDate: event.registrationOpenDate ?? '',
    registrationCloseDate: event.registrationCloseDate ?? '',
    status: event.status,
    stages: event.settings.stages.map((item, idx) => ({ ...item, uid: `stage-init-${idx}` })),
    categories: event.settings.categories.map((item, idx) => ({
      uid: `category-init-${idx}`,
      name: item.name,
      capacity: String(item.capacity),
    })),
    calendar: event.settings.calendar.map((item, idx) => ({ ...item, uid: `calendar-init-${idx}` })),
    sponsors: event.settings.sponsors.map((item, idx) => ({ ...item, uid: `sponsor-init-${idx}` })),
    instructors: event.settings.instructors.map((item, idx) => ({
      ...item,
      uid: `instructors-init-${idx}`,
    })),
    organizers: event.settings.organizers.map((item, idx) => ({
      ...item,
      uid: `organizers-init-${idx}`,
    })),
    faqs: event.settings.faqs.map((item, idx) => ({ ...item, uid: `faq-init-${idx}` })),
    visibility: { ...event.settings.visibility },
    theme: { ...event.theme },
  };
}

function toPatchPayload(draft: EventEditorDraft) {
  return {
    slug: draft.slug,
    name: draft.name,
    year: Number(draft.year),
    description: draft.description,
    eventDate: draft.eventDate,
    location: draft.location,
    contactEmail: draft.contactEmail,
    rules: draft.rules,
    registrationOpenDate: draft.registrationOpenDate || null,
    registrationCloseDate: draft.registrationCloseDate || null,
    settings: {
      stages: draft.stages.map(({ name, startDate, endDate }) => ({ name, startDate, endDate })),
      categories: draft.categories.map(({ name, capacity }) => ({
        name,
        capacity: Number(capacity),
      })),
      calendar: draft.calendar.map(({ label, date, details }) => ({ label, date, details })),
      sponsors: draft.sponsors.map(({ name, logoPath, website }) => ({ name, logoPath, website })),
      instructors: draft.instructors.map(({ name, role, bio }) => ({ name, role, bio })),
      organizers: draft.organizers.map(({ name, role, bio }) => ({ name, role, bio })),
      faqs: draft.faqs.map(({ question, answer }) => ({ question, answer })),
      visibility: {
        public: draft.visibility.public,
        showSponsors: draft.visibility.showSponsors,
        showInstructors: draft.visibility.showInstructors,
        showOrganizers: draft.visibility.showOrganizers,
        showCountdown: draft.visibility.showCountdown,
      },
    },
    theme: {
      accentColor: draft.theme.accentColor,
      backgroundColor: draft.theme.backgroundColor,
      surfaceColor: draft.theme.surfaceColor,
      textColor: draft.theme.textColor,
      fontFamily: draft.theme.fontFamily,
      homeLayout: draft.theme.homeLayout,
      logoPath: draft.theme.logoPath,
      coverPath: draft.theme.coverPath,
      backgroundPath: draft.theme.backgroundPath,
    },
    status: draft.status,
  };
}

function serializeComparable(draft: EventEditorDraft): string {
  return JSON.stringify({
    ...draft,
    stages: draft.stages.map(({ name, startDate, endDate }) => ({ name, startDate, endDate })),
    categories: draft.categories.map(({ name, capacity }) => ({ name, capacity })),
    calendar: draft.calendar.map(({ label, date, details }) => ({ label, date, details })),
    sponsors: draft.sponsors.map(({ name, logoPath, website }) => ({ name, logoPath, website })),
    instructors: draft.instructors.map(({ name, role, bio }) => ({ name, role, bio })),
    organizers: draft.organizers.map(({ name, role, bio }) => ({ name, role, bio })),
    faqs: draft.faqs.map(({ question, answer }) => ({ question, answer })),
  });
}

function clearErrorPrefixes(prev: ValidationErrors, prefixes: string[]): ValidationErrors {
  const keys = Object.keys(prev);
  if (!keys.length) return prev;
  let changed = false;
  const next: ValidationErrors = {};
  for (const key of keys) {
    if (prefixes.some((prefix) => key === prefix || key.startsWith(`${prefix}.`))) {
      changed = true;
    } else {
      next[key] = prev[key];
    }
  }
  return changed ? next : prev;
}

function fieldDomId(idPrefix: string, errorKey: string): string {
  return `${idPrefix}-${errorKey.replaceAll('.', '-')}`;
}

export function OrganizerEventEditor({ event }: Props) {
  const router = useRouter();
  const baseId = useId();
  const [draft, setDraft] = useState<EventEditorDraft>(() => buildDraftFromEvent(event));
  const [revision, setRevision] = useState(event.revision);
  const [savedSnapshot, setSavedSnapshot] = useState<string>(() =>
    serializeComparable(buildDraftFromEvent(event)),
  );
  const [baselineStatus, setBaselineStatus] = useState<EventStatus>(event.status);
  const [fieldErrors, setFieldErrors] = useState<ValidationErrors>({});
  const [statusMessage, setStatusMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [hasConflict, setHasConflict] = useState(false);
  const [busy, setBusy] = useState(false);

  // Kopyalama formu durumu
  const [copyName, setCopyName] = useState('');
  const [copyEventDate, setCopyEventDate] = useState('');
  const [copyYear, setCopyYear] = useState('');
  const [copyYearEdited, setCopyYearEdited] = useState(false);
  const [copySlug, setCopySlug] = useState('');
  const [copyErrors, setCopyErrors] = useState<ValidationErrors>({});
  const [copyMessage, setCopyMessage] = useState('');
  const [copyBusy, setCopyBusy] = useState(false);

  const isDirty = useMemo(
    () => serializeComparable(draft) !== savedSnapshot,
    [draft, savedSnapshot],
  );

  // Kaydedilmemiş değişiklik varsa sekme kapatma / yenileme uyarısı
  useEffect(() => {
    if (!isDirty) return;
    const handleBeforeUnload = (unloadEvent: BeforeUnloadEvent) => {
      unloadEvent.preventDefault();
      unloadEvent.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [isDirty]);

  // Kaydedilmemiş değişiklik varsa uygulama içi bağlantılarda uyarı
  useEffect(() => {
    if (!isDirty) return;
    const handleClick = (mouseEvent: MouseEvent) => {
      if (mouseEvent.defaultPrevented) return;
      if (mouseEvent.button !== 0) return;
      if (mouseEvent.metaKey || mouseEvent.ctrlKey || mouseEvent.shiftKey || mouseEvent.altKey) {
        return;
      }
      const target = mouseEvent.target as HTMLElement | null;
      const anchor = target?.closest('a[href]') as HTMLAnchorElement | null;
      if (!anchor) return;
      const rawHref = anchor.getAttribute('href') ?? '';
      if (
        !rawHref ||
        rawHref.startsWith('#') ||
        rawHref.startsWith('mailto:') ||
        anchor.target === '_blank' ||
        anchor.hasAttribute('download')
      ) {
        return;
      }
      const confirmed = window.confirm(
        'Kaydedilmemiş değişiklikler var. Bu sayfadan ayrılmak istediğine emin misin?',
      );
      if (!confirmed) {
        mouseEvent.preventDefault();
        mouseEvent.stopPropagation();
      }
    };
    document.addEventListener('click', handleClick, true);
    return () => document.removeEventListener('click', handleClick, true);
  }, [isDirty]);

  function updateField<K extends keyof EventEditorDraft>(key: K, value: EventEditorDraft[K]) {
    setDraft((prev) => ({ ...prev, [key]: value }));
    setFieldErrors((prev) => clearErrorPrefixes(prev, [String(key)]));
    setStatusMessage('');
  }

  function updateTheme<K extends keyof EventTheme>(key: K, value: EventTheme[K]) {
    setDraft((prev) => ({ ...prev, theme: { ...prev.theme, [key]: value } }));
    setFieldErrors((prev) => clearErrorPrefixes(prev, [`theme.${key}`]));
    setStatusMessage('');
  }

  async function save(eventForm: FormEvent<HTMLFormElement>) {
    eventForm.preventDefault();
    if (busy) return;
    setStatusMessage('');
    setErrorMessage('');

    const errors = validateEventEditorDraft(draft, baselineStatus);
    setFieldErrors(errors);
    const errorKeys = Object.keys(errors);
    if (errorKeys.length > 0) {
      setErrorMessage('Bazı alanlarda düzeltilmesi gereken bilgiler var. Yazdıkların korundu.');
      const firstId = fieldDomId(baseId, errorKeys[0]);
      document.getElementById(firstId)?.focus();
      return;
    }

    setBusy(true);
    try {
      const payload = { ...toPatchPayload(draft), expectedRevision: revision };
      const response = await fetch(`/api/organizer/events/${encodeURIComponent(event.slug)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const result = (await response.json()) as {
        event?: GameJamEvent;
        error?: { message?: string };
      };
      if (!response.ok || !result.event) {
        setErrorMessage(result.error?.message ?? 'Etkinlik ayarları kaydedilemedi.');
        setHasConflict(response.status === 409);
        return;
      }
      const nextDraft = buildDraftFromEvent(result.event);
      setDraft(nextDraft);
      setSavedSnapshot(serializeComparable(nextDraft));
      setBaselineStatus(result.event.status);
      setRevision(result.event.revision);
      setFieldErrors({});
      setHasConflict(false);
      setStatusMessage('Değişiklikler kaydedildi.');
      router.refresh();
    } catch {
      setErrorMessage('Kayıt isteği tamamlanamadı. Yazdıkların korundu; lütfen tekrar dene.');
    } finally {
      setBusy(false);
    }
  }

  async function loadCurrentEvent() {
    if (busy) return;
    setBusy(true);
    setErrorMessage('');
    try {
      const response = await fetch(`/api/organizer/events/${encodeURIComponent(event.slug)}`, {
        cache: 'no-store',
      });
      const result = (await response.json()) as {
        event?: GameJamEvent;
        error?: { message?: string };
      };
      if (!response.ok || !result.event) {
        setErrorMessage(result.error?.message ?? 'Güncel etkinlik ayarları yüklenemedi.');
        return;
      }
      const nextDraft = buildDraftFromEvent(result.event);
      setDraft(nextDraft);
      setSavedSnapshot(serializeComparable(nextDraft));
      setBaselineStatus(result.event.status);
      setRevision(result.event.revision);
      setFieldErrors({});
      setHasConflict(false);
      setStatusMessage('Güncel etkinlik ayarları yüklendi.');
    } catch {
      setErrorMessage('Güncel etkinlik ayarları yüklenemedi. Yazdıkların korundu.');
    } finally {
      setBusy(false);
    }
  }

  function handleCopyDateChange(nextDate: string) {
    setCopyEventDate(nextDate);
    if (!copyYearEdited && /^\d{4}-/.test(nextDate)) {
      setCopyYear(nextDate.slice(0, 4));
    }
    if (!nextDate && !copyYearEdited) {
      setCopyYear('');
    }
    setCopyErrors((prev) => clearErrorPrefixes(prev, ['copyEventDate', 'copyYear']));
  }

  async function copy(eventForm: FormEvent<HTMLFormElement>) {
    eventForm.preventDefault();
    if (copyBusy) return;
    setCopyMessage('');

    const errors = validateEventCopyDraft({
      name: copyName,
      year: copyYear,
      eventDate: copyEventDate,
      slug: copySlug,
    });
    setCopyErrors(errors);
    const firstKey = Object.keys(errors)[0];
    if (firstKey) {
      document.getElementById(`${baseId}-${firstKey}`)?.focus();
      return;
    }

    setCopyBusy(true);
    try {
      const response = await fetch(`/api/organizer/events/${encodeURIComponent(event.slug)}/copy`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: copyName.trim(),
          year: Number(copyYear),
          eventDate: copyEventDate.trim(),
          slug: copySlug.trim(),
        }),
      });
      const result = (await response.json()) as {
        event?: { slug: string };
        error?: { message?: string };
      };
      if (!response.ok || !result.event) {
        setCopyMessage(result.error?.message ?? 'Etkinlik kopyalanamadı.');
        return;
      }
      router.push(`/organizer/events/${result.event.slug}`);
      router.refresh();
    } catch {
      setCopyMessage('Etkinlik kopyalama isteği tamamlanamadı.');
    } finally {
      setCopyBusy(false);
    }
  }

  const allowedStatuses = EVENT_STATUS_TRANSITIONS[baselineStatus];
  const errorEntries = Object.entries(fieldErrors);

  return (
    <div className={styles.editorLayout}>
      <nav className={styles.jumpNav} aria-label="Ayar bölümleri">
        <p className={styles.jumpNavHeading}>Bölümler</p>
        {SECTIONS.map((section) => (
          <a key={section.id} className={styles.jumpLink} href={`#${section.id}`}>
            {section.label}
          </a>
        ))}
      </nav>

      <div className={styles.editorMain}>
        {isDirty && (
          <p className={styles.bannerDirty} role="status">
            Kaydedilmemiş değişiklikler var. Sayfadan çıkmadan önce ayarları kaydetmeyi unutma.
          </p>
        )}

        {hasConflict && (
          <div className={styles.bannerError} role="alert">
            <p>{errorMessage}</p>
            <button className={styles.btnSecondary} type="button" onClick={loadCurrentEvent} disabled={busy}>
              Güncel kaydı yükle
            </button>
          </div>
        )}

        {errorEntries.length > 0 && (
          <div className={styles.bannerError} role="alert">
            <strong>Kayıt öncesinde kontrol edilmesi gereken alanlar:</strong>
            <ul className={styles.errorSummaryList}>
              {errorEntries.slice(0, 8).map(([key, msg]) => (
                <li key={key}>
                  <a className={styles.errorSummaryLink} href={`#${fieldDomId(baseId, key)}`}>
                    {msg}
                  </a>
                </li>
              ))}
              {errorEntries.length > 8 && (
                <li>ve {errorEntries.length - 8} alan daha.</li>
              )}
            </ul>
          </div>
        )}

        <form className={styles.editorForm} onSubmit={save} noValidate>
          {/* 1. Temel bilgiler */}
          <section id="temel" className={styles.editorSection} aria-labelledby={`${baseId}-sec-temel`}>
            <div className={styles.sectionHeader}>
              <h2 id={`${baseId}-sec-temel`} className={styles.sectionTitle}>Temel bilgiler</h2>
              <p className={styles.sectionLead}>Etkinliğin adı, tarihi, açıklaması, konumu ve kuralları.</p>
            </div>

            <div className={styles.fieldGrid}>
              <div className={`${styles.field} ${styles.fieldWide}`}>
                <label className={styles.fieldLabel} htmlFor={fieldDomId(baseId, 'name')}>Etkinlik adı</label>
                <input
                  id={fieldDomId(baseId, 'name')}
                  className={styles.input}
                  maxLength={EVENT_LIMITS.nameMax}
                  value={draft.name}
                  onChange={(e) => updateField('name', e.target.value)}
                  aria-invalid={Boolean(fieldErrors.name)}
                  aria-describedby={fieldErrors.name ? `${fieldDomId(baseId, 'name')}-err` : undefined}
                  disabled={busy}
                  required
                />
                {fieldErrors.name && (
                  <p id={`${fieldDomId(baseId, 'name')}-err`} className={styles.fieldError}>{fieldErrors.name}</p>
                )}
              </div>

              <div className={styles.field}>
                <label className={styles.fieldLabel} htmlFor={fieldDomId(baseId, 'eventDate')}>Etkinlik tarihi</label>
                <input
                  id={fieldDomId(baseId, 'eventDate')}
                  className={styles.input}
                  type="date"
                  value={draft.eventDate}
                  onChange={(e) => updateField('eventDate', e.target.value)}
                  aria-invalid={Boolean(fieldErrors.eventDate)}
                  aria-describedby={fieldErrors.eventDate ? `${fieldDomId(baseId, 'eventDate')}-err` : undefined}
                  disabled={busy}
                  required
                />
                {fieldErrors.eventDate && (
                  <p id={`${fieldDomId(baseId, 'eventDate')}-err`} className={styles.fieldError}>{fieldErrors.eventDate}</p>
                )}
              </div>

              <div className={styles.field}>
                <label className={styles.fieldLabel} htmlFor={fieldDomId(baseId, 'year')}>Yıl</label>
                <input
                  id={fieldDomId(baseId, 'year')}
                  className={styles.input}
                  type="number"
                  inputMode="numeric"
                  min={EVENT_LIMITS.yearMin}
                  max={EVENT_LIMITS.yearMax}
                  value={draft.year}
                  onChange={(e) => updateField('year', e.target.value)}
                  aria-invalid={Boolean(fieldErrors.year)}
                  aria-describedby={fieldErrors.year ? `${fieldDomId(baseId, 'year')}-err` : undefined}
                  disabled={busy}
                  required
                />
                {fieldErrors.year && (
                  <p id={`${fieldDomId(baseId, 'year')}-err`} className={styles.fieldError}>{fieldErrors.year}</p>
                )}
              </div>

              <div className={`${styles.field} ${styles.fieldWide}`}>
                <label className={styles.fieldLabel} htmlFor={fieldDomId(baseId, 'description')}>Açıklama</label>
                <textarea
                  id={fieldDomId(baseId, 'description')}
                  className={styles.textarea}
                  rows={4}
                  maxLength={EVENT_LIMITS.descriptionMax}
                  value={draft.description}
                  onChange={(e) => updateField('description', e.target.value)}
                  aria-invalid={Boolean(fieldErrors.description)}
                  aria-describedby={fieldErrors.description ? `${fieldDomId(baseId, 'description')}-err` : undefined}
                  disabled={busy}
                  required
                />
                {fieldErrors.description && (
                  <p id={`${fieldDomId(baseId, 'description')}-err`} className={styles.fieldError}>{fieldErrors.description}</p>
                )}
              </div>

              <div className={styles.field}>
                <label className={styles.fieldLabel} htmlFor={fieldDomId(baseId, 'location')}>
                  Konum <span className={styles.optionalHint}>(isteğe bağlı)</span>
                </label>
                <input
                  id={fieldDomId(baseId, 'location')}
                  className={styles.input}
                  maxLength={EVENT_LIMITS.locationMax}
                  value={draft.location}
                  onChange={(e) => updateField('location', e.target.value)}
                  aria-invalid={Boolean(fieldErrors.location)}
                  aria-describedby={fieldErrors.location ? `${fieldDomId(baseId, 'location')}-err` : undefined}
                  disabled={busy}
                />
                {fieldErrors.location && (
                  <p id={`${fieldDomId(baseId, 'location')}-err`} className={styles.fieldError}>{fieldErrors.location}</p>
                )}
              </div>

              <div className={styles.field}>
                <label className={styles.fieldLabel} htmlFor={fieldDomId(baseId, 'contactEmail')}>
                  İletişim e-postası <span className={styles.optionalHint}>(isteğe bağlı)</span>
                </label>
                <input
                  id={fieldDomId(baseId, 'contactEmail')}
                  className={styles.input}
                  type="email"
                  maxLength={EVENT_LIMITS.emailMax}
                  value={draft.contactEmail}
                  onChange={(e) => updateField('contactEmail', e.target.value)}
                  aria-invalid={Boolean(fieldErrors.contactEmail)}
                  aria-describedby={fieldErrors.contactEmail ? `${fieldDomId(baseId, 'contactEmail')}-err` : undefined}
                  disabled={busy}
                />
                {fieldErrors.contactEmail && (
                  <p id={`${fieldDomId(baseId, 'contactEmail')}-err`} className={styles.fieldError}>{fieldErrors.contactEmail}</p>
                )}
              </div>

              <div className={`${styles.field} ${styles.fieldWide}`}>
                <label className={styles.fieldLabel} htmlFor={fieldDomId(baseId, 'rules')}>
                  Kurallar <span className={styles.optionalHint}>(isteğe bağlı)</span>
                </label>
                <textarea
                  id={fieldDomId(baseId, 'rules')}
                  className={styles.textarea}
                  rows={5}
                  maxLength={EVENT_LIMITS.rulesMax}
                  value={draft.rules}
                  onChange={(e) => updateField('rules', e.target.value)}
                  aria-invalid={Boolean(fieldErrors.rules)}
                  aria-describedby={fieldErrors.rules ? `${fieldDomId(baseId, 'rules')}-err` : undefined}
                  disabled={busy}
                />
                {fieldErrors.rules && (
                  <p id={`${fieldDomId(baseId, 'rules')}-err`} className={styles.fieldError}>{fieldErrors.rules}</p>
                )}
              </div>
            </div>
          </section>

          {/* 2. Başvuru tarihleri */}
          <section
            id="basvuru-tarihleri"
            className={styles.editorSection}
            aria-labelledby={`${baseId}-sec-basvuru`}
          >
            <div className={styles.sectionHeader}>
              <h2 id={`${baseId}-sec-basvuru`} className={styles.sectionTitle}>Başvuru tarihleri</h2>
              <p className={styles.sectionLead}>
                Boş bırakılırsa etkinlik yayındayken başvuru dönem sınırı uygulanmaz.
              </p>
            </div>
            <div className={styles.fieldGrid}>
              <div className={styles.field}>
                <label className={styles.fieldLabel} htmlFor={fieldDomId(baseId, 'registrationOpenDate')}>
                  Başvuru başlangıcı <span className={styles.optionalHint}>(isteğe bağlı)</span>
                </label>
                <input
                  id={fieldDomId(baseId, 'registrationOpenDate')}
                  className={styles.input}
                  type="date"
                  value={draft.registrationOpenDate}
                  onChange={(e) => {
                    setDraft((prev) => ({ ...prev, registrationOpenDate: e.target.value }));
                    setFieldErrors((prev) =>
                      clearErrorPrefixes(prev, ['registrationOpenDate', 'registrationCloseDate']),
                    );
                    setStatusMessage('');
                  }}
                  aria-invalid={Boolean(fieldErrors.registrationOpenDate)}
                  aria-describedby={
                    fieldErrors.registrationOpenDate
                      ? `${fieldDomId(baseId, 'registrationOpenDate')}-err`
                      : undefined
                  }
                  disabled={busy}
                />
                {fieldErrors.registrationOpenDate && (
                  <p id={`${fieldDomId(baseId, 'registrationOpenDate')}-err`} className={styles.fieldError}>
                    {fieldErrors.registrationOpenDate}
                  </p>
                )}
              </div>

              <div className={styles.field}>
                <label className={styles.fieldLabel} htmlFor={fieldDomId(baseId, 'registrationCloseDate')}>
                  Başvuru bitişi <span className={styles.optionalHint}>(isteğe bağlı)</span>
                </label>
                <input
                  id={fieldDomId(baseId, 'registrationCloseDate')}
                  className={styles.input}
                  type="date"
                  value={draft.registrationCloseDate}
                  onChange={(e) => updateField('registrationCloseDate', e.target.value)}
                  aria-invalid={Boolean(fieldErrors.registrationCloseDate)}
                  aria-describedby={
                    fieldErrors.registrationCloseDate
                      ? `${fieldDomId(baseId, 'registrationCloseDate')}-err`
                      : undefined
                  }
                  disabled={busy}
                />
                {fieldErrors.registrationCloseDate && (
                  <p id={`${fieldDomId(baseId, 'registrationCloseDate')}-err`} className={styles.fieldError}>
                    {fieldErrors.registrationCloseDate}
                  </p>
                )}
              </div>
            </div>
          </section>

          {/* 3. Program */}
          <section id="program" className={styles.editorSection} aria-labelledby={`${baseId}-sec-program`}>
            <div className={styles.sectionHeader}>
              <h2 id={`${baseId}-sec-program`} className={styles.sectionTitle}>Program</h2>
              <p className={styles.sectionLead}>
                Etkinlik aşamaları, kategoriler ve takvim kayıtlarını satır satır ekleyip sıralayabilirsin.
              </p>
            </div>

            <StagesEditor
              idPrefix={baseId}
              items={draft.stages}
              errors={fieldErrors}
              disabled={busy}
              onChange={(next) => updateField('stages', next)}
            />
            <hr className={styles.listDivider} />
            <CategoriesEditor
              idPrefix={baseId}
              items={draft.categories}
              errors={fieldErrors}
              disabled={busy}
              onChange={(next) => updateField('categories', next)}
            />
            <hr className={styles.listDivider} />
            <CalendarEditor
              idPrefix={baseId}
              items={draft.calendar}
              errors={fieldErrors}
              disabled={busy}
              onChange={(next) => updateField('calendar', next)}
            />
          </section>

          {/* 4. Kişiler */}
          <section id="kisiler" className={styles.editorSection} aria-labelledby={`${baseId}-sec-kisiler`}>
            <div className={styles.sectionHeader}>
              <h2 id={`${baseId}-sec-kisiler`} className={styles.sectionTitle}>Kişiler</h2>
              <p className={styles.sectionLead}>
                Organizatör ekibi ve eğitmenler. Görünürlüklerini Yayın bölümünden açıp kapatabilirsin.
              </p>
            </div>

            <PeopleEditor
              idPrefix={baseId}
              fieldKey="organizers"
              title="Organizatörler"
              description="Etkinliği düzenleyen ekip üyeleri."
              itemNoun="organizatör"
              addLabel="Organizatör ekle"
              emptyText="Henüz organizatör eklenmedi."
              maxItems={EVENT_LIMITS.organizersMax}
              items={draft.organizers}
              errors={fieldErrors}
              disabled={busy}
              onChange={(next) => updateField('organizers', next)}
            />
            <hr className={styles.listDivider} />
            <PeopleEditor
              idPrefix={baseId}
              fieldKey="instructors"
              title="Eğitmenler"
              description="Atölye, mentorluk veya konuşma yapan kişiler."
              itemNoun="eğitmen"
              addLabel="Eğitmen ekle"
              emptyText="Henüz eğitmen eklenmedi."
              maxItems={EVENT_LIMITS.instructorsMax}
              items={draft.instructors}
              errors={fieldErrors}
              disabled={busy}
              onChange={(next) => updateField('instructors', next)}
            />
          </section>

          {/* 5. Sponsorlar */}
          <section id="sponsorlar" className={styles.editorSection} aria-labelledby={`${baseId}-sec-sponsorlar`}>
            <div className={styles.sectionHeader}>
              <h2 id={`${baseId}-sec-sponsorlar`} className={styles.sectionTitle}>Sponsorlar</h2>
              <p className={styles.sectionLead}>Etkinliğe destek veren kurum veya topluluklar.</p>
            </div>
            <SponsorsEditor
              idPrefix={baseId}
              items={draft.sponsors}
              errors={fieldErrors}
              disabled={busy}
              onChange={(next) => updateField('sponsors', next)}
            />
          </section>

          {/* 6. SSS */}
          <section id="sss" className={styles.editorSection} aria-labelledby={`${baseId}-sec-sss`}>
            <div className={styles.sectionHeader}>
              <h2 id={`${baseId}-sec-sss`} className={styles.sectionTitle}>SSS</h2>
              <p className={styles.sectionLead}>Katılımcıların sık sorduğu sorular ve yanıtları.</p>
            </div>
            <FaqsEditor
              idPrefix={baseId}
              items={draft.faqs}
              errors={fieldErrors}
              disabled={busy}
              onChange={(next) => updateField('faqs', next)}
            />
          </section>

          {/* 7. Görünüm */}
          <section id="gorunum" className={styles.editorSection} aria-labelledby={`${baseId}-sec-gorunum`}>
            <div className={styles.sectionHeader}>
              <h2 id={`${baseId}-sec-gorunum`} className={styles.sectionTitle}>Görünüm</h2>
              <p className={styles.sectionLead}>
                Bu ayarlar yalnızca bu etkinliğin sayfasını etkiler; diğer etkinliklerin görünümü değişmez.
              </p>
            </div>

            <div className={styles.themeSwatchRow} aria-label="Seçili renk özeti">
              {(
                [
                  ['Vurgu', draft.theme.accentColor],
                  ['Arka plan', draft.theme.backgroundColor],
                  ['Kart', draft.theme.surfaceColor],
                  ['Metin', draft.theme.textColor],
                ] as const
              ).map(([label, hex]) => (
                <span key={label} className={styles.swatchChip}>
                  <span className={styles.swatchBox} style={{ backgroundColor: hex }} aria-hidden="true" />
                  <span>{label}</span>
                  <span className={styles.colorHex}>{hex}</span>
                </span>
              ))}
            </div>

            <div className={styles.fieldGrid}>
              {(
                [
                  ['accentColor', 'Vurgu rengi'],
                  ['backgroundColor', 'Sayfa arka planı'],
                  ['surfaceColor', 'Kart yüzeyi'],
                  ['textColor', 'Metin rengi'],
                ] as const
              ).map(([key, label]) => {
                const inputId = fieldDomId(baseId, `theme.${key}`);
                const err = fieldErrors[`theme.${key}`];
                return (
                  <div key={key} className={styles.field}>
                    <label className={styles.fieldLabel} htmlFor={inputId}>{label}</label>
                    <div className={styles.colorRow}>
                      <input
                        id={inputId}
                        className={styles.colorInput}
                        type="color"
                        value={draft.theme[key]}
                        onChange={(e) => updateTheme(key, e.target.value)}
                        aria-invalid={Boolean(err)}
                        aria-describedby={err ? `${inputId}-err` : undefined}
                        disabled={busy}
                      />
                      <span className={styles.colorHex}>{draft.theme[key]}</span>
                    </div>
                    {err && <p id={`${inputId}-err`} className={styles.fieldError}>{err}</p>}
                  </div>
                );
              })}

              <div className={styles.field}>
                <label className={styles.fieldLabel} htmlFor={fieldDomId(baseId, 'theme.fontFamily')}>
                  Yazı tipi
                </label>
                <select
                  id={fieldDomId(baseId, 'theme.fontFamily')}
                  className={styles.select}
                  value={draft.theme.fontFamily}
                  onChange={(e) =>
                    updateTheme('fontFamily', e.target.value as EventTheme['fontFamily'])
                  }
                  disabled={busy}
                >
                  <option value="system">Sistem</option>
                  <option value="serif">Serif</option>
                  <option value="mono">Sabit genişlikli (Monospace)</option>
                  <option value="display">Başlık (Display)</option>
                </select>
              </div>

              <div className={styles.field}>
                <label className={styles.fieldLabel} htmlFor={fieldDomId(baseId, 'theme.homeLayout')}>
                  Sayfa düzeni
                </label>
                <select
                  id={fieldDomId(baseId, 'theme.homeLayout')}
                  className={styles.select}
                  value={draft.theme.homeLayout}
                  onChange={(e) =>
                    updateTheme('homeLayout', e.target.value as EventTheme['homeLayout'])
                  }
                  disabled={busy}
                >
                  <option value="hero">Geniş vitrin</option>
                  <option value="compact">Kompakt</option>
                  <option value="editorial">Editoryal</option>
                </select>
              </div>

              {(
                [
                  ['logoPath', 'Logo dosya yolu', '/events/logo.svg'],
                  ['coverPath', 'Kapak görseli yolu', '/events/kapak.webp'],
                  ['backgroundPath', 'Arka plan görseli yolu', '/events/arka-plan.webp'],
                ] as const
              ).map(([key, label, placeholder]) => {
                const inputId = fieldDomId(baseId, `theme.${key}`);
                const err = fieldErrors[`theme.${key}`];
                return (
                  <div
                    key={key}
                    className={`${styles.field}${key === 'backgroundPath' ? ` ${styles.fieldWide}` : ''}`}
                  >
                    <label className={styles.fieldLabel} htmlFor={inputId}>
                      {label} <span className={styles.optionalHint}>(isteğe bağlı)</span>
                    </label>
                    <input
                      id={inputId}
                      className={styles.input}
                      maxLength={EVENT_LIMITS.assetPathMax}
                      value={draft.theme[key]}
                      onChange={(e) => updateTheme(key, e.target.value)}
                      placeholder={placeholder}
                      aria-invalid={Boolean(err)}
                      aria-describedby={err ? `${inputId}-err` : `${inputId}-help`}
                      disabled={busy}
                    />
                    {err ? (
                      <p id={`${inputId}-err`} className={styles.fieldError}>{err}</p>
                    ) : (
                      <p id={`${inputId}-help`} className={styles.fieldHelp}>
                        Site içine eklenmiş yerel görsel yolu (ör. {placeholder}).
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          </section>

          {/* 8. Yayın */}
          <section id="yayin" className={styles.editorSection} aria-labelledby={`${baseId}-sec-yayin`}>
            <div className={styles.sectionHeader}>
              <h2 id={`${baseId}-sec-yayin`} className={styles.sectionTitle}>Yayın</h2>
              <p className={styles.sectionLead}>
                Etkinliğin yayın durumunu ve ziyaretçi sayfasında hangi bölümlerin gösterileceğini seç.
              </p>
            </div>

            <div className={styles.fieldGrid}>
              <div className={styles.field}>
                <label className={styles.fieldLabel} htmlFor={fieldDomId(baseId, 'status')}>
                  Yayın durumu
                </label>
                <select
                  id={fieldDomId(baseId, 'status')}
                  className={styles.select}
                  value={draft.status}
                  onChange={(e) => updateField('status', e.target.value as EventStatus)}
                  aria-invalid={Boolean(fieldErrors.status)}
                  aria-describedby={`${fieldDomId(baseId, 'status')}-help`}
                  disabled={busy}
                >
                  {(['draft', 'published', 'archived'] as const).map((statusOption) => (
                    <option
                      key={statusOption}
                      value={statusOption}
                      disabled={!allowedStatuses.includes(statusOption)}
                    >
                      {formatEventStatusTr(statusOption)}
                    </option>
                  ))}
                </select>
                {fieldErrors.status ? (
                  <p id={`${fieldDomId(baseId, 'status')}-help`} className={styles.fieldError}>
                    {fieldErrors.status}
                  </p>
                ) : (
                  <p id={`${fieldDomId(baseId, 'status')}-help`} className={styles.fieldHelp}>
                    {baselineStatus === 'draft'
                      ? 'Taslak doğrudan arşive alınamaz; önce yayımlanır.'
                      : baselineStatus === 'archived'
                        ? 'Arşivdeki etkinlik yeniden yayımlanmadan önce taslağa alınmalıdır.'
                        : 'Yayındaki etkinlik taslağa çekilebilir veya arşive taşınabilir.'}
                  </p>
                )}
              </div>
              <div className={styles.field}>
                <span className={styles.fieldLabel}>Ön izleme</span>
                <div>
                  <Link
                    className={styles.btnSecondary}
                    href={`/organizer/events/${event.slug}/preview`}
                  >
                    Yayın ön izlemesini aç
                  </Link>
                </div>
                <p className={styles.fieldHelp}>Kaydedilmiş son sürümü ziyaretçi gözüyle gösterir.</p>
              </div>
            </div>

            <div className={styles.checkboxGrid} role="group" aria-label="Görünürlük seçenekleri">
              {(
                [
                  ['public', 'Ziyaretçilere açık'],
                  ['showCountdown', 'Geri sayımı göster'],
                  ['showSponsors', 'Sponsorları göster'],
                  ['showInstructors', 'Eğitmenleri göster'],
                  ['showOrganizers', 'Organizatörleri göster'],
                ] as const
              ).map(([key, label]) => (
                <label key={key} className={styles.checkboxLabel}>
                  <input
                    type="checkbox"
                    checked={draft.visibility[key]}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      setDraft((prev) => ({
                        ...prev,
                        visibility: { ...prev.visibility, [key]: checked },
                      }));
                      setStatusMessage('');
                    }}
                    disabled={busy}
                  />
                  <span>{label}</span>
                </label>
              ))}
            </div>
          </section>

          {/* Her zaman ulaşılabilir kaydet çubuğu */}
          <div className={styles.stickySaveBar}>
            <div className={styles.saveBarStatus}>
              <span
                className={`${styles.saveBarIndicator}${isDirty ? ` ${styles.saveBarIndicatorDirty}` : ''}`}
              >
                <span
                  className={`${styles.statusDot}${isDirty ? ` ${styles.statusDotDirty}` : ''}`}
                  aria-hidden="true"
                />
                {isDirty ? 'Kaydedilmemiş değişiklikler var' : 'Tüm değişiklikler kaydedildi'}
              </span>
              {statusMessage && (
                <p className={styles.bannerSuccess} role="status">{statusMessage}</p>
              )}
              {errorMessage && !hasConflict && (
                <p className={styles.bannerError} role="alert">{errorMessage}</p>
              )}
            </div>
            <div className={styles.saveBarActions}>
              <button className={styles.btnPrimary} type="submit" disabled={busy}>
                {busy ? 'Kaydediliyor…' : 'Ayarları kaydet'}
              </button>
            </div>
          </div>
        </form>

        {/* Bağımsız yeni etkinlik kopyalama bölümü */}
        <section id="kopyala" className={styles.editorSection} aria-labelledby={`${baseId}-sec-kopyala`}>
          <div className={styles.sectionHeader}>
            <h2 id={`${baseId}-sec-kopyala`} className={styles.sectionTitle}>Bu etkinlikten kopyala</h2>
            <p className={styles.sectionLead}>
              Ayarları ve görünümü temel alarak yeni bir taslak etkinlik oluşturur. Kaynak etkinlik değişmez.
            </p>
          </div>
          <form className={styles.fieldGrid} onSubmit={copy} noValidate>
            <div className={styles.field}>
              <label className={styles.fieldLabel} htmlFor={`${baseId}-copyName`}>Yeni etkinlik adı</label>
              <input
                id={`${baseId}-copyName`}
                className={styles.input}
                name="copyName"
                maxLength={EVENT_LIMITS.nameMax}
                value={copyName}
                onChange={(e) => {
                  setCopyName(e.target.value);
                  setCopyErrors((prev) => clearErrorPrefixes(prev, ['copyName']));
                }}
                aria-invalid={Boolean(copyErrors.copyName)}
                aria-describedby={copyErrors.copyName ? `${baseId}-copyName-err` : undefined}
                disabled={copyBusy}
                required
              />
              {copyErrors.copyName && (
                <p id={`${baseId}-copyName-err`} className={styles.fieldError}>{copyErrors.copyName}</p>
              )}
            </div>

            <div className={styles.field}>
              <label className={styles.fieldLabel} htmlFor={`${baseId}-copyEventDate`}>Etkinlik tarihi</label>
              <input
                id={`${baseId}-copyEventDate`}
                className={styles.input}
                name="copyEventDate"
                type="date"
                value={copyEventDate}
                onChange={(e) => handleCopyDateChange(e.target.value)}
                aria-invalid={Boolean(copyErrors.copyEventDate)}
                aria-describedby={copyErrors.copyEventDate ? `${baseId}-copyEventDate-err` : undefined}
                disabled={copyBusy}
                required
              />
              {copyErrors.copyEventDate && (
                <p id={`${baseId}-copyEventDate-err`} className={styles.fieldError}>{copyErrors.copyEventDate}</p>
              )}
            </div>

            <div className={styles.field}>
              <label className={styles.fieldLabel} htmlFor={`${baseId}-copyYear`}>Yeni yıl</label>
              <input
                id={`${baseId}-copyYear`}
                className={styles.input}
                name="copyYear"
                type="number"
                inputMode="numeric"
                min={EVENT_LIMITS.yearMin}
                max={EVENT_LIMITS.yearMax}
                value={copyYear}
                onChange={(e) => {
                  setCopyYear(e.target.value);
                  setCopyYearEdited(e.target.value.trim().length > 0);
                  setCopyErrors((prev) => clearErrorPrefixes(prev, ['copyYear']));
                }}
                placeholder="Tarihten otomatik dolar"
                aria-invalid={Boolean(copyErrors.copyYear)}
                aria-describedby={copyErrors.copyYear ? `${baseId}-copyYear-err` : undefined}
                disabled={copyBusy}
                required
              />
              {copyErrors.copyYear && (
                <p id={`${baseId}-copyYear-err`} className={styles.fieldError}>{copyErrors.copyYear}</p>
              )}
            </div>

            <div className={styles.field}>
              <label className={styles.fieldLabel} htmlFor={`${baseId}-copySlug`}>
                Bağlantı adı <span className={styles.optionalHint}>(isteğe bağlı)</span>
              </label>
              <input
                id={`${baseId}-copySlug`}
                className={styles.input}
                name="copySlug"
                maxLength={EVENT_LIMITS.slugMax}
                value={copySlug}
                onChange={(e) => {
                  setCopySlug(e.target.value);
                  setCopyErrors((prev) => clearErrorPrefixes(prev, ['copySlug']));
                }}
                placeholder="Boş bırakılırsa otomatik oluşur"
                aria-invalid={Boolean(copyErrors.copySlug)}
                aria-describedby={copyErrors.copySlug ? `${baseId}-copySlug-err` : undefined}
                disabled={copyBusy}
              />
              {copyErrors.copySlug && (
                <p id={`${baseId}-copySlug-err`} className={styles.fieldError}>{copyErrors.copySlug}</p>
              )}
            </div>

            {copyMessage && (
              <p className={`${styles.bannerError} ${styles.fieldWide}`} role="alert">
                {copyMessage}
              </p>
            )}

            <div className={`${styles.formActionsRow} ${styles.fieldWide}`}>
              <button className={styles.btnSecondary} type="submit" disabled={copyBusy}>
                {copyBusy ? 'Kopyalanıyor…' : 'Taslak kopyasını oluştur'}
              </button>
            </div>
          </form>
        </section>
      </div>
    </div>
  );
}
