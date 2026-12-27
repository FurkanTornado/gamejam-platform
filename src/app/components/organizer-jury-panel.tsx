'use client';

import { useCallback, useEffect, useState } from 'react';
import styles from './w05-panels.module.css';

type Criterion = {
  key: string;
  name: string;
  description: string;
  minScore: number;
  maxScore: number;
  weight: number;
};

type Overview = {
  event: { id: string; slug: string; name: string };
  rubric: { criteria: Criterion[]; locked: boolean } | null;
  juryMembers: Array<{ userId: string; name: string; email: string }>;
  pinnedGames: Array<{ gameId: string; slug: string; title: string; teamName: string; versionNumber: number }>;
  assignments: Array<{
    id: string;
    juryUserId: string;
    juryName: string;
    scope: 'all' | 'selected';
    gameId: string | null;
    gameTitle: string | null;
    active: boolean;
    endReason: string;
  }>;
  exclusions: Array<{
    id: string;
    gameId: string;
    juryUserId: string;
    juryName: string;
    reason: string;
    active: boolean;
  }>;
  evaluations: Array<{
    id: string;
    gameId: string;
    juryUserId: string;
    juryName: string;
    scores: Record<string, number>;
    teamFeedback: string;
    privateNote: string;
    status: 'draft' | 'submitted';
    revision: number;
    updatedAt: string;
  }>;
  missing: Array<{
    gameId: string;
    gameTitle: string;
    juryUserId: string;
    juryName: string;
    status: 'missing' | 'draft';
  }>;
  history: Array<{
    id: string;
    evaluationId: string;
    action: string;
    afterStatus: string;
    actorName: string;
    reason: string;
    createdAt: string;
  }>;
  historyTruncated?: boolean;
};

const ACTION_TR: Record<string, string> = {
  draft_saved: 'Taslak kaydedildi',
  submitted: 'Onaylandı',
  reopened: 'Yeniden açıldı',
};

const defaultCriterion = (): Criterion => ({
  key: '',
  name: '',
  description: '',
  minScore: 0,
  maxScore: 10,
  weight: 0,
});

