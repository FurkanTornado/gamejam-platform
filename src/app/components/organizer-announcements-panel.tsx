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
import { mergeDraft } from '@/lib/forms/conflict-merge';
import styles from '@/app/components/community-budget.module.css';
import { ConflictNotice } from '@/app/components/conflict-notice';
import { useRecordForm, type RecordEdit, type RecordVersion } from '@/app/components/use-record-form';

type DashboardData = {
  event: { id: string; slug: string; name: string };
  announcements: OrganizerAnnouncementRecord[];
  reminders: ReminderSettingRecord[];
  outboxSummary: { pending: number; sent: number; retryScheduled: number; failed: number; cancelled: number };
  queueWaiting: number;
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

const HISTORY_LABELS: Record<string, string> = {
  created: 'Oluşturuldu',
  updated: 'Güncellendi',
  published: 'Yayımlandı',
  cancelled: 'İptal edildi',
  withdrawn: 'Geri çekildi',
};

type ComposerValues = {
  title: string;
  body: string;
  targetRoles: EventRoleCode[];
  mode: 'draft' | 'scheduled' | 'published';
  scheduledFor: string;
};

const emptyComposer = (): ComposerValues => ({
  title: '', body: '', targetRoles: ['participant'], mode: 'draft', scheduledFor: '',
});

const COMPOSER_LABELS = {
  title: 'Başlık', body: 'Duyuru metni', targetRoles: 'Hedef roller', mode: 'Yayın türü', scheduledFor: 'Yayın zamanı',
};

const MODE_LABELS: Record<string, string> = { draft: 'Taslak', scheduled: 'Zamanlanmış', published: 'Hemen yayımla' };

function formatComposerValue(key: keyof ComposerValues, value: unknown): string {
  if (key === 'targetRoles') return (value as EventRoleCode[]).map((r) => ANNOUNCEMENT_ROLE_LABELS[r]).join(', ');
  if (key === 'mode') return MODE_LABELS[String(value)] ?? String(value);
  return String(value) || '(boş)';
}

type ReminderValues = { enabled: boolean; leadMinutes: string; subjectTemplate: string; bodyTemplate: string };
type ReminderDraft = { base: ReminderValues; values: ReminderValues; revision: number; conflict: RecordVersion<ReminderValues> | null };

const REMINDER_FIELD_LABELS = {
  enabled: 'Etkin', leadMinutes: 'Kaç dakika önce', subjectTemplate: 'Konu şablonu', bodyTemplate: 'Metin şablonu',
};

function reminderVersion(reminder: ReminderSettingRecord): RecordVersion<ReminderValues> {
  return {
    revision: reminder.revision,
    values: {
      enabled: reminder.enabled,
      leadMinutes: String(reminder.leadMinutes),
      subjectTemplate: reminder.subjectTemplate,
      bodyTemplate: reminder.bodyTemplate,
    },
  };
}

function composerVersion(item: OrganizerAnnouncementRecord): RecordVersion<ComposerValues> {
  return {
    revision: item.revision,
    values: {
      title: item.title,
      body: item.body,
      targetRoles: item.targetRoles,
      mode: item.status === 'scheduled' ? 'scheduled' : 'draft',
      scheduledFor: toIstanbulInputValue(item.scheduledFor),
    },
  };
}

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

  // Typed text is never cleared by a failed save; see useRecordForm for conflicts.
  const composer = useRecordForm<ComposerValues>(emptyComposer);
  const { title, body, targetRoles, mode, scheduledFor } = composer.values;
  const editingId = composer.edit?.id ?? null;
  const [reminderDrafts, setReminderDrafts] = useState<Record<string, ReminderDraft | undefined>>({});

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
    const next = (await res.json()) as DashboardData;
    setData(next);
    return next;
  }

  function toggleRole(role: EventRoleCode) {
    composer.set({
      targetRoles: targetRoles.includes(role)
        ? targetRoles.filter((item) => item !== role)
        : [...targetRoles, role],
    });
  }

  function startEdit(item: OrganizerAnnouncementRecord) {
    composer.start(item.id, composerVersion(item));
    setError('');
    setSuccess('');
  }

  async function saveAnnouncement(values: ComposerValues, edit: RecordEdit<ComposerValues> | null) {
    setError('');
    setSuccess('');
    setBusy(true);
    try {
      const base = `/api/events/${encodeURIComponent(slug)}/announcements`;
      const res = await fetch(edit ? `${base}/${encodeURIComponent(edit.id)}` : base, {
        method: edit ? 'PATCH' : 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(edit ? { action: 'update', revision: edit.revision, ...values } : values),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        if (edit && (res.status === 409 || res.status === 404)) {
          const fresh = await refresh();
          const item = fresh.announcements.find((a) => a.id === edit.id);
          const editable = item && (item.effectiveStatus === 'draft' || item.effectiveStatus === 'scheduled');
          composer.detectConflict(edit, editable ? composerVersion(item) : null);
        }
        throw new Error(json?.error?.message || 'Duyuru kaydedilemedi.');
      }
      composer.reset();
      await refresh();
      setSuccess(edit ? 'Duyuru güncellendi.' : 'Duyuru kaydedildi.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'İşlem başarısız.');
    } finally {
      setBusy(false);
    }
  }

  function handleSaveAnnouncement(event: FormEvent) {
    event.preventDefault();
    void saveAnnouncement(composer.values, composer.edit);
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
      setSuccess(
        `Duyuru gerekçesiyle geri çekildi ve geçmişe kaydedildi. İptal edilen bekleyen ileti: ${json.cancelledMessages ?? 0}.`,
      );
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
      const left =
        json.remaining > 0
          ? `${json.remaining} ileti hâlâ bekliyor; göndermek için düğmeye yeniden basın.`
          : 'Bekleyen ileti kalmadı.';
      setSuccess(
        `Sıraya alındı: ${json.announcementsQueued} duyuru, ${json.remindersQueued} hatırlatma. Bu basışta gönderilen: ${json.outbox?.sent ?? 0}. ${left}`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'İşlem başarısız.');
    } finally {
      setBusy(false);
    }
  }

  async function saveReminder(reminder: ReminderSettingRecord, draft: ReminderDraft) {
    const type = reminder.reminderType;
    setError('');
    setSuccess('');
    setBusy(true);
    try {
      const res = await fetch(`/api/events/${encodeURIComponent(slug)}/announcements/reminders`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          reminderType: type,
          ...draft.values,
          leadMinutes: Number(draft.values.leadMinutes),
          revision: draft.revision,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        if (res.status === 409) {
          const fresh = await refresh();
          const item = fresh.reminders.find((r) => r.reminderType === type);
          if (item && item.revision !== draft.revision) {
            setReminderDrafts((prev) => ({ ...prev, [type]: { ...draft, conflict: reminderVersion(item) } }));
          }
        }
        throw new Error(json?.error?.message || 'Hatırlatma kaydedilemedi.');
      }
      await refresh();
      setReminderDrafts((prev) => ({ ...prev, [type]: undefined }));
      setSuccess(`${reminder.label} ayarları kaydedildi.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'İşlem başarısız.');
    } finally {
      setBusy(false);
    }
  }

  // Edits live apart from server data, so refreshing the page data never overwrites them.
  function draftOf(reminder: ReminderSettingRecord): ReminderDraft {
    const version = reminderVersion(reminder);
    return (
      reminderDrafts[reminder.reminderType] ??
      { base: version.values, values: version.values, revision: version.revision, conflict: null }
    );
  }

  function editReminder(reminder: ReminderSettingRecord, patch: Partial<ReminderValues>) {
    const draft = draftOf(reminder);
    setReminderDrafts((prev) => ({
      ...prev,
      [reminder.reminderType]: { ...draft, values: { ...draft.values, ...patch } },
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
        <div className={styles.kpiCard}>
          <span className={styles.kpiLabel}>İptal edilen ileti</span>
          <span className={styles.kpiValue}>{data.outboxSummary.cancelled}</span>
        </div>
      </div>

      <p className={styles.pageLead}>
        {data.queueWaiting > 0
          ? `${data.queueWaiting} ileti gönderilmeyi bekliyor. “Zamanı gelen iletileri işle” düğmesine hepsi gidene kadar yeniden basın.`
          : 'Sırada bekleyen ileti yok.'}{' '}
        Bir basışta en çok 20 ileti gönderilir; 5 dakikada en çok 10 kez basılabilir.
      </p>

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
              onChange={(e) => composer.set({ title: e.target.value })}
            />
          </label>
          <label className={`${styles.field} ${styles.fieldWide}`}>
            Duyuru metni
            <textarea
              className={styles.textarea}
              maxLength={8000}
              required
              value={body}
              onChange={(e) => composer.set({ body: e.target.value })}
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
              onChange={(e) => composer.set({ mode: e.target.value as ComposerValues['mode'] })}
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
                onChange={(e) => composer.set({ scheduledFor: e.target.value })}
              />
            </label>
          )}
          {composer.conflict && (
            <ConflictNotice
              mine={composer.values}
              current={composer.conflict.current?.values ?? null}
              labels={COMPOSER_LABELS}
              format={formatComposerValue}
              busy={busy}
              onSaveMine={() => {
                const next = composer.mergeMine();
                if (next) void saveAnnouncement(next.values, next.edit);
              }}
              onTakeCurrent={() => composer.takeCurrent()}
              onUseAsNew={() => composer.useAsNew()}
            />
          )}
          <div className={`${styles.actions} ${styles.fieldWide}`}>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy ? 'Kaydediliyor...' : editingId ? 'Güncellemeyi kaydet' : 'Duyuruyu kaydet'}
            </button>
            {editingId && (
              <button type="button" className="btn btn-ghost" onClick={composer.reset}>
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
                          {HISTORY_LABELS[h.action] ?? 'İşlem'} · {h.actorName} · {formatIstanbulDateTime(h.createdAt)}
                          {h.reason ? ` — ${h.reason}` : ''}
                          {h.cancelledMessages ? ` (${h.cancelledMessages} bekleyen ileti iptal edildi)` : ''}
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
          {data.reminders.map((rem) => {
            const draft = draftOf(rem);
            return (
            <article key={rem.reminderType} className={styles.card}>
              <div className={styles.headerRow}>
                <h3 className={styles.subTitle}>{rem.label}</h3>
                {!rem.supported && <span className={styles.badge}>Henüz kullanılamıyor</span>}
              </div>
              <div className={styles.formGrid}>
                <label className={styles.checkboxLabel}>
                  <input
                    type="checkbox"
                    disabled={!rem.supported}
                    checked={draft.values.enabled}
                    onChange={(e) => editReminder(rem, { enabled: e.target.checked })}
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
                    value={draft.values.leadMinutes}
                    onChange={(e) => editReminder(rem, { leadMinutes: e.target.value })}
                  />
                </label>
                <label className={`${styles.field} ${styles.fieldWide}`}>
                  Konu şablonu
                  <input
                    className={styles.input}
                    type="text"
                    maxLength={200}
                    disabled={!rem.supported}
                    value={draft.values.subjectTemplate}
                    onChange={(e) => editReminder(rem, { subjectTemplate: e.target.value })}
                  />
                </label>
                <label className={`${styles.field} ${styles.fieldWide}`}>
                  Metin şablonu
                  <textarea
                    className={styles.textarea}
                    maxLength={4000}
                    disabled={!rem.supported}
                    value={draft.values.bodyTemplate}
                    onChange={(e) => editReminder(rem, { bodyTemplate: e.target.value })}
                  />
                </label>
                {draft.conflict && (
                  <ConflictNotice
                    mine={draft.values}
                    current={draft.conflict.values}
                    labels={REMINDER_FIELD_LABELS}
                    busy={busy}
                    onSaveMine={() => {
                      const current = draft.conflict!;
                      const next = {
                        base: current.values,
                        values: mergeDraft(draft.base, draft.values, current.values),
                        revision: current.revision,
                        conflict: null,
                      };
                      setReminderDrafts((prev) => ({ ...prev, [rem.reminderType]: next }));
                      void saveReminder(rem, next);
                    }}
                    onTakeCurrent={() => setReminderDrafts((prev) => ({ ...prev, [rem.reminderType]: undefined }))}
                    onUseAsNew={() => undefined}
                  />
                )}
              </div>
              {rem.supported && (
                <div className={styles.actions}>
                  <button
                    type="button"
                    className={`btn btn-primary ${styles.btnSmall}`}
                    disabled={busy}
                    onClick={() => void saveReminder(rem, draft)}
                  >
                    Hatırlatmayı kaydet
                  </button>
                </div>
              )}
            </article>
            );
          })}
        </div>
      </section>
    </div>
  );
}
