'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import QRCode from 'qrcode';
import styles from './training.module.css';

type AttendanceSummary = {
  threshold: number;
  denominator: number;
  attended: number;
  rate: number | null;
  belowThreshold: boolean;
};

type AttendanceHistoryEntry = {
  beforeStatus: string;
  afterStatus: string;
  beforeReason: string;
  afterReason: string;
  reason: string;
  changedAt: string;
  actor: string;
};

type Dashboard = {
  role: string;
  isParticipant?: boolean;
  threshold: number;
  attendanceSummary: AttendanceSummary;
  currentUserId: string;
  sessions: Array<Record<string, any>>;
  staffOptions: Array<{ userId: string; name: string; roleCode: string }>;
  participants: Array<{ userId: string; name: string }>;
  attendance: Array<Record<string, any>>;
};

type QrPrefillState = {
  trainingId: string;
  status: 'ready' | 'missing' | 'cancelled' | 'ineligible';
};

const labels: Record<string, string> = {
  present: 'Var',
  late: 'Geç katıldı',
  absent: 'Yok',
  excused: 'Mazeretli',
  instructor: 'Eğitmen',
  assistant: 'Yardımcı',
  scheduled: 'Planlandı',
  cancelled: 'İptal edildi',
};

const localDate = (value: string) => {
  const date = new Date(value);
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Europe/Istanbul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
    .format(date)
    .replace(' ', 'T');
};

const shownDate = (value: string) =>
  new Intl.DateTimeFormat('tr-TR', {
    timeZone: 'Europe/Istanbul',
    dateStyle: 'long',
    timeStyle: 'short',
  }).format(new Date(value));

const formatPercent = (value: number) =>
  new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 2 }).format(value);

const dateKey = (value: string) =>
  new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Europe/Istanbul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(value));

const initialMonth = (sessions: Array<Record<string, any>>) => {
  const date = sessions[0]?.startsAt ? new Date(sessions[0].startsAt) : new Date();
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Istanbul',
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(date);
  const year = parts.find((part) => part.type === 'year')?.value ?? '2026';
  const month = parts.find((part) => part.type === 'month')?.value ?? '01';
  return `${year}-${month}`;
};

type PendingQrEntry = {
  slug: string;
  trainingId: string;
  code: string;
};

let pendingQrInTab: PendingQrEntry | null = null;

export function savePendingQrForTab(slug: string, trainingId: string, code: string): void {
  pendingQrInTab = { slug, trainingId, code };
}

export function consumePendingQrForTab(slug: string): { trainingId: string; code: string } | null {
  const entry = pendingQrInTab;
  if (!entry) return null;
  pendingQrInTab = null;
  if (entry.slug !== slug) return null;
  return { trainingId: entry.trainingId, code: entry.code };
}

export function clearPendingQrForTab(): void {
  pendingQrInTab = null;
}

export type QrSubmitOutcome = 'success' | 'invalid_or_expired' | 'other';

export const NETWORK_ERROR_MESSAGE =
  'Bağlantı kurulamadı. İnternet bağlantınızı kontrol edip tekrar deneyin.';
export const SERVER_ERROR_MESSAGE =
  'Sunucu şu anda yanıt veremiyor. Lütfen biraz sonra tekrar deneyin.';

export function normalizeClientErrorMessage(error: unknown, fallback = 'İşlem başarısız.'): string {
  if (error instanceof TypeError) {
    return NETWORK_ERROR_MESSAGE;
  }
  if (error instanceof Error) {
    if (/failed to fetch|networkerror|load failed|fetch failed/i.test(error.message)) {
      return NETWORK_ERROR_MESSAGE;
    }
    if (error.message.trim()) {
      return error.message;
    }
  }
  return fallback;
}

export function isDefinitiveQrInvalidOrExpiredError(
  status: number,
  errorBody: { code?: unknown; message?: unknown } | null | undefined,
): boolean {
  if (status < 400 || status >= 500) return false;
  const code = typeof errorBody?.code === 'string' ? errorBody.code : '';
  const message = typeof errorBody?.message === 'string' ? errorBody.message : '';
  if (code === 'INVALID_TOKEN') return true;
  if (code === 'VALIDATION_ERROR' && /süresi dol|geçersiz veya yenilenmiş/i.test(message)) {
    return true;
  }
  return false;
}

export function shouldClearQrCode(outcome: QrSubmitOutcome, fromQrPrefill: boolean): boolean {
  if (outcome === 'success') return true;
  if (outcome === 'invalid_or_expired') return fromQrPrefill;
  return false;
}

export function hasPendingQrForTab(slug: string): boolean {
  return Boolean(pendingQrInTab && pendingQrInTab.slug === slug);
}

function clearHashFromAddressBar() {
  window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
}

