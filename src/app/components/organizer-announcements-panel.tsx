'use client';

import { useState, type FormEvent } from 'react';
import type { EventRoleCode } from '@/lib/auth/roles';
import {
  ALLOWED_TEMPLATE_FIELDS,
  ANNOUNCEMENT_ROLE_LABELS,
  ANNOUNCEMENT_TARGET_ROLES,
  formatIstanbulDateTime,
  type OrganizerAnnouncementRecord,
  type ReminderSettingRecord,
} from '@/lib/announcements/announcement-types';
import styles from '@/app/components/community-budget.module.css';

type DashboardData = {
  event: { id: string; slug: string; name: string };
  announcements: OrganizerAnnouncementRecord[];
  reminders: ReminderSettingRecord[];
  outboxSummary: { pending: number; sent: number; retryScheduled: number; failed: number };
};

type Props = {
  slug: string;
  initial: DashboardData;
};

const STATUS_LABELS: Record<string, string> = {
  draft: 'Taslak',
  scheduled: 'Zamanlandı',
  published: 'Yayımlandı',
  cancelled: 'İptal edildi',
  withdrawn: 'Geri çekildi',
};

function toIstanbulInputValue(iso: string | null): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Istanbul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date);
  const pick = (t: string) => parts.find((p) => p.type === t)?.value ?? '00';
  const hour = pick('hour') === '24' ? '00' : pick('hour');
  return `${pick('year')}-${pick('month')}-${pick('day')}T${hour}:${pick('minute')}`;
}

