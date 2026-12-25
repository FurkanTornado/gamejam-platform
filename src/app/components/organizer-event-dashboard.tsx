'use client';

import Link from 'next/link';
import { useId, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { DEFAULT_EVENT_SETTINGS, DEFAULT_EVENT_THEME, type GameJamEvent } from '@/lib/events/event';
import {
  EVENT_LIMITS,
  formatEventDateTrSafe,
  formatEventStatusTr,
  validateEventCreateDraft,
  type ValidationErrors,
} from '@/app/components/organizer-validation';
import styles from '@/app/components/organizer-screens.module.css';

type Props = { events: GameJamEvent[]; canCreate: boolean };

function statusBadgeClass(status: string): string {
  if (status === 'published') return `${styles.statusBadge} ${styles.statusPublished}`;
  if (status === 'draft') return `${styles.statusBadge} ${styles.statusDraft}`;
  if (status === 'archived') return `${styles.statusBadge} ${styles.statusArchived}`;
  return `${styles.statusBadge} ${styles.statusNeutral}`;
}

export function OrganizerEventDashboard({ events, canCreate }: Props) {
  const router = useRouter();
  const baseId = useId();
  const [name, setName] = useState('');
  const [eventDate, setEventDate] = useState('');
  const [year, setYear] = useState('');
  const [yearEditedManually, setYearEditedManually] = useState(false);
  const [description, setDescription] = useState('');
  const [fieldErrors, setFieldErrors] = useState<ValidationErrors>({});
  const [formMessage, setFormMessage] = useState('');
  const [busy, setBusy] = useState(false);

  function handleDateChange(nextDate: string) {
    setEventDate(nextDate);
    if (!yearEditedManually && /^\d{4}-/.test(nextDate)) {
      setYear(nextDate.slice(0, 4));
    }
    if (!nextDate && !yearEditedManually) {
      setYear('');
    }
    setFieldErrors((prev) => {
      if (!prev.eventDate && !prev.year) return prev;
      const next = { ...prev };
      delete next.eventDate;
      delete next.year;
      return next;
    });
  }

  function handleYearChange(nextYear: string) {
    setYear(nextYear);
    setYearEditedManually(nextYear.trim().length > 0);
    setFieldErrors((prev) => {
      if (!prev.year) return prev;
      const next = { ...prev };
      delete next.year;
      return next;
    });
  }

  async function createEvent(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setFormMessage('');

    const errors = validateEventCreateDraft({ name, year, eventDate, description });
    setFieldErrors(errors);
    const firstErrorKey = Object.keys(errors)[0];
    if (firstErrorKey) {
      const target = document.getElementById(`${baseId}-${firstErrorKey}`);
      target?.focus();
      setFormMessage('Lütfen işaretli alanları kontrol edin.');
      return;
    }

    setBusy(true);
    try {
      const response = await fetch('/api/organizer/events', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim(),
          year: Number(year),
          eventDate: eventDate.trim(),
          description: description.trim(),
          location: '',
          contactEmail: '',
          rules: '',
          registrationOpenDate: null,
          registrationCloseDate: null,
          settings: DEFAULT_EVENT_SETTINGS,
          theme: DEFAULT_EVENT_THEME,
        }),
      });
      const result = (await response.json()) as {
        event?: { slug: string };
        error?: { message?: string };
      };
      if (!response.ok || !result.event) {
        setFormMessage(result.error?.message ?? 'Etkinlik oluşturulamadı.');
        return;
      }
      router.push(`/organizer/events/${result.event.slug}`);
      router.refresh();
    } catch {
      setFormMessage('Etkinlik isteği tamamlanamadı. Lütfen tekrar deneyin.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={styles.dashboardStack}>
      <section className={styles.panel} aria-labelledby="managed-events-title">
        <div className={styles.panelHeading}>
          <div>
            <h2 id="managed-events-title" className={styles.panelTitle}>Yönettiğin etkinlikler</h2>
            <p className={styles.panelDescription}>
              Her etkinlik için ayarları düzenleyebilir, başvuruları inceleyebilir veya yayın öncesi ön izlemeye bakabilirsin.
            </p>
          </div>
          <span className={styles.countPill}>{events.length} etkinlik</span>
        </div>

        {events.length > 0 ? (
          <div className={styles.eventList}>
            {events.map((item) => (
              <article className={styles.eventRow} key={item.id}>
                <div className={styles.eventRowInfo}>
                  <div className={styles.eventRowMeta}>
                    <span className={statusBadgeClass(item.status)}>
                      {formatEventStatusTr(item.status)}
                    </span>
                    <span>{formatEventDateTrSafe(item.eventDate)}</span>
                  </div>
                  <h3 className={styles.eventRowTitle}>{item.name}</h3>
                </div>
                <div className={styles.eventRowActions}>
                  <Link className={styles.btnPrimary} href={`/organizer/events/${item.slug}`}>
                    Ayarlar
                  </Link>
                  <Link className={styles.btnSecondary} href={`/organizer/events/${item.slug}/applications`}>
                    Başvurular
                  </Link>
                  <Link className={styles.btnSecondary} href={`/organizer/events/${item.slug}/preview`}>
                    Ön izleme
                  </Link>
                  {item.status === 'published' && item.settings.visibility.public && (
                    <Link className={styles.btnSmall} href={`/events/${item.slug}`}>
                      Canlı sayfa
                    </Link>
                  )}
                </div>
              </article>
            ))}
          </div>
        ) : (
          <div className={styles.emptyState}>
            <p className={styles.emptyStateTitle}>Henüz yönettiğin bir etkinlik yok</p>
            <p className={styles.emptyStateText}>
              {canCreate
                ? 'Başlamak için aşağıdaki "Yeni etkinlik oluştur" formunu doldurup ilk taslağını kaydedebilirsin.'
                : 'Bu hesap henüz hiçbir etkinlikte organizatör olarak atanmadı. Bir etkinlik yönetmek için platform yöneticisinden yetki talep et.'}
            </p>
          </div>
        )}
      </section>

      {canCreate && (
        <section className={styles.panel} aria-labelledby="create-event-title">
          <div className={styles.panelHeading}>
            <div>
              <h2 id="create-event-title" className={styles.panelTitle}>Yeni etkinlik oluştur</h2>
              <p className={styles.panelDescription}>
                Etkinlik taslak olarak kaydedilir. Program, kişiler, sponsorlar ve görünüm ayarlarını sonraki adımda düzenleyebilirsin.
              </p>
            </div>
          </div>

          <form className={styles.fieldGrid} onSubmit={createEvent} noValidate>
            <div className={`${styles.field} ${styles.fieldWide}`}>
              <label className={styles.fieldLabel} htmlFor={`${baseId}-name`}>Etkinlik adı</label>
              <input
                id={`${baseId}-name`}
                className={styles.input}
                name="name"
                maxLength={EVENT_LIMITS.nameMax}
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  setFieldErrors((prev) => {
                    if (!prev.name) return prev;
                    const next = { ...prev };
                    delete next.name;
                    return next;
                  });
                }}
                aria-invalid={Boolean(fieldErrors.name)}
                aria-describedby={fieldErrors.name ? `${baseId}-name-err` : undefined}
                disabled={busy}
                required
              />
              {fieldErrors.name && (
                <p id={`${baseId}-name-err`} className={styles.fieldError}>{fieldErrors.name}</p>
              )}
            </div>

            <div className={styles.field}>
              <label className={styles.fieldLabel} htmlFor={`${baseId}-eventDate`}>Etkinlik tarihi</label>
              <input
                id={`${baseId}-eventDate`}
                className={styles.input}
                name="eventDate"
                type="date"
                value={eventDate}
                onChange={(e) => handleDateChange(e.target.value)}
                aria-invalid={Boolean(fieldErrors.eventDate)}
                aria-describedby={fieldErrors.eventDate ? `${baseId}-eventDate-err` : undefined}
                disabled={busy}
                required
              />
              {fieldErrors.eventDate && (
                <p id={`${baseId}-eventDate-err`} className={styles.fieldError}>{fieldErrors.eventDate}</p>
              )}
            </div>

            <div className={styles.field}>
              <label className={styles.fieldLabel} htmlFor={`${baseId}-year`}>Yıl</label>
              <input
                id={`${baseId}-year`}
                className={styles.input}
                name="year"
                type="number"
                inputMode="numeric"
                min={EVENT_LIMITS.yearMin}
                max={EVENT_LIMITS.yearMax}
                value={year}
                onChange={(e) => handleYearChange(e.target.value)}
                placeholder="Tarihten otomatik dolar"
                aria-invalid={Boolean(fieldErrors.year)}
                aria-describedby={
                  fieldErrors.year ? `${baseId}-year-err` : `${baseId}-year-help`
                }
                disabled={busy}
                required
              />
              {fieldErrors.year ? (
                <p id={`${baseId}-year-err`} className={styles.fieldError}>{fieldErrors.year}</p>
              ) : (
                <p id={`${baseId}-year-help`} className={styles.fieldHelp}>
                  Tarih seçildiğinde otomatik dolar; istersen değiştirebilirsin.
                </p>
              )}
            </div>

            <div className={`${styles.field} ${styles.fieldWide}`}>
              <label className={styles.fieldLabel} htmlFor={`${baseId}-description`}>Kısa açıklama</label>
              <textarea
                id={`${baseId}-description`}
                className={styles.textarea}
                name="description"
                rows={3}
                maxLength={EVENT_LIMITS.descriptionMax}
                value={description}
                onChange={(e) => {
                  setDescription(e.target.value);
                  setFieldErrors((prev) => {
                    if (!prev.description) return prev;
                    const next = { ...prev };
                    delete next.description;
                    return next;
                  });
                }}
                aria-invalid={Boolean(fieldErrors.description)}
                aria-describedby={fieldErrors.description ? `${baseId}-description-err` : undefined}
                disabled={busy}
                required
              />
              {fieldErrors.description && (
                <p id={`${baseId}-description-err`} className={styles.fieldError}>{fieldErrors.description}</p>
              )}
            </div>

            {formMessage && (
              <p className={`${styles.bannerError} ${styles.fieldWide}`} role="alert">
                {formMessage}
              </p>
            )}

            <div className={`${styles.formActionsRow} ${styles.fieldWide}`}>
              <button className={styles.btnPrimary} type="submit" disabled={busy}>
                {busy ? 'Oluşturuluyor…' : 'Taslak oluştur'}
              </button>
            </div>
          </form>
        </section>
      )}
    </div>
  );
}