function readQrFragment(): { trainingId: string; code: string } | 'invalid' | null {
  const rawHash = window.location.hash;
  if (!rawHash || rawHash === '#') return null;
  const params = new URLSearchParams(rawHash.slice(1));
  if (!params.has('training') && !params.has('code')) return null;
  const trainingId = params.get('training') ?? '';
  const code = params.get('code') ?? '';
  clearHashFromAddressBar();
  if (!/^[1-9]\d{0,18}$/.test(trainingId) || (trainingId.length === 19 && trainingId > '9223372036854775807')) {
    return 'invalid';
  }
  if (!code || code.length > 100 || /[\s\0]/.test(code)) {
    return 'invalid';
  }
  return { trainingId, code };
}

export function TrainingSignInNotice({ slug }: { slug: string }) {
  const [noticeState, setNoticeState] = useState<'none' | 'saved' | 'invalid'>('none');

  useEffect(() => {
    const consumeHash = () => {
      const parsed = readQrFragment();
      if (parsed === 'invalid') {
        clearPendingQrForTab();
        setNoticeState('invalid');
        return;
      }
      if (parsed) {
        savePendingQrForTab(slug, parsed.trainingId, parsed.code);
        setNoticeState('saved');
        return;
      }
      if (hasPendingQrForTab(slug)) {
        setNoticeState('saved');
      } else {
        clearPendingQrForTab();
        setNoticeState('none');
      }
    };
    consumeHash();
    window.addEventListener('hashchange', consumeHash);
    return () => window.removeEventListener('hashchange', consumeHash);
  }, [slug]);

  if (noticeState === 'invalid') {
    return (
      <p className={styles.error} role="alert">
        QR bağlantısı geçersiz veya eksik. Giriş yaptıktan sonra kodu elle girebilirsiniz.
      </p>
    );
  }

  if (noticeState !== 'saved') return null;

  return (
    <p className={styles.notice} role="status">
      QR yoklama kodu bu sekmede geçici olarak tutuldu ve adres çubuğundan temizlendi. Giriş
      yaptıktan sonra yoklama formuna hazır gelecektir; katılımınız siz düğmeye bastığınızda
      kaydedilir.
    </p>
  );
}

