'use client';

import { useCallback, useEffect, useState } from 'react';
import styles from './w05-panels.module.css';

const TYPE_TR: Record<string, string> = {
  participant: 'Katılımcı',
  instructor: 'Eğitmen',
  assistant: 'Yardımcı Eğitmen',
  jury: 'Jüri Üyesi',
  award: 'Ödül',
};

export function OrganizerCertificatesPanel({ slug }: { slug: string }) {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const [template, setTemplate] = useState({
    title: '',
    bodyTemplate: '',
    signerName: '',
    signerTitle: '',
    accentColor: '#b83817',
  });
  const [revokeReasons, setRevokeReasons] = useState<Record<string, string>>({});
  const [bulkMismatchReason, setBulkMismatchReason] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch(`/api/events/${encodeURIComponent(slug)}/certificates/manage`, {
        cache: 'no-store',
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message ?? 'Sertifika verileri alınamadı.');
      setData(json);
      if (json.template) setTemplate(json.template);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Veriler yüklenemedi.');
    } finally {
      setLoading(false);
    }
  }, [slug]);

  useEffect(() => {
    void load();
  }, [load]);

  async function saveTemplate(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const res = await fetch(`/api/events/${encodeURIComponent(slug)}/certificates/manage`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(template),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message ?? 'Şablon kaydedilemedi.');
      setMessage('Belge şablonu kaydedildi.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'İşlem başarısız.');
    } finally {
      setBusy(false);
    }
  }

  async function issue(payload: Record<string, unknown>, okText: string) {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const res = await fetch(`/api/events/${encodeURIComponent(slug)}/certificates/manage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'issue', ...payload }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message ?? 'Belge üretilemedi.');
      setMessage(`${okText} (${json.issuedCount} belge)`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'İşlem başarısız.');
    } finally {
      setBusy(false);
    }
  }

  async function revoke(certificateId: string) {
    const reason = (revokeReasons[certificateId] ?? '').trim();
    if (!reason) {
      setError('İptal gerekçesi yazmalısınız.');
      return;
    }
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const res = await fetch(`/api/events/${encodeURIComponent(slug)}/certificates/manage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'revoke', certificateId, reason }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message ?? 'Belge iptal edilemedi.');
      setMessage('Belge iptal edildi; doğrulama sayfasında artık geçersiz görünür.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'İşlem başarısız.');
    } finally {
      setBusy(false);
    }
  }

  async function revokeMismatched() {
    const reason = bulkMismatchReason.trim();
    if (!reason) {
      setError('Toplu iptal gerekçesi yazmalısınız.');
      return;
    }
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const res = await fetch(`/api/events/${encodeURIComponent(slug)}/certificates/manage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'revoke_mismatched_awards', reason }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message ?? 'Uyuşmayan belgeler iptal edilemedi.');
      setMessage(`Güncel sonuçla uyuşmayan ${json.revokedCount} ödül belgesi iptal edildi.`);
      setBulkMismatchReason('');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'İşlem başarısız.');
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <p className={styles.muted}>Sertifika yönetimi yükleniyor…</p>;
  if (!data) return <p className={styles.error}>{error || 'Veri bulunamadı.'}</p>;

  return (
    <div>
      {message && <p className={styles.success} role="status">{message}</p>}
      {error && <p className={styles.error} role="alert">{error}</p>}

      {/* 1. Template */}
      <section className={styles.panel}>
        <h2 className={styles.panelTitle}>Belge şablonu</h2>
        <p className={styles.muted}>
          İzinli metin alanları: <code>{'{{ad}}'}</code>, <code>{'{{etkinlik}}'}</code>, <code>{'{{tur}}'}</code>, <code>{'{{yil}}'}</code>, <code>{'{{odul}}'}</code>, <code>{'{{oyun}}'}</code>.
        </p>
        <form onSubmit={saveTemplate} className={styles.grid}>
          <label className={styles.field}>
            Başlık
            <input required type="text" value={template.title} onChange={(e) => setTemplate({ ...template, title: e.target.value })} />
          </label>
          <label className={styles.field}>
            Vurgu rengi
            <input required type="color" value={template.accentColor} onChange={(e) => setTemplate({ ...template, accentColor: e.target.value })} />
          </label>
          <label className={`${styles.field} ${styles.full}`}>
            Metin
            <textarea required value={template.bodyTemplate} onChange={(e) => setTemplate({ ...template, bodyTemplate: e.target.value })} />
          </label>
          <label className={styles.field}>
            İmza adı
            <input required type="text" value={template.signerName} onChange={(e) => setTemplate({ ...template, signerName: e.target.value })} />
          </label>
          <label className={styles.field}>
            İmza unvanı
            <input type="text" value={template.signerTitle} onChange={(e) => setTemplate({ ...template, signerTitle: e.target.value })} />
          </label>
          <div className={styles.full}>
            <button type="submit" className={styles.btnPrimary} disabled={busy}>
              Şablonu kaydet
            </button>
          </div>
        </form>
      </section>

      {/* 1b. Mismatched award certificates warning */}
      {(data.mismatchedAwardCertificates ?? []).length > 0 && (
        <section className={styles.panel}>
          <h2 className={styles.panelTitle}>Güncel sonuçla uyuşmayan ödül belgeleri</h2>
          <p className={styles.notice}>
            Sonuç düzeltmesinden sonra aşağıdaki geçerli ödül belgeleri güncel yayımlanmış sonuçla uyuşmuyor. Belgeler kendiliğinden iptal edilmez; isterseniz gerekçeyle topluca iptal edebilirsiniz.
          </p>
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>Numara</th>
                  <th>Kişi</th>
                  <th>Ödül</th>
                  <th>Oyun</th>
                  <th>Durum</th>
                </tr>
              </thead>
              <tbody>
                {data.mismatchedAwardCertificates.map((m: any) => (
                  <tr key={m.id}>
                    <td className={styles.mono}>{m.certificateNumber}</td>
                    <td>{m.recipientName}</td>
                    <td>{m.awardLabel}</td>
                    <td>{m.gameTitle}</td>
                    <td>{m.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className={styles.actions}>
            <input
              type="text"
              placeholder="Toplu iptal gerekçesi"
              value={bulkMismatchReason}
              onChange={(e) => setBulkMismatchReason(e.target.value)}
            />
            <button
              type="button"
              className={styles.btnDanger}
              disabled={busy}
              onClick={revokeMismatched}
            >
              Uyuşmayanları topluca iptal et ({data.mismatchedAwardCertificates.length})
            </button>
          </div>
        </section>
      )}

      {/* 2. Eligibility & Issue */}
      <section className={styles.panel}>
        <div className={styles.actions} style={{ marginTop: 0, justifyContent: 'space-between' }}>
          <div>
            <h2 className={styles.panelTitle}>Uygunluk listesi ve üretim</h2>
            <p className={styles.muted}>Katılımcı devam eşiği: %{data.attendanceThreshold}</p>
          </div>
          <button
            type="button"
            className={styles.btnPrimary}
            disabled={busy}
            onClick={() => issue({ mode: 'batch' }, 'Uygun adaylar için belgeler üretildi')}
          >
            Tüm uygunlara toplu üret
          </button>
        </div>
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th>Kişi</th>
                <th>Tür</th>
                <th>Durum</th>
                <th>Gerekçe</th>
                <th>İşlem</th>
              </tr>
            </thead>
            <tbody>
              {(data.candidates ?? []).length === 0 && (
                <tr>
                  <td colSpan={5} className={styles.muted}>Değerlendirilecek aday bulunmuyor.</td>
                </tr>
              )}
              {(data.candidates ?? []).map((c: any) => (
                <tr key={`${c.userId}:${c.certificateType}:${c.awardKey}`}>
                  <td>{c.recipientName}</td>
                  <td>{TYPE_TR[c.certificateType] ?? c.certificateType}{c.awardLabel ? ` · ${c.awardLabel}` : ''}</td>
                  <td>
                    <span className={`${styles.badge} ${c.alreadyIssuedNumber ? styles.badgeOk : c.eligible ? styles.badgeWarn : c.eligibilityStatus === 'no_attendance' ? styles.badge : styles.badgeDanger}`}>
                      {c.alreadyIssuedNumber
                        ? 'Üretildi'
                        : c.eligible
                          ? 'Uygun'
                          : c.eligibilityStatus === 'no_attendance'
                            ? 'Yoklama kaydı yok'
                            : 'Uygun değil'}
                    </span>
                  </td>
                  <td>{c.reason}</td>
                  <td>
                    {c.eligible && !c.alreadyIssuedNumber ? (
                      <button
                        type="button"
                        className={styles.btnSecondary}
                        disabled={busy}
                        onClick={() =>
                          issue(
                            {
                              mode: 'single',
                              userId: c.userId,
                              certificateType: c.certificateType,
                              awardKey: c.awardKey,
                            },
                            'Belge üretildi',
                          )
                        }
                      >
                        Üret
                      </button>
                    ) : c.eligibilityStatus === 'no_attendance' && !c.alreadyIssuedNumber ? (
                      <button
                        type="button"
                        className={styles.btnSecondary}
                        disabled={busy}
                        onClick={() =>
                          issue(
                            {
                              mode: 'single',
                              userId: c.userId,
                              certificateType: c.certificateType,
                              awardKey: c.awardKey,
                              confirmNoAttendance: true,
                            },
                            'Yoklama kaydı olmayan katılımcı için belge onaylanarak üretildi',
                          )
                        }
                      >
                        Onayla ve üret
                      </button>
                    ) : c.alreadyIssuedNumber ? (
                      <span className={styles.mono}>{c.alreadyIssuedNumber}</span>
                    ) : (
                      '—'
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* 3. Issued certificates */}
      <section className={styles.panel}>
        <h2 className={styles.panelTitle}>Üretilen belgeler</h2>
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th>Numara</th>
                <th>Ad</th>
                <th>Tür</th>
                <th>Durum</th>
                <th>Bağlantılar</th>
                <th>İptal</th>
              </tr>
            </thead>
            <tbody>
              {(data.issued ?? []).length === 0 && (
                <tr>
                  <td colSpan={6} className={styles.muted}>Henüz belge üretilmemiş.</td>
                </tr>
              )}
              {(data.issued ?? []).map((cert: any) => (
                <tr key={cert.id}>
                  <td className={styles.mono}>{cert.certificateNumber}</td>
                  <td>{cert.recipientName}</td>
                  <td>{TYPE_TR[cert.certificateType] ?? cert.certificateType}{cert.awardLabel ? ` · ${cert.awardLabel}` : ''}</td>
                  <td>
                    <span className={`${styles.badge} ${cert.status === 'valid' ? styles.badgeOk : styles.badgeDanger}`}>
                      {cert.status === 'valid' ? 'Geçerli' : 'İptal edildi'}
                    </span>
                  </td>
                  <td>
                    <div className={styles.actions} style={{ marginTop: 0 }}>
                      <a className={styles.btnSecondary} href={`/api/certificates/${cert.certificateNumber}/pdf`}>
                        PDF indir
                      </a>
                      <a className={styles.btnSecondary} href={`/certificates/${cert.certificateNumber}`}>
                        Doğrula
                      </a>
                    </div>
                  </td>
                  <td>
                    {cert.status === 'valid' ? (
                      <div className={styles.actions} style={{ marginTop: 0 }}>
                        <input
                          type="text"
                          placeholder="İptal gerekçesi"
                          value={revokeReasons[cert.id] ?? ''}
                          onChange={(e) => setRevokeReasons({ ...revokeReasons, [cert.id]: e.target.value })}
                        />
                        <button
                          type="button"
                          className={styles.btnDanger}
                          disabled={busy}
                          onClick={() => revoke(cert.id)}
                        >
                          İptal et
                        </button>
                      </div>
                    ) : (
                      <span className={styles.muted}>{cert.revokeReason}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* 4. History */}
      {(data.history ?? []).length > 0 && (
        <section className={styles.panel}>
          <h2 className={styles.panelTitle}>Belge geçmişi</h2>
          <p className={styles.muted}>
            {data.historyTruncated
              ? 'En yeni 200 kayıt gösteriliyor; daha eski kayıtlar listede yer almıyor.'
              : `${data.history.length} belge geçmişi kaydı gösteriliyor.`}
          </p>
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>Belge no</th>
                  <th>İşlem</th>
                  <th>Yapan</th>
                  <th>Gerekçe</th>
                  <th>Tarih</th>
                </tr>
              </thead>
              <tbody>
                {data.history.map((h: any) => (
                  <tr key={h.id}>
                    <td className={styles.mono}>{h.certificateNumber}</td>
                    <td>{h.action === 'issued' ? 'Üretildi' : 'İptal edildi'}</td>
                    <td>{h.actorName}</td>
                    <td>{h.reason || '—'}</td>
                    <td>{new Date(h.createdAt).toLocaleString('tr-TR', { timeZone: 'Europe/Istanbul' })}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
