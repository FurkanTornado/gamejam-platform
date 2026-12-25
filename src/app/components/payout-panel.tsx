'use client';
import { useState } from 'react';
import styles from './payouts.module.css';

type Payouts = {
  role: string;
  currentUserId: string;
  payouts: Array<Record<string, any>>;
  rates: Array<Record<string, any>>;
  personTotals: Array<Record<string, any>>;
  approvedCostCents: number | null;
  trainings: Array<{ id: string; title: string; status?: string }>;
  staffOptions: Array<{ userId: string; name: string; roleCode: string }>;
};

const money = (cents: unknown) =>
  cents === null || cents === undefined
    ? '—'
    : new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'TRY' }).format(Number(cents) / 100);

const statuses: Record<string, string> = { pending: 'Bekliyor', approved: 'Onaylandı', paid: 'Ödendi' };

export function PayoutPanel({ slug, initial }: { slug: string; initial: Payouts }) {
  const [data, setData] = useState(initial);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  async function reload() {
    setBusy(true);
    try {
      const response = await fetch(`/api/events/${slug}/payouts`, { cache: 'no-store' });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error?.message ?? 'Hakedişler alınamadı.');
      setData((old) => ({ ...old, ...body }));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'İşlem başarısız.');
    } finally {
      setBusy(false);
    }
  }

  async function post(body: Record<string, unknown>) {
    setError('');
    setMessage('');
    try {
      const response = await fetch(`/api/events/${slug}/payouts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error?.message ?? 'İşlem tamamlanamadı.');
      setMessage('Kaydedildi.');
      await reload();
      return result;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'İşlem başarısız.');
      return null;
    }
  }

  const organizer = data.role === 'organizer';

  return (
    <section className={styles.shell}>
      <header className={styles.heading}>
        <div>
          <p className={styles.eyebrow}>EĞİTMEN HAKEDİŞLERİ</p>
          <h1>Hakedişler</h1>
          <p>Planlanan ve gerçekleşen süre üzerinden hesaplanan kayıtlar</p>
        </div>
        {organizer && <a className={styles.export} href={`/api/organizer/events/${slug}/payouts/export`}>CSV indir</a>}
      </header>

      {error && <p className={styles.error} role="alert">{error}</p>}
      {message && <p className={styles.success} role="status">{message}</p>}
      {busy && <p aria-live="polite">Yükleniyor…</p>}

      {organizer && (
        <section className={styles.panel}>
          <h2>Saatlik tarife ekle veya güncelle</h2>
          <p>Öncelik sırası: kişi ve eğitim, kişi, eğitim ve görev türü, görev türü. Tutarlar kuruş olarak girilir. Kendiniz için kişisel tarife belirleyemezsiniz; göreve ait genel tarife kullanılabilir.</p>
          <form
            className={styles.rateForm}
            onSubmit={(event) => {
              event.preventDefault();
              const form = event.currentTarget;
              const fd = new FormData(form);
              const scope = String(fd.get('scope'));
              const userId = scope.startsWith('person') ? String(fd.get('userId') ?? '') : '';
              const trainingId = scope.includes('training') ? String(fd.get('trainingId') ?? '') : '';
              const roleCode = scope.endsWith('role') ? String(fd.get('roleCode') ?? '') : '';
              const result = post({ action: 'rate', userId, trainingId, roleCode, hourlyRateCents: Number(fd.get('hourlyRateCents')) });
              void result.then((r) => {
                if (r) form.reset();
              });
            }}
          >
            <label>
              Kapsam
              <select name="scope">
                <option value="person_training">Kişi ve eğitim</option>
                <option value="person">Kişi</option>
                <option value="training_role">Eğitim ve görev türü</option>
                <option value="role">Görev türü</option>
              </select>
            </label>
            <label>
              Kişi
              <select name="userId">
                <option value="">Seçin</option>
                {data.staffOptions.map((s) => (
                  <option key={s.userId + s.roleCode} value={s.userId} disabled={s.userId === data.currentUserId}>
                    {s.name} · {s.roleCode === 'assistant' ? 'Yardımcı' : 'Eğitmen'}{s.userId === data.currentUserId ? ' (kendi hesabınız)' : ''}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Eğitim
              <select name="trainingId">
                <option value="">Seçin</option>
                {data.trainings.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.title}{t.status === 'cancelled' ? ' (İptal edildi)' : ''}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Görev türü
              <select name="roleCode">
                <option value="instructor">Eğitmen</option>
                <option value="assistant">Yardımcı</option>
              </select>
            </label>
            <label>Saatlik tarife (kuruş)<input name="hourlyRateCents" type="number" min="0" step="1" required /></label>
            <button type="submit">Tarifeyi kaydet</button>
          </form>
          {data.rates.length > 0 && (
            <div className={styles.rateList}>
              <h3>Tanımlı tarifeler</h3>
              {data.rates.map((rate) => (
                <p key={rate.id}>
                  {rate.userName ?? 'Tüm görevliler'} · {rate.trainingTitle ?? 'Tüm eğitimler'} · {rate.roleCode === 'assistant' ? 'Yardımcı' : rate.roleCode === 'instructor' ? 'Eğitmen' : 'Tüm görevler'}: <strong>{money(rate.hourlyRateCents)}/saat</strong>
                </p>
              ))}
            </div>
          )}
        </section>
      )}

      {organizer && <p className={styles.total}>Onaylı ve ödenmiş toplam: <strong>{money(data.approvedCostCents)}</strong></p>}

      {organizer && data.personTotals.length > 0 && (
        <section className={styles.personTotals}>
          <h2>Kişi toplamları</h2>
          {data.personTotals.map((person) => (
            <p key={person.staffUserId}>
              {person.staffName}
              <strong>{money(person.totalCents)}</strong>
            </p>
          ))}
        </section>
      )}

      {data.payouts.length === 0 ? (
        <div className={styles.empty}>
          <h2>Hakediş kaydı yok</h2>
          <p>Eğitim görevlisi atandığında bekleyen kayıt oluşur.</p>
        </div>
      ) : (
        <div className={styles.cards}>
          {data.payouts.map((p) => {
            const own = p.staffUserId === data.currentUserId;
            const cancelled = p.trainingStatus === 'cancelled';
            const statusClass = p.status === 'approved' ? styles.statusApproved : p.status === 'paid' ? styles.statusPaid : styles.status;
            return (
              <article className={styles.card} key={p.id}>
                <div className={styles.top}>
                  <div>
                    <p className={styles.eyebrow}>{p.roleCode === 'assistant' ? 'YARDIMCI' : 'EĞİTMEN'}</p>
                    <h2>{p.title}</h2>
                    <p>{organizer ? `${p.staffName} · ` : ''}{p.plannedMinutes} dakika planlandı{p.actualMinutes ? ` · ${p.actualMinutes} dakika gerçekleşti` : ''}</p>
                  </div>
                  <div className={styles.badges}>
                    {cancelled && <span className={styles.cancelledBadge}>Eğitim iptal edildi</span>}
                    <span className={statusClass}>{statuses[p.status]}</span>
                  </div>
                </div>
                <div className={styles.amount}>{money(p.amountCents)}</div>
                {p.hourlyRateCents !== null && <p className={styles.meta}>Onay anındaki tarife: {money(p.hourlyRateCents)}/saat</p>}
                {p.explanation && <p className={styles.meta}>Açıklama: {p.explanation}</p>}
                {p.approvedAt && <p className={styles.meta}>Onay: {new Date(p.approvedAt).toLocaleString('tr-TR', { timeZone: 'Europe/Istanbul' })}</p>}
                {p.paidAt && <p className={styles.meta}>Ödendi işaretlendi: {new Date(p.paidAt).toLocaleString('tr-TR', { timeZone: 'Europe/Istanbul' })}</p>}

                {p.status === 'pending' && cancelled && (
                  <p className={styles.note}>Eğitim iptal edildiği için bekleyen hakediş onaylanamaz.</p>
                )}

                {organizer && !own && p.status === 'pending' && !cancelled && (
                  <form className={styles.inline} onSubmit={(event) => { event.preventDefault(); const fd = new FormData(event.currentTarget); void post({ action: 'approve', payoutId: p.id, actualMinutes: Number(fd.get('actualMinutes')), explanation: fd.get('explanation') }); }}>
                    <label>Gerçekleşen süre (dakika)<input name="actualMinutes" type="number" min="1" max="1440" defaultValue={p.actualMinutes ?? p.plannedMinutes} required /></label>
                    <label>Açıklama<input name="explanation" /></label>
                    <button type="submit">Onayla</button>
                  </form>
                )}

                {organizer && !own && p.status === 'approved' && (
                  <>
                    <form className={styles.inline} onSubmit={(event) => { event.preventDefault(); const fd = new FormData(event.currentTarget); void post({ action: 'correct', payoutId: p.id, actualMinutes: Number(fd.get('actualMinutes')), reason: fd.get('reason') }); }}>
                      <label>Düzeltilmiş süre (dakika)<input name="actualMinutes" type="number" min="1" max="1440" defaultValue={p.actualMinutes} required /></label>
                      <label>Gerekçe<input name="reason" required /></label>
                      <button type="submit">Süreyi düzelt</button>
                    </form>
                    <form className={styles.inline} onSubmit={(event) => { event.preventDefault(); const fd = new FormData(event.currentTarget); void post({ action: 'paid', payoutId: p.id, explanation: fd.get('explanation') }); }}>
                      <label>Ödeme açıklaması<input name="explanation" /></label>
                      <button type="submit">Ödendi olarak işaretle</button>
                    </form>
                  </>
                )}

                {p.history?.length > 0 && (
                  <details className={styles.history}>
                    <summary>Süre düzeltme geçmişi ({p.history.length})</summary>
                    {p.history.map((h: any, index: number) => (
                      <p key={index}>
                        {h.beforeMinutes} → {h.afterMinutes} dakika; {money(h.beforeAmountCents)} → {money(h.afterAmountCents)}. {h.reason} · {h.actor} · {new Date(h.changedAt).toLocaleString('tr-TR', { timeZone: 'Europe/Istanbul' })}
                      </p>
                    ))}
                  </details>
                )}

                {own && organizer && !cancelled && <p className={styles.meta}>Kendi kaydınızda onay, düzeltme veya ödeme işlemi yapılamaz.</p>}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