export function TrainingPanel({ slug, initial }: { slug: string; initial: Dashboard }) {
  const [data, setData] = useState(initial);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [mode, setMode] = useState<'list' | 'calendar'>('list');
  const [editing, setEditing] = useState<Record<string, any> | null>(null);
  const [calendarMonth, setCalendarMonth] = useState(() => initialMonth(initial.sessions));
  const [attendanceId, setAttendanceId] = useState('');
  const [roster, setRoster] = useState<Array<Record<string, any>>>([]);
  const [historyByUser, setHistoryByUser] = useState<Record<string, AttendanceHistoryEntry[]>>({});
  const [openHistory, setOpenHistory] = useState<Record<string, boolean>>({});
  const [loadingHistory, setLoadingHistory] = useState<Record<string, boolean>>({});
  const [qr, setQr] = useState<{ trainingId: string; code: string; image: string; expiresAt: string } | null>(null);
  const [qrInputs, setQrInputs] = useState<Record<string, string>>({});
  const [qrPrefill, setQrPrefill] = useState<QrPrefillState | null>(null);
  const [questions, setQuestions] = useState<Record<string, any[]>>({});
  const [materials, setMaterials] = useState<Record<string, any[]>>({});
  const dataRef = useRef(data);

  useEffect(() => {
    dataRef.current = data;
  }, [data]);

  const organizer = data.role === 'organizer';
  const participant = data.role === 'participant';
  const isParticipant = data.isParticipant ?? participant;

  useEffect(() => {
    const applyPending = (parsed: { trainingId: string; code: string } | 'invalid') => {
      if (parsed === 'invalid') {
        clearPendingQrForTab();
        setQrPrefill(null);
        setError('QR bağlantısı geçersiz veya eksik. İsterseniz kodu elle girebilirsiniz.');
        return;
      }
      const current = dataRef.current;
      const currentIsParticipant = current.isParticipant ?? current.role === 'participant';
      const target = current.sessions.find((session) => String(session.id) === parsed.trainingId);
      setMode('list');
      setMessage('');
      if (!target) {
        setQrPrefill({ trainingId: parsed.trainingId, status: 'missing' });
        setError('QR bağlantısındaki eğitim bu etkinlikte bulunamadı.');
        return;
      }
      if (target.status === 'cancelled') {
        setQrPrefill({ trainingId: parsed.trainingId, status: 'cancelled' });
        setError('Bu eğitim iptal edildiği için QR ile yoklama verilemez.');
        return;
      }
      const assigned = Boolean(target.staff?.some((s: any) => s.userId === current.currentUserId));
      if (!currentIsParticipant || assigned) {
        setQrPrefill({ trainingId: parsed.trainingId, status: 'ineligible' });
        setError('Bu eğitimde QR ile katılımcı yoklaması veremezsiniz. Etkin katılımcı üyeliğiniz olmalı ve bu eğitimin görevlisi olmamalısınız.');
        return;
      }
      setError('');
      setQrInputs((old) => ({ ...old, [parsed.trainingId]: parsed.code }));
      setQrPrefill({ trainingId: parsed.trainingId, status: 'ready' });
    };

    const applyHash = () => {
      const parsed = readQrFragment();
      if (parsed) {
        clearPendingQrForTab();
        applyPending(parsed);
        return;
      }
      const saved = consumePendingQrForTab(slug);
      if (saved) {
        applyPending(saved);
      }
    };

    applyHash();
    window.addEventListener('hashchange', applyHash);
    return () => window.removeEventListener('hashchange', applyHash);
  }, [slug]);

  useEffect(() => {
    if (qrPrefill?.status !== 'ready' || mode !== 'list') return;
    const card = document.getElementById(`training-card-${qrPrefill.trainingId}`);
    if (card) {
      const reduced =
        window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ||
        document.documentElement.dataset.motion === 'reduced';
      card.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'center' });
      const button = card.querySelector<HTMLButtonElement>('button[data-qr-submit="true"]');
      button?.focus({ preventScroll: true });
    }
  }, [qrPrefill, mode]);

  const attendanceSummary = data.attendanceSummary;
  const attendanceSession = attendanceId ? data.sessions.find((session) => String(session.id) === attendanceId) ?? null : null;

  async function reload() {
    setLoading(true);
    try {
      const response = await fetch(`/api/events/${slug}/training`, { cache: 'no-store' });
      const body = await response.json().catch(() => null);
      if (!response.ok) {
        const fallback = response.status >= 500 ? SERVER_ERROR_MESSAGE : 'Eğitim bilgileri alınamadı.';
        throw new Error(body?.error?.message ?? fallback);
      }
      setData(body);
    } catch (e) {
      setError(normalizeClientErrorMessage(e));
    } finally {
      setLoading(false);
    }
  }

  async function post(body: Record<string, unknown>, successText = 'Kaydedildi.') {
    setError('');
    setMessage('');
    try {
      const response = await fetch(`/api/events/${slug}/training`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok) {
        const fallback = response.status >= 500 ? SERVER_ERROR_MESSAGE : 'İşlem tamamlanamadı.';
        throw new Error(result?.error?.message ?? fallback);
      }
      setMessage(successText);
      await reload();
      return result;
    } catch (e) {
      setError(normalizeClientErrorMessage(e));
      return null;
    }
  }

  async function submitQrAttendance(trainingId: string, code: string, fromQrPrefill: boolean) {
    setError('');
    setMessage('');
    let outcome: QrSubmitOutcome = 'other';
    try {
      const response = await fetch(`/api/events/${slug}/training`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'qr_submit', trainingId, code }),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok) {
        outcome = isDefinitiveQrInvalidOrExpiredError(response.status, result?.error)
          ? 'invalid_or_expired'
          : 'other';
        const fallback = response.status >= 500 ? SERVER_ERROR_MESSAGE : 'İşlem tamamlanamadı.';
        setError(result?.error?.message ?? fallback);
        return;
      }
      outcome = 'success';
      setMessage('Yoklamanız kaydedildi.');
      if (shouldClearQrCode(outcome, fromQrPrefill)) {
        setQrInputs((old) => ({ ...old, [trainingId]: '' }));
        setQrPrefill((old) => (old?.trainingId === trainingId ? null : old));
      }
      await reload();
    } catch (e) {
      outcome = 'other';
      setError(normalizeClientErrorMessage(e));
    } finally {
      if (outcome !== 'success' && shouldClearQrCode(outcome, fromQrPrefill)) {
        setQrInputs((old) => ({ ...old, [trainingId]: '' }));
        setQrPrefill((old) => (old?.trainingId === trainingId ? null : old));
      }
    }
  }

  async function showRoster(id: string) {
    if (attendanceId !== id) {
      setHistoryByUser({});
      setOpenHistory({});
      setLoadingHistory({});
    }
    setAttendanceId(id);
    try {
      const r = await fetch(`/api/events/${slug}/training?attendance=${encodeURIComponent(id)}`, { cache: 'no-store' });
      const body = await r.json();
      if (!r.ok) throw new Error(body.error?.message ?? 'Yoklama alınamadı.');
      setRoster(body.participants);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Yoklama alınamadı.');
    }
  }

  async function fetchHistory(trainingId: string, userId: string) {
    setLoadingHistory((old) => ({ ...old, [userId]: true }));
    try {
      const r = await fetch(
        `/api/events/${encodeURIComponent(slug)}/training?attendanceHistory=1&trainingId=${encodeURIComponent(trainingId)}&userId=${encodeURIComponent(userId)}`,
        { cache: 'no-store' },
      );
      const body = await r.json();
      if (!r.ok) throw new Error(body.error?.message ?? 'Yoklama geçmişi alınamadı.');
      setHistoryByUser((old) => ({ ...old, [userId]: body.history ?? [] }));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Yoklama geçmişi alınamadı.');
    } finally {
      setLoadingHistory((old) => ({ ...old, [userId]: false }));
    }
  }

  async function toggleHistory(trainingId: string, userId: string) {
    const nextOpen = !openHistory[userId];
    setOpenHistory((old) => ({ ...old, [userId]: nextOpen }));
    if (nextOpen) {
      await fetchHistory(trainingId, userId);
    }
  }

  async function loadMaterials(id: string) {
    try {
      const r = await fetch(`/api/events/${slug}/training?materials=${encodeURIComponent(id)}`, { cache: 'no-store' });
      const body = await r.json();
      if (!r.ok) throw new Error(body.error?.message ?? 'Materyaller alınamadı.');
      setMaterials((old) => ({ ...old, [id]: body.materials }));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Materyaller alınamadı.');
    }
  }

  async function loadQuestions(id: string) {
    try {
      const r = await fetch(`/api/events/${slug}/training?questions=${encodeURIComponent(id)}`, { cache: 'no-store' });
      const body = await r.json();
      if (!r.ok) throw new Error(body.error?.message ?? 'Sorular alınamadı.');
      setQuestions((old) => ({ ...old, [id]: body.questions }));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Sorular alınamadı.');
    }
  }

  async function submitTraining(form: HTMLFormElement) {
    const fd = new FormData(form);
    const picked = Array.from(form.querySelectorAll<HTMLInputElement>('input[data-staff]:checked')).map((el) => ({
      userId: el.value,
      roleCode: el.dataset.role,
    }));
    const body = {
      action: editing ? 'update' : 'create',
      trainingId: editing?.id,
      title: fd.get('title'),
      description: fd.get('description'),
      startsAtLocal: fd.get('startsAtLocal'),
      location: fd.get('location'),
      plannedMinutes: Number(fd.get('plannedMinutes')),
      staff: picked,
    };
    const result = await post(body);
    if (result) {
      setEditing(null);
      form.reset();
    }
  }

  async function issueQr(id: string) {
    const result = await post({ action: 'qr_issue', trainingId: id, ttlSeconds: 300 }, 'QR oluşturuldu.');
    if (!result) return;
    try {
      const joinUrl = new URL(`/events/${encodeURIComponent(slug)}/training`, window.location.origin);
      joinUrl.hash = new URLSearchParams({ training: id, code: result.code }).toString();
      const image = await QRCode.toDataURL(joinUrl.toString(), { width: 220, margin: 1 });
      setQr({ trainingId: id, code: result.code, image, expiresAt: result.expiresAt });
    } catch {
      setError('QR görseli oluşturulamadı.');
    }
  }

  async function uploadPdf(event: FormEvent<HTMLFormElement>, trainingId: string) {
    event.preventDefault();
    const form = event.currentTarget;
    const fd = new FormData(form);
    fd.set('trainingId', trainingId);
    setError('');
    setMessage('');
    try {
      const response = await fetch(`/api/events/${slug}/training/materials`, { method: 'POST', body: fd });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error?.message ?? 'PDF yüklenemedi.');
      setMessage('Temiz PDF eğitim materyallerine eklendi.');
      form.reset();
      await loadMaterials(trainingId);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'PDF yüklenemedi.');
    }
  }

  const sessions = mode === 'calendar' ? [...data.sessions].sort((a, b) => String(a.startsAt).localeCompare(String(b.startsAt))) : data.sessions;
  const [calendarYear, calendarMonthNumber] = calendarMonth.split('-').map(Number);
  const firstWeekday = (new Date(Date.UTC(calendarYear, calendarMonthNumber - 1, 1, 12)).getUTCDay() + 6) % 7;
  const daysInMonth = new Date(Date.UTC(calendarYear, calendarMonthNumber, 0, 12)).getUTCDate();
  const calendarCells = [...Array(firstWeekday).fill(null), ...Array.from({ length: daysInMonth }, (_, index) => index + 1)];
  const monthTitle = new Intl.DateTimeFormat('tr-TR', {
    timeZone: 'Europe/Istanbul',
    month: 'long',
    year: 'numeric',
  }).format(new Date(Date.UTC(calendarYear, calendarMonthNumber - 1, 1, 12)));
  const sessionsByDay = new Map<string, Array<Record<string, any>>>();
  for (const session of data.sessions) {
    const key = dateKey(session.startsAt);
    sessionsByDay.set(key, [...(sessionsByDay.get(key) ?? []), session]);
  }
  const monthSessions = data.sessions.filter((session) => dateKey(session.startsAt).startsWith(`${calendarMonth}-`));

  function moveMonth(delta: number) {
    const date = new Date(Date.UTC(calendarYear, calendarMonthNumber - 1 + delta, 1, 12));
    setCalendarMonth(`${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`);
  }

  return (
    <section className={styles.shell}>
      <header className={styles.heading}>
        <div>
          <p className={styles.eyebrow}>EĞİTİM KAMPI</p>
          <h1>Eğitimler</h1>
          <p>Etkinlik içi eğitim takvimi ve yoklama</p>
        </div>
        <div className={styles.controls}>
          <button type="button" onClick={() => setMode('list')} aria-pressed={mode === 'list'}>Liste</button>
          <button type="button" onClick={() => setMode('calendar')} aria-pressed={mode === 'calendar'}>Takvim</button>
          {loading && <span aria-live="polite">Yükleniyor…</span>}
        </div>
      </header>

      {error && <p className={styles.error} role="alert">{error}</p>}
      {message && <p className={styles.success} role="status">{message}</p>}

      {isParticipant && (
        <section className={styles.panel}>
          <h2>Devam durumun</h2>
          <p>{attendanceSummary.rate === null ? 'Henüz yoklama alınmış bir eğitim yok.' : `Katılım oranı %${formatPercent(attendanceSummary.rate)} (${attendanceSummary.attended}/${attendanceSummary.denominator})`}</p>
          <p>Eşik: %{formatPercent(attendanceSummary.threshold)} · {attendanceSummary.rate === null ? 'Durum hesaplanamadı.' : attendanceSummary.belowThreshold ? 'Eşiğin altında' : 'Eşiği karşılıyor'}</p>
        </section>
      )}

      {organizer && (
        <section className={styles.panel}>
          <h2>{editing ? 'Eğitimi düzenle' : 'Eğitim oluştur'}</h2>
          <form key={editing?.id ?? 'new-training'} className={styles.form} onSubmit={(event) => { event.preventDefault(); void submitTraining(event.currentTarget); }}>
            <label>Başlık<input name="title" required maxLength={160} defaultValue={editing?.title ?? ''} /></label>
            <label>Tarih ve saat (Türkiye saati)<input name="startsAtLocal" type="datetime-local" required defaultValue={editing ? localDate(editing.startsAt) : ''} /></label>
            <label>Konum<input name="location" required maxLength={240} defaultValue={editing?.location ?? ''} /></label>
            <label>Süre (dakika)<input name="plannedMinutes" type="number" min="1" max="1440" required defaultValue={editing?.plannedMinutes ?? 60} /></label>
            <label className={styles.wide}>Açıklama<textarea name="description" rows={3} defaultValue={editing?.description ?? ''} /></label>
            <fieldset className={styles.wide}>
              <legend>Eğitmen ve yardımcılar</legend>
              <div className={styles.staffGrid}>
                {data.staffOptions.map((person) => (
                  <label key={`${person.userId}:${person.roleCode}`}>
                    <input type="checkbox" data-staff value={person.userId} data-role={person.roleCode} defaultChecked={editing?.staff?.some((s: any) => s.userId === person.userId && s.roleCode === person.roleCode)} />
                    {person.name} · {labels[person.roleCode]}
                  </label>
                ))}
              </div>
            </fieldset>
            <div className={styles.actions}>
              <button className={styles.primary} type="submit">{editing ? 'Değişiklikleri kaydet' : 'Eğitimi oluştur'}</button>
              {editing && <button type="button" onClick={() => setEditing(null)}>Vazgeç</button>}
            </div>
          </form>
        </section>
      )}

      {organizer && (
        <form className={styles.threshold} onSubmit={(event) => { event.preventDefault(); const value = Number(new FormData(event.currentTarget).get('threshold')); void post({ action: 'threshold', threshold: value }); }}>
          Devam eşiği <input name="threshold" aria-label="Devam eşiği yüzdesi" type="number" min="0" max="100" step="0.1" defaultValue={data.threshold} /> % <button type="submit">Eşiği kaydet</button>
        </form>
      )}

      {mode === 'calendar' && (
        <section className={styles.calendar}>
          <div className={styles.calendarHeading}>
            <button type="button" onClick={() => moveMonth(-1)} aria-label="Önceki ay">‹</button>
            <h2>{monthTitle}</h2>
            <button type="button" onClick={() => moveMonth(1)} aria-label="Sonraki ay">›</button>
          </div>
          <div className={styles.weekdays}>{['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'].map((day) => <span key={day}>{day}</span>)}</div>
          <div className={styles.calendarGrid}>
            {calendarCells.map((day, index) => {
              if (!day) return <div className={styles.calendarCell} key={`blank-${index}`} aria-hidden="true" />;
              const key = `${calendarYear}-${String(calendarMonthNumber).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
              return (
                <div className={styles.calendarCell} key={key}>
                  <span className={styles.dayNumber}>{day}</span>
                  {(sessionsByDay.get(key) ?? []).map((session) => (
                    <div role="img" className={styles.calendarEvent} key={session.id} title={`${session.title} · ${session.location}`} aria-label={`${session.title}, ${session.location}`}>
                      <span>{session.title}</span>
                      <small>{new Intl.DateTimeFormat('tr-TR', { timeZone: 'Europe/Istanbul', hour: '2-digit', minute: '2-digit' }).format(new Date(session.startsAt))}</small>
                    </div>
                  ))}
                </div>
              );
            })}
          </div>
          {monthSessions.length === 0 ? (
            <p className={styles.emptyCalendar}>Bu ay için eğitim görünmüyor.</p>
          ) : (
            <div className={styles.calendarAgenda}>
              <h3>Bu ayın eğitimleri</h3>
              {monthSessions.map((session) => (
                <article key={session.id}>
                  <time>{shownDate(session.startsAt)}</time>
                  <strong>{session.title}</strong>
                  <span>{session.location} · {session.plannedMinutes} dakika</span>
                </article>
              ))}
            </div>
          )}
        </section>
      )}

      {mode === 'list' && (sessions.length === 0 ? (
        <div className={styles.empty}>
          <h2>Henüz eğitim eklenmedi</h2>
          <p>Eğitimler eklendiğinde burada görünür.</p>
        </div>
      ) : (
        <div className={styles.cards}>
          {sessions.map((session) => {
            const isAssignedToSession = Boolean(session.staff?.some((s: any) => s.userId === data.currentUserId));
            const isCancelled = session.status === 'cancelled';
            const isQrReady = qrPrefill?.status === 'ready' && qrPrefill.trainingId === String(session.id);
            const canSubmitQr = isParticipant && !isCancelled && !isAssignedToSession;
            return (
              <article
                id={`training-card-${session.id}`}
                className={isQrReady ? `${styles.card} ${styles.cardHighlighted}` : styles.card}
                key={session.id}
              >
                <div className={styles.cardTop}>
                  <div>
                    <p className={styles.date}>{shownDate(session.startsAt)}</p>
                    <h2>{session.title}</h2>
                  </div>
                  <span className={isCancelled ? styles.cancelled : styles.status}>{labels[session.status] ?? session.status}</span>
                </div>
                <p className={styles.meta}>{session.location} · {session.plannedMinutes} dakika</p>
                {session.description && <p className={styles.description}>{session.description}</p>}
                {session.staff?.length > 0 && <p className={styles.meta}>Görevliler: {session.staff.map((s: any) => `${s.name} (${labels[s.roleCode]})`).join(', ')}</p>}
                {session.averageRating && <p className={styles.meta}>Ortalama değerlendirme: {session.averageRating}/5</p>}
                {isCancelled && <p className={styles.meta}>Bu eğitim iptal edildi; yeni yoklama, QR, materyal, soru ve değerlendirme kapalıdır. Eski kayıtlar okunabilir.</p>}

                {(organizer || isAssignedToSession) && (
                  <div className={styles.actions}>
                    {organizer && !isCancelled && (
                      <>
                        <button type="button" onClick={() => setEditing({ ...session })}>Düzenle</button>
                        <button type="button" onClick={() => void post({ action: 'cancel', trainingId: session.id }).then((result) => { if (result && qr?.trainingId === String(session.id)) setQr(null); })}>İptal et</button>
                        <button type="button" onClick={() => void issueQr(session.id)}>Süreli QR oluştur</button>
                      </>
                    )}
                    <button type="button" onClick={() => void showRoster(session.id)}>Yoklama listesi</button>
                  </div>
                )}

                {isQrReady && (
                  <p className={styles.notice} role="status">
                    QR bağlantısındaki yoklama kodu hazırlandı. Katılımınızı onaylamak için &ldquo;Yoklamaya katıl&rdquo; düğmesine tıklayın.
                  </p>
                )}

                {canSubmitQr && (
                  <form
                    className={styles.inline}
                    onSubmit={(event) => {
                      event.preventDefault();
                      const code = qrInputs[session.id] ?? '';
                      void submitQrAttendance(String(session.id), code, isQrReady);
                    }}
                  >
                    <label>
                      QR kodundaki katılım kodu
                      <input
                        value={qrInputs[session.id] ?? ''}
                        onChange={(e) => {
                          setQrInputs((old) => ({ ...old, [session.id]: e.target.value }));
                          setQrPrefill((old) => (old?.trainingId === String(session.id) ? null : old));
                        }}
                        required
                      />
                    </label>
                    <button type="submit" data-qr-submit={isQrReady ? 'true' : undefined}>Yoklamaya katıl</button>
                  </form>
                )}

                <div className={styles.actions}>
                  <button type="button" onClick={() => void loadMaterials(session.id)}>Materyaller</button>
                  <button type="button" onClick={() => void loadQuestions(session.id)}>Soru-cevap</button>
                </div>

                {materials[session.id] && (
                  <div className={styles.subpanel}>
                    <h3>Materyaller</h3>
                    {materials[session.id].length === 0 ? (
                      <p>Materyal eklenmedi.</p>
                    ) : (
                      materials[session.id].map((item) => (
                        <div className={styles.material} key={item.id}>
                          <strong>{item.title}</strong>
                          {item.kind === 'link' ? (
                            <a href={item.url} target="_blank" rel="noopener noreferrer">Bağlantıyı aç</a>
                          ) : item.kind === 'pdf' ? (
                            <a href={`/api/events/${slug}/training/materials/${item.id}`} target="_blank" rel="noopener noreferrer">Temiz PDF’yi aç</a>
                          ) : (
                            <p>{item.content}</p>
                          )}
                        </div>
                      ))
                    )}
                    {isCancelled && (organizer || isAssignedToSession) && (
                      <p className={styles.meta}>İptal edilen eğitime yeni materyal eklenemez.</p>
                    )}
                    {!isCancelled && (organizer || isAssignedToSession) && (
                      <>
                        <form className={styles.inline} onSubmit={(event) => { event.preventDefault(); const form = event.currentTarget, fd = new FormData(form); void post({ action: 'material', trainingId: session.id, kind: 'note', title: fd.get('title'), content: fd.get('content') }).then((result) => { if (result) { form.reset(); void loadMaterials(session.id); } }); }}>
                          <label>Not başlığı<input name="title" required /></label>
                          <label>Not<textarea name="content" required /></label>
                          <button type="submit">Not ekle</button>
                        </form>
                        <form className={styles.inline} onSubmit={(event) => { event.preventDefault(); const form = event.currentTarget, fd = new FormData(form); void post({ action: 'material', trainingId: session.id, kind: 'link', title: fd.get('title'), content: fd.get('url') }).then((result) => { if (result) { form.reset(); void loadMaterials(session.id); } }); }}>
                          <label>Bağlantı başlığı<input name="title" required /></label>
                          <label>HTTP/HTTPS bağlantısı<input name="url" type="url" required /></label>
                          <button type="submit">Bağlantı ekle</button>
                        </form>
                        <form className={styles.inline} onSubmit={(event) => void uploadPdf(event, session.id)}>
                          <input type="hidden" name="trainingId" value={session.id} />
                          <label>PDF başlığı<input name="title" required /></label>
                          <label>PDF dosyası<input name="file" type="file" accept="application/pdf,.pdf" required /><span className="teacher-only-hint">Gerçek virüs taraması yapılmaz.</span></label>
                          <button type="submit">PDF yükle</button>
                        </form>
                      </>
                    )}
                  </div>
                )}

                {questions[session.id] && (
                  <div className={styles.subpanel}>
                    <h3>Soru-cevap</h3>
                    {questions[session.id].length === 0 ? (
                      <p>Henüz soru yok.</p>
                    ) : (
                      questions[session.id].map((item) => (
                        <div className={styles.question} key={item.id}>
                          <p><strong>{item.askerName}:</strong> {item.question}</p>
                          {item.answer && <p><strong>Yanıt:</strong> {item.answer}</p>}
                          {(organizer || isAssignedToSession) && !isCancelled && (
                            <form className={styles.inline} onSubmit={(event) => { event.preventDefault(); const form = event.currentTarget, fd = new FormData(form); void post({ action: 'answer', questionId: item.id, answer: fd.get('answer') }).then((result) => { if (result) void loadQuestions(session.id); }); }}>
                              <label>Yanıt<textarea name="answer" defaultValue={item.answer} /></label>
                              <button type="submit">Yanıtı kaydet</button>
                            </form>
                          )}
                        </div>
                      ))
                    )}
                    {(organizer || isAssignedToSession) && isCancelled && (
                      <p className={styles.meta}>İptal edilen eğitimde soru yanıtlanamaz.</p>
                    )}
                    {isParticipant && !isAssignedToSession && isCancelled && (
                      <p className={styles.meta}>İptal edilen eğitime yeni soru gönderilemez.</p>
                    )}
                    {isParticipant && !isAssignedToSession && !isCancelled && (
                      <form className={styles.inline} onSubmit={(event) => { event.preventDefault(); const form = event.currentTarget, fd = new FormData(form); void post({ action: 'question', trainingId: session.id, question: fd.get('question') }).then((result) => { if (result) { form.reset(); void loadQuestions(session.id); } }); }}>
                        <label>Sorun<textarea name="question" required /></label>
                        <button type="submit">Soruyu gönder</button>
                      </form>
                    )}
                  </div>
                )}

                {isParticipant && !isAssignedToSession && !isCancelled && (
                  <form className={styles.inline} onSubmit={(event) => { event.preventDefault(); const fd = new FormData(event.currentTarget); void post({ action: 'review', trainingId: session.id, rating: Number(fd.get('rating')), comment: fd.get('comment') }); }}>
                    <label>
                      Değerlendir (1–5)
                      <select name="rating" defaultValue="5">
                        <option value="5">5</option>
                        <option value="4">4</option>
                        <option value="3">3</option>
                        <option value="2">2</option>
                        <option value="1">1</option>
                      </select>
                    </label>
                    <label>Yorum<textarea name="comment" maxLength={3000} /></label>
                    <button type="submit">Değerlendirmeyi kaydet</button>
                  </form>
                )}
              </article>
            );
          })}
        </div>
      ))}

      {attendanceId && (
        <section className={styles.panel}>
          <div className={styles.cardTop}>
            <h2>Yoklama listesi{attendanceSession ? ` — ${attendanceSession.title}` : ''}</h2>
            <button
              type="button"
              onClick={() => {
                setAttendanceId('');
                setHistoryByUser({});
                setOpenHistory({});
                setLoadingHistory({});
              }}
            >
              Kapat
            </button>
          </div>
          {attendanceSession?.status === 'cancelled' && (
            <p className={styles.meta}>Bu eğitim iptal edildi; yoklama ve düzeltme geçmişi salt okunur gösterilir.</p>
          )}
          {roster.length === 0 ? (
            <p>Etkin katılımcı bulunamadı.</p>
          ) : (
            roster.map((person) => (
              <AttendanceRow
                key={`${attendanceId}:${person.userId}`}
                person={person}
                isSelf={person.userId === data.currentUserId}
                isCancelled={attendanceSession?.status === 'cancelled'}
                historyOpen={Boolean(openHistory[person.userId])}
                historyLoading={Boolean(loadingHistory[person.userId])}
                historyEntries={historyByUser[person.userId]}
                onToggleHistory={() => void toggleHistory(attendanceId, person.userId)}
                onSave={async (body) => {
                  const r = await post({ action: 'attendance', trainingId: attendanceId, ...body });
                  if (r) {
                    await showRoster(attendanceId);
                    if (openHistory[person.userId]) {
                      await fetchHistory(attendanceId, person.userId);
                    }
                  }
                }}
              />
            ))
          )}
        </section>
      )}

      {qr && (
        <div className={styles.qrCard} role="dialog" aria-label="Süreli katılım QR’ı">
          <button type="button" className={styles.close} onClick={() => setQr(null)}>Kapat</button>
          <h2>Süreli katılım QR’ı</h2>
          <img src={qr.image} alt="Eğitim yoklama sayfasına yönlendiren süreli QR kod" />
          <p>QR okutulduğunda yoklama sayfası açılır ve kod hazır gelir.</p>
          <p>Yedek kod: <code>{qr.code}</code></p>
          <p>Geçerlilik: {shownDate(qr.expiresAt)}</p>
        </div>
      )}
    </section>
  );
}

function AttendanceRow({
  person,
  isSelf,
  isCancelled,
  historyOpen,
  historyLoading,
  historyEntries,
  onToggleHistory,
  onSave,
}: {
  person: Record<string, any>;
  isSelf: boolean;
  isCancelled: boolean;
  historyOpen: boolean;
  historyLoading: boolean;
  historyEntries?: AttendanceHistoryEntry[];
  onToggleHistory: () => void;
  onSave: (body: Record<string, unknown>) => Promise<void>;
}) {
  const [status, setStatus] = useState(person.status ?? 'present');
  const [reason, setReason] = useState(person.reason ?? '');
  const [correctionReason, setCorrectionReason] = useState('');
  const historyCount = Number(person.historyCount ?? 0);

  const historyButton = person.attendanceId ? (
    <button type="button" className={styles.historyToggle} onClick={onToggleHistory} aria-expanded={historyOpen}>
      {historyCount > 0 ? `Geçmiş (${historyCount})` : 'Geçmiş'}
    </button>
  ) : null;

  const historyPanel = historyOpen ? (
    <div className={styles.historyList}>
      {historyLoading ? (
        <p className={styles.meta}>Düzeltme geçmişi yükleniyor…</p>
      ) : !historyEntries || historyEntries.length === 0 ? (
        <p className={styles.meta}>Henüz düzeltme kaydı yok.</p>
      ) : (
        historyEntries.map((entry, index) => (
          <div className={styles.historyItem} key={`${entry.changedAt}-${index}`}>
            <p className={styles.historySummary}>
              <strong>{labels[entry.beforeStatus] ?? entry.beforeStatus}</strong> → <strong>{labels[entry.afterStatus] ?? entry.afterStatus}</strong>
            </p>
            <p className={styles.historyMeta}>Gerekçe: {entry.reason}</p>
            {(entry.beforeReason || entry.afterReason) && (
              <p className={styles.historyMeta}>
                Açıklama: {entry.beforeReason || '—'} → {entry.afterReason || '—'}
              </p>
            )}
            <p className={styles.historyMeta}>
              Düzelten: {entry.actor} · {shownDate(entry.changedAt)}
            </p>
          </div>
        ))
      )}
    </div>
  ) : null;

  if (isSelf || isCancelled) {
    return (
      <div className={styles.attendanceItem}>
        <div className={styles.attendanceRowReadonly}>
          <strong>{person.name}</strong>
          <div className={styles.attendanceReadonlyMeta}>
            <span className={styles.meta}>
              {person.status ? labels[person.status] ?? person.status : 'Henüz işaretlenmedi'}
              {isSelf ? ' · Kendi yoklamanız elle değiştirilemez.' : ''}
            </span>
            {historyButton}
          </div>
        </div>
        {historyPanel}
      </div>
    );
  }

  return (
    <div className={styles.attendanceItem}>
      <form
        className={styles.attendanceRow}
        onSubmit={(event) => {
          event.preventDefault();
          void onSave({ userId: person.userId, status, reason, correctionReason }).then(() => {
            setCorrectionReason('');
          });
        }}
      >
        <strong>{person.name}</strong>
        <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label={`${person.name} yoklama durumu`}>
          {Object.entries(labels)
            .filter(([key]) => ['present', 'late', 'absent', 'excused'].includes(key))
            .map(([key, label]) => (
              <option key={key} value={key}>{label}</option>
            ))}
        </select>
        <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Mazeret/açıklama" />
        <input value={correctionReason} onChange={(e) => setCorrectionReason(e.target.value)} placeholder={person.attendanceId ? 'Düzeltme gerekçesi (zorunlu)' : 'Düzeltme gerekçesi'} />
        <div className={styles.attendanceActions}>
          <button type="submit">Kaydet</button>
          {historyButton}
        </div>
      </form>
      {historyPanel}
    </div>
  );
}
