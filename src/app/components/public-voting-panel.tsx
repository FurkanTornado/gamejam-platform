'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import styles from './w05-panels.module.css';

export function PublicVotingPanel({
  slug,
  authenticated,
}: {
  slug: string;
  authenticated: boolean;
}) {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [busyGameId, setBusyGameId] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch(`/api/events/${encodeURIComponent(slug)}/votes`, { cache: 'no-store' });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message ?? 'Oylama bilgileri alınamadı.');
      setData(json);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Veriler alınamadı.');
    } finally {
      setLoading(false);
    }
  }, [slug]);

  useEffect(() => {
    void load();
  }, [load]);

  async function vote(gameId: string) {
    setBusyGameId(gameId);
    setMessage('');
    setError('');
    try {
      const res = await fetch(`/api/events/${encodeURIComponent(slug)}/votes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ gameId }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message ?? 'Oy kaydedilemedi.');
      setMessage(
        json.repeated
          ? 'Oyunuz zaten bu oyunda kayıtlı.'
          : json.moved
            ? 'Oyunuz bu oyuna taşındı.'
            : 'Oyunuz başarıyla kaydedildi.',
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Oy verilemedi.');
    } finally {
      setBusyGameId(null);
    }
  }

  if (loading) return <p className={styles.muted}>Oylama yükleniyor…</p>;
  if (!data) return <p className={styles.error}>{error || 'Etkinlik bulunamadı.'}</p>;

  const { settings, games, myVote, resultsPublished, votingBlocked } = data;
  const statusText = settings.isOpen
    ? 'Oylama açık'
    : settings.hasEnded
      ? 'Oylama sona erdi'
      : 'Oylama henüz açılmadı';

  return (
    <div>
      <section className={styles.panel}>
        <div className={styles.actions} style={{ marginTop: 0, justifyContent: 'space-between' }}>
          <span className={`${styles.badge} ${settings.isOpen ? styles.badgeOk : styles.badgeWarn}`}>
            {statusText}
          </span>
          {settings.endsAt && (
            <span className={styles.muted}>
              Bitiş: {new Date(settings.endsAt).toLocaleString('tr-TR', { timeZone: 'Europe/Istanbul' })} (Türkiye saati)
            </span>
          )}
        </div>
        {votingBlocked && (
          <p className={styles.error} role="alert">
            Geçersiz sayılan bir oy nedeniyle bu etkinlikteki oy hakkınız kapatıldı. İtirazınız varsa organizatör ile iletişime geçebilirsiniz.
          </p>
        )}
        {myVote && (
          <p className={styles.notice}>
            Mevcut oyunuz: <strong>{myVote.gameTitle}</strong>
            {!myVote.isGamePublished && ' (bu oyun yayından kaldırıldı; başka bir oyuna oy verebilirsiniz)'}
          </p>
        )}
        {!authenticated && (
          <p className={styles.notice}>
            Oy vermek için giriş yapmanız gerekir.{' '}
            <Link href={`/organizer/sign-in?mode=applicant&event=${encodeURIComponent(slug)}&section=vote`}>
              Giriş yap →
            </Link>
          </p>
        )}
        {!resultsPublished && (
          <p className={styles.muted}>
            Oy sayıları sonuçlar yayımlanana kadar gizlidir. Kişilerin hangi oyuna oy verdiği hiçbir zaman açıklanmaz.
          </p>
        )}
      </section>

      {message && <p className={styles.success} role="status">{message}</p>}
      {error && <p className={styles.error} role="alert">{error}</p>}

      {games.length === 0 ? (
        <section className={styles.panel}>
          <p className={styles.muted}>Bu etkinlikte henüz oylanabilir yayımlanmış oyun bulunmuyor.</p>
        </section>
      ) : (
        <div className={styles.voteGrid}>
          {games.map((game: any) => {
            const selected = myVote?.gameId === game.gameId;
            return (
              <article
                key={game.gameId}
                className={`${styles.voteCard} ${selected ? styles.voteCardSelected : ''}`}
              >
                <div className={styles.voteCover}>
                  {game.hasCover ? (
                    <img
                      src={`/api/game-content/${game.slug}.v${game.versionNumber}/public/media/cover`}
                      alt={`${game.title} kapak görseli`}
                    />
                  ) : (
                    <span className={styles.voteFallback} aria-hidden="true">GJ</span>
                  )}
                </div>
                <div className={styles.voteBody}>
                  <p className={styles.eyebrow}>{game.teamName}</p>
                  <h2 className={styles.panelTitle}>{game.title}</h2>
                  {game.shortDescription && <p className={styles.muted}>{game.shortDescription}</p>}
                  {resultsPublished && typeof game.voteCount === 'number' && (
                    <p className={styles.muted}>
                      <strong>{game.voteCount}</strong> geçerli oy
                    </p>
                  )}
                  <div className={styles.actions} style={{ marginTop: 'auto' }}>
                    <Link className={styles.btnSecondary} href={`/games/${game.slug}`}>
                      İncele
                    </Link>
                    {authenticated && settings.isOpen && !game.isOwnTeam && !votingBlocked && (
                      <button
                        type="button"
                        className={selected ? styles.btnSecondary : styles.btnPrimary}
                        disabled={busyGameId === game.gameId}
                        onClick={() => vote(game.gameId)}
                      >
                        {selected ? 'Oy verildi' : myVote ? 'Oyumu buraya taşı' : 'Oy ver'}
                      </button>
                    )}
                    {game.isOwnTeam && (
                      <span className={styles.badge}>Kendi takımınız</span>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
