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

type AssignedGame = {
  gameId: string;
  slug: string;
  title: string;
  teamName: string;
  pinnedVersionId: string;
  versionNumber: number;
  shortDescription: string;
  instructions: string;
  hasHtml5: boolean;
  hasDownload: boolean;
  hasCover: boolean;
  previewToken: string;
  excluded: boolean;
  evaluation: {
    id: string;
    scores: Record<string, number>;
    teamFeedback: string;
    privateNote: string;
    status: 'draft' | 'submitted';
    revision: number;
    updatedAt: string;
  } | null;
};

type DraftForm = {
  scores: Record<string, string>;
  teamFeedback: string;
  privateNote: string;
  revision: number;
  status: 'draft' | 'submitted';
};

export function JuryWorkspacePanel({ slug }: { slug: string }) {
  const [criteria, setCriteria] = useState<Criterion[]>([]);
  const [games, setGames] = useState<AssignedGame[]>([]);
  const [forms, setForms] = useState<Record<string, DraftForm>>({});
  const [playingGameId, setPlayingGameId] = useState<string | null>(null);
  const [conflicts, setConflicts] = useState<Record<string, { message: string; latestRevision: number }>>({});
  const [messages, setMessages] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [topError, setTopError] = useState('');
  const [busyGameId, setBusyGameId] = useState<string | null>(null);

  const load = useCallback(async (preserveGameIds?: Set<string>) => {
    setLoading(true);
    setTopError('');
    try {
      const res = await fetch(`/api/events/${encodeURIComponent(slug)}/jury`, { cache: 'no-store' });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message ?? 'Jüri alanı yüklenemedi.');
      const nextCriteria: Criterion[] = json.rubric?.criteria ?? [];
      const nextGames: AssignedGame[] = json.games ?? [];
      setCriteria(nextCriteria);
      setGames(nextGames);
      setForms((prev) => {
        const merged: Record<string, DraftForm> = { ...prev };
        for (const game of nextGames) {
          if (preserveGameIds?.has(game.gameId) && prev[game.gameId]) continue;
          const scores: Record<string, string> = {};
          for (const c of nextCriteria) {
            const val = game.evaluation?.scores?.[c.key];
            scores[c.key] = val !== undefined && val !== null ? String(val) : '';
          }
          merged[game.gameId] = {
            scores,
            teamFeedback: game.evaluation?.teamFeedback ?? '',
            privateNote: game.evaluation?.privateNote ?? '',
            revision: game.evaluation?.revision ?? 0,
            status: game.evaluation?.status ?? 'draft',
          };
        }
        return merged;
      });
    } catch (err) {
      setTopError(err instanceof Error ? err.message : 'Veriler alınamadı.');
    } finally {
      setLoading(false);
    }
  }, [slug]);

  useEffect(() => {
    void load();
  }, [load]);

  async function saveGame(game: AssignedGame, submit: boolean, overrideRevision?: number) {
    const form = forms[game.gameId];
    if (!form) return;
    setBusyGameId(game.gameId);
    setMessages((m) => ({ ...m, [game.gameId]: '' }));
    setErrors((e) => ({ ...e, [game.gameId]: '' }));

    const scorePayload: Record<string, string> = {};
    for (const [key, val] of Object.entries(form.scores)) {
      if (val.trim() !== '') scorePayload[key] = val.trim();
    }

    try {
      const res = await fetch(`/api/events/${encodeURIComponent(slug)}/jury/evaluations/${game.gameId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scores: scorePayload,
          teamFeedback: form.teamFeedback,
          privateNote: form.privateNote,
          submit,
          expectedRevision: overrideRevision ?? form.revision,
        }),
      });
      const json = await res.json();
      if (res.status === 409 && typeof json?.error?.currentRevision === 'number') {
        // Preserve the user's typed text and offer saving over the latest revision!
        setConflicts((prev) => ({
          ...prev,
          [game.gameId]: {
            message: json.error.message,
            latestRevision: json.error.currentRevision,
          },
        }));
        return;
      }
      if (!res.ok) {
        setErrors((prev) => ({ ...prev, [game.gameId]: json?.error?.message ?? 'Kayıt başarısız.' }));
        return;
      }
      setConflicts((prev) => {
        const copy = { ...prev };
        delete copy[game.gameId];
        return copy;
      });
      setForms((prev) => ({
        ...prev,
        [game.gameId]: {
          ...prev[game.gameId],
          revision: json.revision,
          status: json.status,
        },
      }));
      setMessages((prev) => ({
        ...prev,
        [game.gameId]: submit
          ? 'Değerlendirmeniz onaylandı ve kilitlendi.'
          : 'Taslak kaydedildi.',
      }));
    } catch (err) {
      setErrors((prev) => ({
        ...prev,
        [game.gameId]: err instanceof Error ? err.message : 'Kayıt sırasında hata oluştu.',
      }));
    } finally {
      setBusyGameId(null);
    }
  }

  if (loading) return <p className={styles.muted}>Atanan oyunlar yükleniyor…</p>;
  if (topError) return <p className={styles.error}>{topError}</p>;
  if (criteria.length === 0) {
    return <p className={styles.notice}>Organizatör henüz değerlendirme ölçütlerini tanımlamadı.</p>;
  }
  if (games.length === 0) {
    return <p className={styles.notice}>Şu anda size atanmış sabitlenmiş bir oyun bulunmuyor.</p>;
  }

  return (
    <div className={styles.cardList}>
      {games.map((game) => {
        const form = forms[game.gameId];
        if (!form) return null;
        const locked = form.status === 'submitted' || game.excluded;
        const conflict = conflicts[game.gameId];
        const previewPrefix = `/api/game-content/${game.pinnedVersionId}/p_${encodeURIComponent(game.previewToken)}`;

        return (
          <section key={game.gameId} className={styles.panel}>
            <div className={styles.actions} style={{ marginTop: 0, justifyContent: 'space-between' }}>
              <div>
                <p className={styles.eyebrow}>{game.teamName} · Sabitlenmiş Sürüm #{game.versionNumber}</p>
                <h2 className={styles.panelTitle}>{game.title}</h2>
              </div>
              <span className={`${styles.badge} ${game.excluded ? styles.badgeDanger : form.status === 'submitted' ? styles.badgeOk : styles.badgeWarn}`}>
                {game.excluded ? 'Hariç tutuldu' : form.status === 'submitted' ? 'Onaylandı' : 'Taslak'}
              </span>
            </div>

            {game.shortDescription && <p className={styles.muted}>{game.shortDescription}</p>}
            {game.instructions && (
              <p className={styles.muted}><strong>Oynanış:</strong> {game.instructions}</p>
            )}

            <div className={styles.actions}>
              {game.hasHtml5 && (
                <button
                  type="button"
                  className={styles.btnSecondary}
                  onClick={() => setPlayingGameId(playingGameId === game.gameId ? null : game.gameId)}
                >
                  {playingGameId === game.gameId ? 'Ön izlemeyi kapat' : 'Sabitlenmiş sürümü oyna'}
                </button>
              )}
            </div>

            {playingGameId === game.gameId && game.hasHtml5 && (
              <div className={styles.screenFrame}>
                <iframe
                  title={`${game.title} yalıtılmış jüri ön izlemesi`}
                  src={`${previewPrefix}/play`}
                  sandbox="allow-scripts allow-pointer-lock"
                  allow="fullscreen; gamepad"
                  referrerPolicy="no-referrer"
                />
              </div>
            )}

            {conflict && (
              <div className={styles.conflictBox} role="alert">
                <strong>Sürüm çakışması (409)</strong>
                <p>{conflict.message}</p>
                <div className={styles.actions} style={{ marginTop: 0 }}>
                  <button
                    type="button"
                    className={styles.btnPrimary}
                    disabled={busyGameId === game.gameId}
                    onClick={() => saveGame(game, false, conflict.latestRevision)}
                  >
                    Güncel kaydın üstüne yeniden kaydet
                  </button>
                  <button
                    type="button"
                    className={styles.btnSecondary}
                    onClick={() => {
                      const c = { ...conflicts };
                      delete c[game.gameId];
                      setConflicts(c);
                      void load();
                    }}
                  >
                    Güncel kaydı yükle
                  </button>
                </div>
              </div>
            )}

            {messages[game.gameId] && <p className={styles.success} role="status">{messages[game.gameId]}</p>}
            {errors[game.gameId] && <p className={styles.error} role="alert">{errors[game.gameId]}</p>}

            <hr className={styles.divider} />

            <div className={styles.grid}>
              {criteria.map((c) => (
                <label key={c.key} className={styles.field}>
                  {c.name} ({c.minScore}–{c.maxScore} · %{c.weight})
                  {c.description && <span className={styles.muted} style={{ fontWeight: 400 }}>{c.description}</span>}
                  <input
                    type="number"
                    step="0.01"
                    min={c.minScore}
                    max={c.maxScore}
                    disabled={locked || busyGameId === game.gameId}
                    value={form.scores[c.key] ?? ''}
                    onChange={(e) =>
                      setForms((prev) => ({
                        ...prev,
                        [game.gameId]: {
                          ...prev[game.gameId],
                          scores: { ...prev[game.gameId].scores, [c.key]: e.target.value },
                        },
                      }))
                    }
                  />
                </label>
              ))}

              <label className={`${styles.field} ${styles.full}`}>
                Takıma geri bildirim (sonuçlar yayımlandığında takım görür)
                <textarea
                  disabled={locked || busyGameId === game.gameId}
                  value={form.teamFeedback}
                  onChange={(e) =>
                    setForms((prev) => ({
                      ...prev,
                      [game.gameId]: { ...prev[game.gameId], teamFeedback: e.target.value },
                    }))
                  }
                />
              </label>

              <label className={`${styles.field} ${styles.full}`}>
                Organizatöre özel not (yalnız organizatör görür)
                <textarea
                  disabled={locked || busyGameId === game.gameId}
                  value={form.privateNote}
                  onChange={(e) =>
                    setForms((prev) => ({
                      ...prev,
                      [game.gameId]: { ...prev[game.gameId], privateNote: e.target.value },
                    }))
                  }
                />
              </label>
            </div>

            {!locked && (
              <div className={styles.actions}>
                <button
                  type="button"
                  className={styles.btnSecondary}
                  disabled={busyGameId === game.gameId}
                  onClick={() => saveGame(game, false)}
                >
                  Taslak olarak kaydet
                </button>
                <button
                  type="button"
                  className={styles.btnPrimary}
                  disabled={busyGameId === game.gameId}
                  onClick={() => saveGame(game, true)}
                >
                  Değerlendirmeyi onayla
                </button>
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}