export function OrganizerJuryPanel({ slug }: { slug: string }) {
  const [data, setData] = useState<Overview | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const [criteria, setCriteria] = useState<Criterion[]>([
    { key: 'yaraticilik', name: 'Yaratıcılık', description: 'Özgün fikir ve tema uyumu', minScore: 0, maxScore: 10, weight: 40 },
    { key: 'oynanis', name: 'Oynanış', description: 'Mekanik kalitesi ve akıcılık', minScore: 0, maxScore: 10, weight: 60 },
  ]);
  const [assignJuryId, setAssignJuryId] = useState('');
  const [assignScope, setAssignScope] = useState<'all' | 'selected'>('all');
  const [assignGameId, setAssignGameId] = useState('');
  const [reasons, setReasons] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch(`/api/events/${encodeURIComponent(slug)}/jury/manage`, {
        cache: 'no-store',
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message ?? 'Jüri bilgileri yüklenemedi.');
      setData(json as Overview);
      if (json.rubric?.criteria?.length) {
        setCriteria(json.rubric.criteria);
      }
      if (!assignJuryId && json.juryMembers?.[0]?.userId) {
        setAssignJuryId(json.juryMembers[0].userId);
      }
      if (!assignGameId && json.pinnedGames?.[0]?.gameId) {
        setAssignGameId(json.pinnedGames[0].gameId);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Veriler alınamadı.');
    } finally {
      setLoading(false);
    }
  }, [slug, assignJuryId, assignGameId]);

  useEffect(() => {
    void load();
  }, [load]);

  const weightSum = criteria.reduce((sum, c) => sum + (Number(c.weight) || 0), 0);

  async function saveRubric(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const res = await fetch(`/api/events/${encodeURIComponent(slug)}/jury/manage`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ criteria }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message ?? 'Ölçütler kaydedilemedi.');
      setMessage('Değerlendirme ölçütleri kaydedildi.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'İşlem başarısız.');
    } finally {
      setBusy(false);
    }
  }

  async function handleAssign(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const res = await fetch(`/api/events/${encodeURIComponent(slug)}/jury/assignments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          juryUserId: assignJuryId,
          scope: assignScope,
          gameId: assignScope === 'selected' ? assignGameId : undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message ?? 'Atama yapılamadı.');
      setMessage('Jüri ataması kaydedildi.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Atama başarısız.');
    } finally {
      setBusy(false);
    }
  }

  async function handleEndAssignment(id: string) {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const res = await fetch(`/api/events/${encodeURIComponent(slug)}/jury/assignments?id=${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: reasons[`assign:${id}`] ?? 'Organizatör tarafından sonlandırıldı.' }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message ?? 'Atama sonlandırılamadı.');
      setMessage('Atama sonlandırıldı.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'İşlem başarısız.');
    } finally {
      setBusy(false);
    }
  }

  async function handleExclude(gameId: string, juryUserId: string) {
    const key = `excl:${gameId}:${juryUserId}`;
    const reason = (reasons[key] ?? '').trim();
    if (!reason) {
      setError('Hariç tutma için gerekçe yazmalısınız.');
      return;
    }
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const res = await fetch(`/api/events/${encodeURIComponent(slug)}/jury/exclusions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ gameId, juryUserId, reason }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message ?? 'Hariç tutma kaydedilemedi.');
      setMessage('Jüri üyesi bu oyun için hariç tutuldu.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'İşlem başarısız.');
    } finally {
      setBusy(false);
    }
  }

  async function handleReopen(evaluationId: string) {
    const key = `reopen:${evaluationId}`;
    const reason = (reasons[key] ?? '').trim();
    if (!reason) {
      setError('Yeniden açmak için gerekçe yazmalısınız.');
      return;
    }
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const res = await fetch(`/api/events/${encodeURIComponent(slug)}/jury/reopen/${encodeURIComponent(evaluationId)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message ?? 'Değerlendirme yeniden açılamadı.');
      setMessage('Değerlendirme yeniden açıldı; önceki kayıt geçmişte saklandı.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'İşlem başarısız.');
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <p className={styles.muted}>Jüri yönetimi yükleniyor…</p>;
  if (!data) return <p className={styles.error}>{error || 'Veri bulunamadı.'}</p>;

  const locked = Boolean(data.rubric?.locked);
  const gameTitleMap = new Map(data.pinnedGames.map((g) => [g.gameId, g.title]));

  return (
    <div>
      {message && <p className={styles.success} role="status">{message}</p>}
      {error && <p className={styles.error} role="alert">{error}</p>}

      {/* 1. Rubric */}
      <section className={styles.panel}>
        <h2 className={styles.panelTitle}>Değerlendirme ölçütleri</h2>
        <p className={styles.muted}>
          Ağırlıkların toplamı tam <strong>100</strong> olmalıdır. İlk değerlendirme kaydedildikten sonra ölçütler kilitlenir.
        </p>
        {locked && (
          <p className={styles.notice}>
            Bu etkinlikte değerlendirme başladığı için ölçütler artık değiştirilemez.
          </p>
        )}
        <form onSubmit={saveRubric}>
          <div className={styles.cardList}>
            {criteria.map((criterion, idx) => (
              <div key={idx} className={styles.criteriaRow}>
                <label className={styles.field}>
                  Ölçüt adı
                  <input
                    type="text"
                    required
                    disabled={locked || busy}
                    value={criterion.name}
                    onChange={(e) => {
                      const next = [...criteria];
                      next[idx] = { ...next[idx], name: e.target.value };
                      setCriteria(next);
                    }}
                  />
                </label>
                <label className={styles.field}>
                  Açıklama
                  <input
                    type="text"
                    disabled={locked || busy}
                    value={criterion.description}
                    onChange={(e) => {
                      const next = [...criteria];
                      next[idx] = { ...next[idx], description: e.target.value };
                      setCriteria(next);
                    }}
                  />
                </label>
                <label className={styles.field}>
                  En düşük
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    required
                    disabled={locked || busy}
                    value={criterion.minScore}
                    onChange={(e) => {
                      const next = [...criteria];
                      next[idx] = { ...next[idx], minScore: Number(e.target.value) };
                      setCriteria(next);
                    }}
                  />
                </label>
                <label className={styles.field}>
                  En yüksek
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    required
                    disabled={locked || busy}
                    value={criterion.maxScore}
                    onChange={(e) => {
                      const next = [...criteria];
                      next[idx] = { ...next[idx], maxScore: Number(e.target.value) };
                      setCriteria(next);
                    }}
                  />
                </label>
                <label className={styles.field}>
                  Ağırlık (%)
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    max="100"
                    required
                    disabled={locked || busy}
                    value={criterion.weight}
                    onChange={(e) => {
                      const next = [...criteria];
                      next[idx] = { ...next[idx], weight: Number(e.target.value) };
                      setCriteria(next);
                    }}
                  />
                </label>
                <button
                  type="button"
                  className={styles.btnSecondary}
                  disabled={locked || busy || criteria.length <= 1}
                  onClick={() => setCriteria(criteria.filter((_, i) => i !== idx))}
                >
                  Sil
                </button>
              </div>
            ))}
          </div>
          <div className={styles.actions}>
            <span className={`${styles.badge} ${Math.abs(weightSum - 100) < 0.001 ? styles.badgeOk : styles.badgeWarn}`}>
              Toplam ağırlık: {weightSum}
            </span>
            {!locked && (
              <>
                <button
                  type="button"
                  className={styles.btnSecondary}
                  disabled={busy}
                  onClick={() => setCriteria([...criteria, defaultCriterion()])}
                >
                  Ölçüt ekle
                </button>
                <button type="submit" className={styles.btnPrimary} disabled={busy}>
                  Ölçütleri kaydet
                </button>
              </>
            )}
          </div>
        </form>
      </section>

      {/* 2. Assignments */}
      <section className={styles.panel}>
        <h2 className={styles.panelTitle}>Jüri görevlendirmeleri</h2>
        {data.juryMembers.length === 0 ? (
          <p className={styles.muted}>Bu etkinlikte henüz etkin jüri rolü atanmış kullanıcı bulunmuyor.</p>
        ) : (
          <form onSubmit={handleAssign} className={styles.grid3}>
            <label className={styles.field}>
              Jüri üyesi
              <select value={assignJuryId} onChange={(e) => setAssignJuryId(e.target.value)} required>
                {data.juryMembers.map((j) => (
                  <option key={j.userId} value={j.userId}>
                    {j.name} ({j.email})
                  </option>
                ))}
              </select>
            </label>
            <label className={styles.field}>
              Kapsam
              <select
                value={assignScope}
                onChange={(e) => setAssignScope(e.target.value as 'all' | 'selected')}
              >
                <option value="all">Bütün sabitlenmiş oyunlar</option>
                <option value="selected">Seçili oyun</option>
              </select>
            </label>
            {assignScope === 'selected' && (
              <label className={styles.field}>
                Oyun
                <select value={assignGameId} onChange={(e) => setAssignGameId(e.target.value)} required>
                  {data.pinnedGames.map((g) => (
                    <option key={g.gameId} value={g.gameId}>
                      {g.title} ({g.teamName})
                    </option>
                  ))}
                </select>
              </label>
            )}
            <div className={styles.full}>
              <button type="submit" className={styles.btnPrimary} disabled={busy}>
                Jüri görevlendir
              </button>
            </div>
          </form>
        )}

        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th>Jüri</th>
                <th>Kapsam</th>
                <th>Durum</th>
                <th>İşlem</th>
              </tr>
            </thead>
            <tbody>
              {data.assignments.length === 0 && (
                <tr>
                  <td colSpan={4} className={styles.muted}>Henüz atama yok.</td>
                </tr>
              )}
              {data.assignments.map((a) => (
                <tr key={a.id}>
                  <td>{a.juryName}</td>
                  <td>{a.scope === 'all' ? 'Tüm oyunlar' : a.gameTitle ?? 'Seçili oyun'}</td>
                  <td>
                    <span className={`${styles.badge} ${a.active ? styles.badgeOk : ''}`}>
                      {a.active ? 'Etkin' : 'Sonlandırıldı'}
                    </span>
                  </td>
                  <td>
                    {a.active && (
                      <button
                        type="button"
                        className={styles.btnSecondary}
                        disabled={busy}
                        onClick={() => handleEndAssignment(a.id)}
                      >
                        Sonlandır
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* 3. Missing evaluations */}
      <section className={styles.panel}>
        <h2 className={styles.panelTitle}>Eksik değerlendirmeler ({data.missing.length})</h2>
        {data.missing.length === 0 ? (
          <p className={styles.success}>Atanmış tüm değerlendirmeler tamamlandı.</p>
        ) : (
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>Oyun</th>
                  <th>Jüri</th>
                  <th>Durum</th>
                  <th>Gerekçeyle hariç tut</th>
                </tr>
              </thead>
              <tbody>
                {data.missing.map((m) => {
                  const key = `excl:${m.gameId}:${m.juryUserId}`;
                  return (
                    <tr key={key}>
                      <td>{m.gameTitle}</td>
                      <td>{m.juryName}</td>
                      <td>
                        <span className={`${styles.badge} ${styles.badgeWarn}`}>
                          {m.status === 'draft' ? 'Taslakta' : 'Eksik'}
                        </span>
                      </td>
                      <td>
                        <div className={styles.actions} style={{ marginTop: 0 }}>
                          <input
                            type="text"
                            placeholder="Hariç tutma gerekçesi"
                            aria-label={`${m.juryName} hariç tutma gerekçesi`}
                            value={reasons[key] ?? ''}
                            onChange={(e) => setReasons({ ...reasons, [key]: e.target.value })}
                          />
                          <button
                            type="button"
                            className={styles.btnDanger}
                            disabled={busy}
                            onClick={() => handleExclude(m.gameId, m.juryUserId)}
                          >
                            Hariç tut
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* 4. Evaluations & Private notes */}
      <section className={styles.panel}>
        <h2 className={styles.panelTitle}>Değerlendirmeler ve özel notlar</h2>
        <p className={styles.muted}>Organizatöre özel notlar yalnız bu ekranda görünür.</p>
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th>Oyun</th>
                <th>Jüri</th>
                <th>Durum</th>
                <th>Takıma geri bildirim</th>
                <th>Özel not</th>
                <th>Yeniden aç</th>
              </tr>
            </thead>
            <tbody>
              {data.evaluations.length === 0 && (
                <tr>
                  <td colSpan={6} className={styles.muted}>Henüz değerlendirme girilmemiş.</td>
                </tr>
              )}
              {data.evaluations.map((ev) => {
                const key = `reopen:${ev.id}`;
                return (
                  <tr key={ev.id}>
                    <td>{gameTitleMap.get(ev.gameId) ?? 'Oyun'}</td>
                    <td>{ev.juryName}</td>
                    <td>
                      <span className={`${styles.badge} ${ev.status === 'submitted' ? styles.badgeOk : styles.badgeWarn}`}>
                        {ev.status === 'submitted' ? 'Onaylandı' : 'Taslak'}
                      </span>
                    </td>
                    <td>{ev.teamFeedback || '—'}</td>
                    <td>{ev.privateNote || '—'}</td>
                    <td>
                      {ev.status === 'submitted' && (
                        <div className={styles.actions} style={{ marginTop: 0 }}>
                          <input
                            type="text"
                            placeholder="Yeniden açma gerekçesi"
                            aria-label={`${ev.juryName} yeniden açma gerekçesi`}
                            value={reasons[key] ?? ''}
                            onChange={(e) => setReasons({ ...reasons, [key]: e.target.value })}
                          />
                          <button
                            type="button"
                            className={styles.btnSecondary}
                            disabled={busy}
                            onClick={() => handleReopen(ev.id)}
                          >
                            Yeniden aç
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* 5. History */}
      {data.history.length > 0 && (
        <section className={styles.panel}>
          <h2 className={styles.panelTitle}>Değerlendirme geçmişi</h2>
          <p className={styles.muted}>
            {data.historyTruncated
              ? 'En yeni 200 kayıt gösteriliyor; daha eski kayıtlar listede yer almıyor.'
              : `${data.history.length} değerlendirme geçmişi kaydı gösteriliyor.`}
          </p>
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>İşlem</th>
                  <th>Yapan</th>
                  <th>Gerekçe</th>
                  <th>Tarih</th>
                </tr>
              </thead>
              <tbody>
                {data.history.map((h) => (
                  <tr key={h.id}>
                    <td>{ACTION_TR[h.action] ?? h.action}</td>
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
