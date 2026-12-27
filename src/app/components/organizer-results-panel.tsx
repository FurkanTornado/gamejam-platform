'use client';

import { useCallback, useEffect, useState } from 'react';
import { istanbulLocalInput } from '@/lib/selection/selection-time';
import styles from './w05-panels.module.css';

function formatScore(val: string) {
  const num = Number(val);
  if (!Number.isFinite(num)) return val;
  return num.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

const STATUS_TR: Record<string, string> = {
  finalized: 'Kesinleşti (yayımlanmadı)',
  published: 'Yayımlandı',
  revoked: 'Geri alındı',
  superseded: 'Düzeltildi (eski kayıt)',
};

export function OrganizerResultsPanel({ slug }: { slug: string }) {
  const [resultsData, setResultsData] = useState<any>(null);
  const [votingData, setVotingData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const [awardKind, setAwardKind] = useState<'rank' | 'peoples_choice' | 'special'>('special');
  const [awardLabel, setAwardLabel] = useState('');
  const [awardRank, setAwardRank] = useState(1);
  const [awardGameId, setAwardGameId] = useState('');
  const [awardReason, setAwardReason] = useState('');

  const [publishAt, setPublishAt] = useState('');
  const [revokeReason, setRevokeReason] = useState('');
  const [correctionReason, setCorrectionReason] = useState('');

  const [voteStarts, setVoteStarts] = useState('');
  const [voteEnds, setVoteEnds] = useState('');
  const [voteReasons, setVoteReasons] = useState<Record<string, string>>({});
  const [reinstateReasons, setReinstateReasons] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [rRes, vRes] = await Promise.all([
        fetch(`/api/events/${encodeURIComponent(slug)}/results/manage`, { cache: 'no-store' }),
        fetch(`/api/events/${encodeURIComponent(slug)}/votes/manage`, { cache: 'no-store' }),
      ]);
      const rJson = await rRes.json();
      const vJson = await vRes.json();
      if (!rRes.ok) throw new Error(rJson?.error?.message ?? 'Sonuç bilgileri alınamadı.');
      if (!vRes.ok) throw new Error(vJson?.error?.message ?? 'Oylama bilgileri alınamadı.');
      setResultsData(rJson);
      setVotingData(vJson);
      if (!awardGameId && rJson.pinnedGames?.[0]?.gameId) {
        setAwardGameId(rJson.pinnedGames[0].gameId);
      }
      setVoteStarts(istanbulLocalInput(vJson.settings?.startsAt ?? null));
      setVoteEnds(istanbulLocalInput(vJson.settings?.endsAt ?? null));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Veriler yüklenemedi.');
    } finally {
      setLoading(false);
    }
  }, [slug, awardGameId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function postResultsAction(payload: Record<string, unknown>, okText: string) {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const res = await fetch(`/api/events/${encodeURIComponent(slug)}/results/manage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message ?? 'İşlem başarısız.');
      setMessage(okText);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'İşlem başarısız.');
    } finally {
      setBusy(false);
    }
  }

  async function saveVoteWindow(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const res = await fetch(`/api/events/${encodeURIComponent(slug)}/votes/manage`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ startsAt: voteStarts || null, endsAt: voteEnds || null }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message ?? 'Oylama penceresi kaydedilemedi.');
      setMessage('Halk oylaması saatleri kaydedildi.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'İşlem başarısız.');
    } finally {
      setBusy(false);
    }
  }

  async function invalidateVote(voteId: string) {
    const reason = (voteReasons[voteId] ?? '').trim();
    if (!reason) {
      setError('Geçersiz sayma gerekçesi yazmalısınız.');
      return;
    }
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const res = await fetch(`/api/events/${encodeURIComponent(slug)}/votes/manage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ voteId, reason }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message ?? 'Oy geçersiz sayılamadı.');
      setMessage('Oy gerekçeyle geçersiz sayıldı.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'İşlem başarısız.');
    } finally {
      setBusy(false);
    }
  }

  async function reinstateVote(voteId: string) {
    const reason = (reinstateReasons[voteId] ?? '').trim();
    if (!reason) {
      setError('Oy hakkı geri verme gerekçesi yazmalısınız.');
      return;
    }
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const res = await fetch(`/api/events/${encodeURIComponent(slug)}/votes/manage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'reinstate', voteId, reason }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message ?? 'Oy hakkı geri verilemedi.');
      setMessage('Oy hakkı gerekçeyle geri verildi.');
      setReinstateReasons((prev) => {
        const next = { ...prev };
        delete next[voteId];
        return next;
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'İşlem başarısız.');
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <p className={styles.muted}>Sonuç ve oylama yönetimi yükleniyor…</p>;
  if (!resultsData) return <p className={styles.error}>{error || 'Veri bulunamadı.'}</p>;

  const activeSnapshot = resultsData.snapshots?.find((s: any) => s.status === 'finalized' || s.status === 'published');

  return (
    <div>
      {message && <p className={styles.success} role="status">{message}</p>}
      {error && <p className={styles.error} role="alert">{error}</p>}

      {/* 1. Ranked preview & Finalize */}
      <section className={styles.panel}>
        <h2 className={styles.panelTitle}>Sıralama ön izlemesi ve kesinleştirme</h2>
        {resultsData.missingCount > 0 ? (
          <p className={styles.notice}>
            {resultsData.missingCount} atanmış değerlendirme eksik veya taslakta. Bütün değerlendirmeler onaylanmadan veya gerekçeyle hariç tutulmadan sonuç kesinleşmez.
          </p>
        ) : (
          <p className={styles.muted}>Tüm atanmış değerlendirmeler tamamlandı.</p>
        )}
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th>Sıra</th>
                <th>Oyun</th>
                <th>Takım</th>
                <th>Değerlendirme</th>
                <th>Puan</th>
              </tr>
            </thead>
            <tbody>
              {(resultsData.previewRanked ?? []).length === 0 && (
                <tr>
                  <td colSpan={5} className={styles.muted}>Henüz sıralanacak onaylı değerlendirme yok.</td>
                </tr>
              )}
              {(resultsData.previewRanked ?? []).map((row: any) => (
                <tr key={row.gameId}>
                  <td>{row.rank}{row.tied ? ' (eşit)' : ''}</td>
                  <td>{row.title}</td>
                  <td>{row.teamName}</td>
                  <td>{row.evaluationCount}</td>
                  <td><strong>{formatScore(row.score)}</strong></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!activeSnapshot && (
          <div className={styles.actions}>
            <button
              type="button"
              className={styles.btnPrimary}
              disabled={busy || resultsData.missingCount > 0}
              onClick={() => postResultsAction({ action: 'finalize' }, 'Sonuçlar değişmez kayıt olarak kesinleştirildi.')}
            >
              Sonuçları kesinleştir
            </button>
          </div>
        )}
      </section>

      {/* 2. Award definitions */}
      <section className={styles.panel}>
        <h2 className={styles.panelTitle}>Ödül kategorileri</h2>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void postResultsAction(
              {
                action: 'add_award',
                kind: awardKind,
                label: awardLabel,
                rankPosition: awardKind === 'rank' ? awardRank : undefined,
                gameId: awardKind === 'special' ? awardGameId : undefined,
                reason: awardKind === 'special' ? awardReason : undefined,
              },
              'Ödül tanımı eklendi.',
            );
            setAwardLabel('');
            setAwardReason('');
          }}
          className={styles.grid3}
        >
          <label className={styles.field}>
            Ödül türü
            <select value={awardKind} onChange={(e) => setAwardKind(e.target.value as any)}>
              <option value="rank">Derece ödülü</option>
              <option value="peoples_choice">Halkın favorisi</option>
              <option value="special">Özel ödül</option>
            </select>
          </label>
          <label className={styles.field}>
            Ödül adı
            <input required type="text" value={awardLabel} onChange={(e) => setAwardLabel(e.target.value)} />
          </label>
          {awardKind === 'rank' && (
            <label className={styles.field}>
              Derece sırası
              <input type="number" min={1} max={10} value={awardRank} onChange={(e) => setAwardRank(Number(e.target.value))} />
            </label>
          )}
          {awardKind === 'special' && (
            <>
              <label className={styles.field}>
                Oyun
                <select value={awardGameId} onChange={(e) => setAwardGameId(e.target.value)} required>
                  {(resultsData.pinnedGames ?? []).map((g: any) => (
                    <option key={g.gameId} value={g.gameId}>{g.title}</option>
                  ))}
                </select>
              </label>
              <label className={`${styles.field} ${styles.full}`}>
                Gerekçe
                <input required type="text" value={awardReason} onChange={(e) => setAwardReason(e.target.value)} />
              </label>
            </>
          )}
          <div className={styles.full}>
            <button type="submit" className={styles.btnSecondary} disabled={busy}>
              Ödül ekle
            </button>
          </div>
        </form>

        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th>Tür</th>
                <th>Ad</th>
                <th>Detay</th>
                <th>İşlem</th>
              </tr>
            </thead>
            <tbody>
              {(resultsData.awardDefinitions ?? []).length === 0 && (
                <tr>
                  <td colSpan={4} className={styles.muted}>Varsayılan olarak 1., 2., 3. derece ve Halkın Favorisi ödülleri kullanılır.</td>
                </tr>
              )}
              {(resultsData.awardDefinitions ?? []).map((d: any) => (
                <tr key={d.id}>
                  <td>{d.kind === 'rank' ? 'Derece' : d.kind === 'peoples_choice' ? 'Halkın favorisi' : 'Özel ödül'}</td>
                  <td>{d.label}</td>
                  <td>{d.kind === 'rank' ? `${d.rankPosition}. sıra` : d.gameTitle ? `${d.gameTitle} — ${d.reason}` : 'En çok geçerli oy'}</td>
                  <td>
                    <button
                      type="button"
                      className={styles.btnSecondary}
                      disabled={busy}
                      onClick={() => postResultsAction({ action: 'delete_award', awardId: d.id }, 'Ödül tanımı silindi.')}
                    >
                      Sil
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* 3. Snapshots & Publishing */}
      <section className={styles.panel}>
        <h2 className={styles.panelTitle}>Kesinleşmiş sonuç kayıtları ve yayın</h2>
        {(resultsData.snapshots ?? []).length === 0 && (
          <p className={styles.muted}>Henüz kesinleşmiş sonuç kaydı bulunmuyor.</p>
        )}
        <div className={styles.cardList}>
          {(resultsData.snapshots ?? []).map((snap: any) => (
            <div key={snap.id} className={styles.card}>
              <div className={styles.actions} style={{ marginTop: 0, justifyContent: 'space-between' }}>
                <strong>Kayıt #{snap.snapshotNumber}</strong>
                <span className={`${styles.badge} ${snap.isVisible ? styles.badgeOk : snap.status === 'revoked' ? styles.badgeDanger : styles.badgeWarn}`}>
                  {snap.status === 'published' && !snap.isVisible ? 'Yayın zamanlandı' : STATUS_TR[snap.status] ?? snap.status}
                </span>
              </div>
              {snap.publishAt && (
                <p className={styles.muted}>
                  Yayın zamanı: {new Date(snap.publishAt).toLocaleString('tr-TR', { timeZone: 'Europe/Istanbul' })} (Türkiye saati)
                </p>
              )}
              {snap.revokeReason && <p className={styles.muted}>Geri alma gerekçesi: {snap.revokeReason}</p>}
              {snap.correctionReason && <p className={styles.muted}>Düzeltme gerekçesi: {snap.correctionReason}</p>}

              {snap.status === 'finalized' && (
                <div className={styles.grid}>
                  <label className={styles.field}>
                    Zamanlı yayın (Türkiye saati, boş = hemen)
                    <input type="datetime-local" value={publishAt} onChange={(e) => setPublishAt(e.target.value)} />
                  </label>
                  <div className={styles.actions}>
                    <button
                      type="button"
                      className={styles.btnPrimary}
                      disabled={busy}
                      onClick={() =>
                        postResultsAction(
                          { action: 'publish', snapshotId: snap.id, publishAt: publishAt || undefined },
                          publishAt ? 'Sonuç yayını zamanlandı.' : 'Sonuçlar yayımlandı.',
                        )
                      }
                    >
                      {publishAt ? 'Yayını zamanla' : 'Hemen yayımla'}
                    </button>
                  </div>
                </div>
              )}

              {(snap.status === 'finalized' || (snap.status === 'published' && !snap.isVisible)) && (
                <div className={styles.actions}>
                  <input
                    type="text"
                    placeholder="Geri alma gerekçesi"
                    value={revokeReason}
                    onChange={(e) => setRevokeReason(e.target.value)}
                  />
                  <button
                    type="button"
                    className={styles.btnDanger}
                    disabled={busy}
                    onClick={() => postResultsAction({ action: 'revoke', snapshotId: snap.id, reason: revokeReason }, 'Sonuç kaydı geri alındı.')}
                  >
                    Yayımdan önce geri al
                  </button>
                </div>
              )}

              {snap.status === 'published' && snap.isVisible && (
                <div className={styles.actions}>
                  <input
                    type="text"
                    placeholder="Düzeltme gerekçesi"
                    value={correctionReason}
                    onChange={(e) => setCorrectionReason(e.target.value)}
                  />
                  <button
                    type="button"
                    className={styles.btnSecondary}
                    disabled={busy}
                    onClick={() =>
                      postResultsAction(
                        { action: 'correct', snapshotId: snap.id, reason: correctionReason, publishImmediately: false },
                        'Düzeltme kaydı hazırlandı; eski sonuç yayımlanana kadar görünür kalır.',
                      )
                    }
                  >
                    Düzeltme hazırla
                  </button>
                  <button
                    type="button"
                    className={styles.btnDanger}
                    disabled={busy}
                    onClick={() =>
                      postResultsAction(
                        { action: 'correct', snapshotId: snap.id, reason: correctionReason, publishImmediately: true },
                        'Gerekçeli düzeltme kaydı yayımlandı.',
                      )
                    }
                  >
                    Yeni düzeltme yayımla
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      </section>

      {/* 4. Public voting settings & vote audit */}
      <section className={styles.panel}>
        <h2 className={styles.panelTitle}>Halk oylaması ayarları</h2>
        <p className={styles.muted}>Saatler Türkiye saatidir (Europe/Istanbul). Yalnız yayımlanmış, demo olmayan oyunlar oylanır.</p>
        {votingData?.votingLocked && (
          <p className={styles.notice}>
            Kesinleşmiş veya yayımlanmış sonuç kaydı varken oylama saatleri değiştirilemez ve oylama yeniden açılamaz. Yayımlanmamış sonuç geri alınırsa saatler tekrar düzenlenebilir.
          </p>
        )}
        <form onSubmit={saveVoteWindow} className={styles.grid}>
          <label className={styles.field}>
            Oylama başlangıcı
            <input type="datetime-local" disabled={Boolean(votingData?.votingLocked)} value={voteStarts} onChange={(e) => setVoteStarts(e.target.value)} />
          </label>
          <label className={styles.field}>
            Oylama bitişi
            <input type="datetime-local" disabled={Boolean(votingData?.votingLocked)} value={voteEnds} onChange={(e) => setVoteEnds(e.target.value)} />
          </label>
          <div className={styles.full}>
            <button type="submit" className={styles.btnPrimary} disabled={busy || Boolean(votingData?.votingLocked)}>
              Oylama saatlerini kaydet
            </button>
          </div>
        </form>

        <hr className={styles.divider} />
        <h3>Geçerli oy sayıları (yalnız organizatör görür)</h3>
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th>Oyun</th>
                <th>Geçerli oy</th>
              </tr>
            </thead>
            <tbody>
              {(votingData?.games ?? []).map((g: any) => (
                <tr key={g.gameId}>
                  <td>{g.title}</td>
                  <td><strong>{g.voteCount}</strong></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <hr className={styles.divider} />
        <h3>Oy kayıtları ve kötüye kullanım denetimi</h3>
        <p className={styles.muted}>
          {votingData?.votesTruncated
            ? 'En yeni 500 oy kaydı gösteriliyor; daha eski kayıtlar listede yer almıyor.'
            : `${(votingData?.votes ?? []).length} oy kaydı gösteriliyor.`}
        </p>
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th>Seçmen</th>
                <th>Oyun</th>
                <th>Durum</th>
                <th>İşlem</th>
              </tr>
            </thead>
            <tbody>
              {(votingData?.votes ?? []).length === 0 && (
                <tr>
                  <td colSpan={4} className={styles.muted}>Henüz oy kullanılmamış.</td>
                </tr>
              )}
              {(votingData?.votes ?? []).map((v: any) => (
                <tr key={v.id}>
                  <td>{v.voterName}</td>
                  <td>{v.gameTitle}{!v.isGamePublished ? ' (yayından kalktı)' : ''}</td>
                  <td>
                    <span className={`${styles.badge} ${v.status === 'valid' ? styles.badgeOk : styles.badgeDanger}`}>
                      {v.status === 'valid' ? 'Geçerli' : 'Geçersiz sayıldı'}
                    </span>
                  </td>
                  <td>
                    {v.status === 'valid' ? (
                      <div className={styles.actions} style={{ marginTop: 0 }}>
                        <input
                          type="text"
                          placeholder="Geçersiz sayma gerekçesi"
                          value={voteReasons[v.id] ?? ''}
                          onChange={(e) => setVoteReasons({ ...voteReasons, [v.id]: e.target.value })}
                        />
                        <button
                          type="button"
                          className={styles.btnDanger}
                          disabled={busy}
                          onClick={() => invalidateVote(v.id)}
                        >
                          Geçersiz say
                        </button>
                      </div>
                    ) : (
                      <div>
                        <span className={styles.muted}>{v.invalidatedReason}</span>
                        {v.votingBlocked && (
                          <div className={styles.actions} style={{ marginTop: 6 }}>
                            <input
                              type="text"
                              placeholder="Hak geri verme gerekçesi"
                              value={reinstateReasons[v.id] ?? ''}
                              onChange={(e) => setReinstateReasons({ ...reinstateReasons, [v.id]: e.target.value })}
                            />
                            <button
                              type="button"
                              className={styles.btnSecondary}
                              disabled={busy}
                              onClick={() => reinstateVote(v.id)}
                            >
                              Oy hakkını geri ver
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {(votingData?.voteHistory ?? []).length > 0 && (
          <>
            <hr className={styles.divider} />
            <h3>Oy hakkı değişiklik geçmişi</h3>
            <p className={styles.muted}>
              {votingData.voteHistoryTruncated
                ? 'En yeni 200 değişiklik gösteriliyor; daha eski kayıtlar listede yer almıyor.'
                : `${votingData.voteHistory.length} değişiklik kaydı gösteriliyor.`}
            </p>
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>Seçmen</th>
                    <th>İşlem</th>
                    <th>Yapan</th>
                    <th>Gerekçe</th>
                    <th>Tarih</th>
                  </tr>
                </thead>
                <tbody>
                  {votingData.voteHistory.map((h: any) => (
                    <tr key={h.id}>
                      <td>{h.voterName}</td>
                      <td>{h.action === 'invalidated' ? 'Oy geçersiz sayıldı (hak kapandı)' : 'Oy hakkı geri verildi'}</td>
                      <td>{h.actorName}</td>
                      <td>{h.reason}</td>
                      <td>{new Date(h.createdAt).toLocaleString('tr-TR', { timeZone: 'Europe/Istanbul' })}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