export function OrganizerAnnouncementsPanel({ slug, initial }: Props) {
  const [data, setData] = useState(initial);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [busy, setBusy] = useState(false);

  // Composer state (preserved on 409 / validation error!)
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingRevision, setEditingRevision] = useState<number>(1);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [targetRoles, setTargetRoles] = useState<EventRoleCode[]>(['participant']);
  const [mode, setMode] = useState<'draft' | 'scheduled' | 'published'>('draft');
  const [scheduledFor, setScheduledFor] = useState('');

  // Withdraw reason map
  const [withdrawReasons, setWithdrawReasons] = useState<Record<string, string>>({});

  async function refresh() {
    const res = await fetch(`/api/events/${encodeURIComponent(slug)}/announcements?scope=organizer`, {
      cache: 'no-store',
    });
    if (!res.ok) {
      const json = await res.json().catch(() => null);
      throw new Error(json?.error?.message || 'Veriler yenilenemedi.');
    }
    setData(await res.json());
  }

  function toggleRole(role: EventRoleCode) {
    setTargetRoles((prev) =>
      prev.includes(role) ? prev.filter((item) => item !== role) : [...prev, role],
    );
  }

  function resetComposer() {
    setEditingId(null);
    setEditingRevision(1);
    setTitle('');
    setBody('');
    setTargetRoles(['participant']);
    setMode('draft');
    setScheduledFor('');
  }

  function startEdit(item: OrganizerAnnouncementRecord) {
    setEditingId(item.id);
    setEditingRevision(item.revision);
    setTitle(item.title);
    setBody(item.body);
    setTargetRoles(item.targetRoles);
    setMode(item.status === 'scheduled' ? 'scheduled' : 'draft');
    setScheduledFor(toIstanbulInputValue(item.scheduledFor));
    setError('');
    setSuccess('');
  }

  async function handleSaveAnnouncement(event: FormEvent) {
    event.preventDefault();
    setError('');
    setSuccess('');
    setBusy(true);
    try {
      const url = editingId
        ? `/api/events/${encodeURIComponent(slug)}/announcements/${encodeURIComponent(editingId)}`
        : `/api/events/${encodeURIComponent(slug)}/announcements`;
      const method = editingId ? 'PATCH' : 'POST';
      const payload = editingId
        ? { action: 'update', revision: editingRevision, title, body, targetRoles, mode, scheduledFor }
        : { title, body, targetRoles, mode, scheduledFor };

      const res = await fetch(url, {
        method,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        // Keep typed text in state on 409/400 so organizer never loses work.
        throw new Error(json?.error?.message || 'Duyuru kaydedilemedi.');
      }
      resetComposer();
      await refresh();
      setSuccess(editingId ? 'Duyuru güncellendi.' : 'Duyuru kaydedildi.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'İşlem başarısız.');
    } finally {
      setBusy(false);
    }
  }

  async function handleCancel(item: OrganizerAnnouncementRecord) {
    setError('');
    setSuccess('');
    setBusy(true);
    try {
      const res = await fetch(
        `/api/events/${encodeURIComponent(slug)}/announcements/${encodeURIComponent(item.id)}`,
        {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ action: 'cancel', revision: item.revision, reason: 'Organizatör tarafından iptal edildi.' }),
        },
      );
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error?.message || 'İptal edilemedi.');
      await refresh();
      setSuccess('Duyuru iptal edildi.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'İşlem başarısız.');
    } finally {
      setBusy(false);
    }
  }

  async function handleWithdraw(item: OrganizerAnnouncementRecord) {
    const reason = (withdrawReasons[item.id] ?? '').trim();
    if (!reason) {
      setError('Geri çekmek için gerekçe yazmalısınız.');
      return;
    }
    setError('');
    setSuccess('');
    setBusy(true);
    try {
      const res = await fetch(
        `/api/events/${encodeURIComponent(slug)}/announcements/${encodeURIComponent(item.id)}`,
        {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ action: 'withdraw', revision: item.revision, reason }),
        },
      );
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error?.message || 'Geri çekilemedi.');
      setWithdrawReasons((prev) => ({ ...prev, [item.id]: '' }));
      await refresh();
      setSuccess('Duyuru gerekçesiyle geri çekildi ve geçmişe kaydedildi.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'İşlem başarısız.');
    } finally {
      setBusy(false);
    }
  }

  async function handleDispatchOutbox() {
    setError('');
    setSuccess('');
    setBusy(true);
    try {
      const res = await fetch(`/api/events/${encodeURIComponent(slug)}/announcements/dispatch`, {
        method: 'POST',
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error?.message || 'İletiler işlenemedi.');
      await refresh();
      setSuccess(
        `Sıraya alındı: ${json.announcementsQueued} duyuru, ${json.remindersQueued} hatırlatma. İşlenen yerel ileti: ${json.outbox?.sent ?? 0}.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'İşlem başarısız.');
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveReminder(reminder: ReminderSettingRecord) {
    setError('');
    setSuccess('');
    setBusy(true);
    try {
      const res = await fetch(`/api/events/${encodeURIComponent(slug)}/announcements/reminders`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          reminderType: reminder.reminderType,
          enabled: reminder.enabled,
          leadMinutes: reminder.leadMinutes,
          subjectTemplate: reminder.subjectTemplate,
          bodyTemplate: reminder.bodyTemplate,
          revision: reminder.revision,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error?.message || 'Hatırlatma kaydedilemedi.');
      await refresh();
      setSuccess(`${reminder.label} ayarları kaydedildi.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'İşlem başarısız.');
    } finally {
      setBusy(false);
    }
  }

  function updateLocalReminder(index: number, patch: Partial<ReminderSettingRecord>) {
    setData((prev) => ({
      ...prev,
      reminders: prev.reminders.map((r, i) => (i === index ? { ...r, ...patch } : r)),
    }));
  }

  return (
    <div className={styles.pageWrap}>
      <div className={styles.headerRow}>
        <div>
          <h1 className={styles.pageTitle}>Duyuru ve hatırlatma yönetimi</h1>
          <p className={styles.pageLead}>
            {data.event.name} · Zamanlar Türkiye saatine (TRT) göredir; e-postalar yalnız yerel sentetik sırada bekler.
          </p>
        </div>
        <button type="button" className="btn btn-primary" onClick={handleDispatchOutbox} disabled={busy}>
          Zamanı gelen iletileri işle
        </button>
      </div>

      {error && (
        <p className={styles.noticeError} role="alert">
          {error}
        </p>
      )}
      {success && (
        <p className={styles.noticeSuccess} role="status">
          {success}
        </p>
      )}

      <div className={styles.kpiGrid}>
        <div className={styles.kpiCard}>
          <span className={styles.kpiLabel}>Bekleyen ileti</span>
          <span className={styles.kpiValue}>{data.outboxSummary.pending}</span>
        </div>
        <div className={styles.kpiCard}>
          <span className={styles.kpiLabel}>Yerel kutuya iletilen</span>
          <span className={styles.kpiValue}>{data.outboxSummary.sent}</span>
        </div>
        <div className={styles.kpiCard}>
          <span className={styles.kpiLabel}>Yeniden denenecek</span>
          <span className={styles.kpiValue}>{data.outboxSummary.retryScheduled}</span>
        </div>
        <div className={styles.kpiCard}>
          <span className={styles.kpiLabel}>Hatalı ileti</span>
          <span className={styles.kpiValue}>{data.outboxSummary.failed}</span>
        </div>
      </div>

      <section className={styles.panel} aria-labelledby="announcement-form-title">
        <h2 id="announcement-form-title" className={styles.panelTitle}>
          {editingId ? 'Yayımlanmamış duyuruyu düzenle' : 'Yeni duyuru oluştur'}
        </h2>
        <form className={styles.formGrid} onSubmit={handleSaveAnnouncement}>
          <label className={`${styles.field} ${styles.fieldWide}`}>
            Başlık
            <input
              className={styles.input}
              type="text"
              maxLength={200}
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </label>
          <label className={`${styles.field} ${styles.fieldWide}`}>
            Duyuru metni
            <textarea
              className={styles.textarea}
              maxLength={8000}
              required
              value={body}
              onChange={(e) => setBody(e.target.value)}
            />
          </label>
          <div className={`${styles.field} ${styles.fieldWide}`}>
            <span>Hedef roller</span>
            <div className={styles.checkboxRow}>
              {ANNOUNCEMENT_TARGET_ROLES.map((role) => (
                <label key={role} className={styles.checkboxLabel}>
                  <input
                    type="checkbox"
                    checked={targetRoles.includes(role)}
                    onChange={() => toggleRole(role)}
                  />
                  {ANNOUNCEMENT_ROLE_LABELS[role]}
                </label>
              ))}
            </div>
          </div>
          <label className={styles.field}>
            Yayın türü
            <select
              className={styles.select}
              value={mode}
              onChange={(e) => setMode(e.target.value as 'draft' | 'scheduled' | 'published')}
            >
              <option value="draft">Taslak</option>
              <option value="scheduled">Zamanlanmış</option>
              <option value="published">Hemen yayımla</option>
            </select>
          </label>
          {mode === 'scheduled' && (
            <label className={styles.field}>
              Yayın zamanı (Türkiye saati)
              <input
                className={styles.input}
                type="datetime-local"
                required
                value={scheduledFor}
                onChange={(e) => setScheduledFor(e.target.value)}
              />
            </label>
          )}
          <div className={`${styles.actions} ${styles.fieldWide}`}>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy ? 'Kaydediliyor...' : editingId ? 'Güncellemeyi kaydet' : 'Duyuruyu kaydet'}
            </button>
            {editingId && (
              <button type="button" className="btn btn-ghost" onClick={resetComposer}>
                Düzenlemekten vazgeç
              </button>
            )}
          </div>
        </form>
      </section>

      <section className={styles.panel} aria-labelledby="announcement-list-title">
        <h2 id="announcement-list-title" className={styles.panelTitle}>Duyurular</h2>
        {data.announcements.length === 0 ? (
          <p className={styles.emptyState}>Henüz duyuru oluşturulmadı.</p>
        ) : (
          <div className={styles.cardList}>
            {data.announcements.map((item) => {
              const isEditable =
                item.effectiveStatus === 'draft' || item.effectiveStatus === 'scheduled';
              const isLive = item.effectiveStatus === 'published';
              return (
                <article key={item.id} className={styles.card}>
                  <div className={styles.headerRow}>
                    <h3 className={styles.subTitle}>{item.title}</h3>
                    <span
                      className={`${styles.badge} ${
                        item.effectiveStatus === 'published'
                          ? styles.badgeLive
                          : item.effectiveStatus === 'withdrawn' || item.effectiveStatus === 'cancelled'
                            ? styles.badgeDanger
                            : styles.badgeDraft
                      }`}
                    >
                      {STATUS_LABELS[item.effectiveStatus] ?? item.effectiveStatus}
                    </span>
                  </div>
                  <div className={styles.metaRow}>
                    <span>Oluşturan: {item.createdByName}</span>
                    <span>Okunma: {item.readCount}</span>
                    <span>
                      Roller: {item.targetRoles.map((r) => ANNOUNCEMENT_ROLE_LABELS[r] ?? r).join(', ')}
                    </span>
                    {item.scheduledFor && <span>Zamanlı: {formatIstanbulDateTime(item.scheduledFor)}</span>}
                    {item.publishedAt && <span>Yayın: {formatIstanbulDateTime(item.publishedAt)}</span>}
                  </div>
                  <p className={styles.bodyText}>{item.body}</p>
                  {item.withdrawReason && (
                    <p className={styles.noticeError}>Geri çekme gerekçesi: {item.withdrawReason}</p>
                  )}
                  {isEditable && (
                    <div className={styles.actions}>
                      <button
                        type="button"
                        className={`btn btn-ghost ${styles.btnSmall}`}
                        onClick={() => startEdit(item)}
                      >
                        Düzenle
                      </button>
                      <button
                        type="button"
                        className={`btn btn-ghost ${styles.btnSmall}`}
                        onClick={() => handleCancel(item)}
                        disabled={busy}
                      >
                        İptal et
                      </button>
                    </div>
                  )}
                  {isLive && (
                    <div className={styles.actions}>
                      <input
                        className={styles.input}
                        style={{ maxWidth: 320 }}
                        type="text"
                        placeholder="Geri çekme gerekçesi"
                        aria-label={`${item.title} geri çekme gerekçesi`}
                        value={withdrawReasons[item.id] ?? ''}
                        onChange={(e) =>
                          setWithdrawReasons((prev) => ({ ...prev, [item.id]: e.target.value }))
                        }
                      />
                      <button
                        type="button"
                        className={`btn btn-ghost ${styles.btnSmall}`}
                        onClick={() => handleWithdraw(item)}
                        disabled={busy}
                      >
                        Gerekçeyle geri çek
                      </button>
                    </div>
                  )}
                  {item.history.length > 0 && (
                    <div className={styles.historyList}>
                      <strong>Geçmiş</strong>
                      {item.history.map((h) => (
                        <div key={h.id}>
                          {h.action} · {h.actorName} · {formatIstanbulDateTime(h.createdAt)}
                          {h.reason ? ` — ${h.reason}` : ''}
                        </div>
                      ))}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>

      <section className={styles.panel} aria-labelledby="reminders-title">
        <h2 id="reminders-title" className={styles.panelTitle}>Otomatik hatırlatma ayarları</h2>
        <p className={styles.pageLead}>
          İzinli şablon alanları: {ALLOWED_TEMPLATE_FIELDS.map((f) => `{${f}}`).join(', ')}. Tamamlanmış işlemler için hatırlatma gönderilmez.
        </p>
        <div className={styles.cardList}>
          {data.reminders.map((rem, idx) => (
            <article key={rem.reminderType} className={styles.card}>
              <div className={styles.headerRow}>
                <h3 className={styles.subTitle}>{rem.label}</h3>
                {!rem.supported && <span className={styles.badge}>Sonraki faz (W05-G01)</span>}
              </div>
              <div className={styles.formGrid}>
                <label className={styles.checkboxLabel}>
                  <input
                    type="checkbox"
                    disabled={!rem.supported}
                    checked={rem.enabled}
                    onChange={(e) => updateLocalReminder(idx, { enabled: e.target.checked })}
                  />
                  Etkin
                </label>
                <label className={styles.field}>
                  Kaç dakika önce gönderilsin?
                  <input
                    className={styles.input}
                    type="number"
                    min={15}
                    max={43200}
                    disabled={!rem.supported}
                    value={rem.leadMinutes}
                    onChange={(e) =>
                      updateLocalReminder(idx, { leadMinutes: Number(e.target.value) || 15 })
                    }
                  />
                </label>
                <label className={`${styles.field} ${styles.fieldWide}`}>
                  Konu şablonu
                  <input
                    className={styles.input}
                    type="text"
                    maxLength={200}
                    disabled={!rem.supported}
                    value={rem.subjectTemplate}
                    onChange={(e) => updateLocalReminder(idx, { subjectTemplate: e.target.value })}
                  />
                </label>
                <label className={`${styles.field} ${styles.fieldWide}`}>
                  Metin şablonu
                  <textarea
                    className={styles.textarea}
                    maxLength={4000}
                    disabled={!rem.supported}
                    value={rem.bodyTemplate}
                    onChange={(e) => updateLocalReminder(idx, { bodyTemplate: e.target.value })}
                  />
                </label>
              </div>
              {rem.supported && (
                <div className={styles.actions}>
                  <button
                    type="button"
                    className={`btn btn-primary ${styles.btnSmall}`}
                    disabled={busy}
                    onClick={() => handleSaveReminder(rem)}
                  >
                    Hatırlatmayı kaydet
                  </button>
                </div>
              )}
            </article>
          ))}
        </div>
      </section>
    </div>
  );
}
