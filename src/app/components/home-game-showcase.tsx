'use client';

import { useRef, useState, type KeyboardEvent, type UIEvent } from 'react';
import Link from 'next/link';
import type { PublicGame } from '@/app/components/game-card';
import styles from '@/app/components/home-game-showcase.module.css';

export function HomeGameShowcase({
  games,
  winnerSlugs,
  winnerDestination,
}: {
  games: PublicGame[];
  winnerSlugs: string[];
  winnerDestination: string | null;
}) {
  const trackRef = useRef<HTMLDivElement>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const winners = new Set(winnerSlugs);

  function selectGame(index: number) {
    if (games.length === 0) return;
    const nextIndex = (index + games.length) % games.length;
    setActiveIndex(nextIndex);
    const slide = trackRef.current?.children.item(nextIndex) as HTMLElement | null;
    if (!slide) return;
    const reducedMotion =
      window.matchMedia('(prefers-reduced-motion: reduce)').matches ||
      document.documentElement.dataset.motion === 'reduced';
    trackRef.current?.scrollTo({
      left: slide.offsetLeft,
      behavior: reducedMotion ? 'auto' : 'smooth',
    });
  }

  function handleScroll(event: UIEvent<HTMLDivElement>) {
    const track = event.currentTarget;
    if (track.clientWidth === 0) return;
    const nextIndex = Math.round(track.scrollLeft / track.clientWidth);
    setActiveIndex(Math.max(0, Math.min(nextIndex, games.length - 1)));
  }

  function handleKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      selectGame(activeIndex - 1);
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      selectGame(activeIndex + 1);
    }
  }

  if (games.length === 0) return null;

  const current = games[activeIndex] ?? games[0];

  return (
    <section className={styles.section} aria-labelledby="home-game-showcase-title" onKeyDown={handleKeyDown}>
      <div className="container">
        <div className={styles.sectionHead}>
          <div>
            <p className={styles.eyebrow}>Topluluktan</p>
            <h2 id="home-game-showcase-title" className={styles.sectionTitle}>Oyun sahnesi</h2>
            <p className={styles.sectionLead}>Game jam takımlarının yayımladığı oyunları keşfet.</p>
          </div>
          <Link className="btn btn-ghost" href="/games">Tüm oyunları gör <span aria-hidden="true">↗</span></Link>
        </div>

        <div className={styles.frame}>
          <div
            id="home-game-showcase-track"
            ref={trackRef}
            className={styles.track}
            onScroll={handleScroll}
            role="group"
            aria-label="Öne çıkan oyunlar"
          >
            {games.map((game, index) => {
              const isWinner = winners.has(game.slug);
              const destination = isWinner
                ? winnerDestination ?? '/winner'
                : `/games/${encodeURIComponent(game.slug)}`;
              const coverUrl = game.hasCover && game.versionNumber
                ? `/api/game-content/${encodeURIComponent(game.slug)}.v${game.versionNumber}/public/media/cover`
                : null;

              return (
                <article className={styles.slide} data-showcase-index={index} data-game-slug={game.slug} key={game.slug}>
                  <div className={styles.media}>
                    {coverUrl ? (
                      <img
                        src={coverUrl}
                        alt={`${game.title} kapak görseli`}
                        loading={index === 0 ? 'eager' : 'lazy'}
                        fetchPriority={index === 0 ? 'high' : 'auto'}
                        decoding="async"
                      />
                    ) : (
                      <div className={styles.coverFallback} aria-hidden="true"><span>GJ</span></div>
                    )}
                    <span className={styles.mediaLabel}>{isWinner ? 'Dönemin Kazananı' : 'Öne çıkan oyun'}</span>
                  </div>
                  <div className={styles.copy}>
                    <p className={styles.meta}>
                      <span>{game.eventName} · {game.eventYear}</span>
                      {game.genre && <span>{game.genre}</span>}
                    </p>
                    <h3 className={styles.gameTitle}>{game.title}</h3>
                    <p className={styles.description}>
                      {game.shortDescription || 'Bu oyunun tanıtımı yakında eklenecek.'}
                    </p>
                    <Link className={styles.action} href={destination}>
                      {isWinner ? 'Kazanan sayfasını gör' : 'Oyun sayfasını aç'}
                      <span aria-hidden="true">↗</span>
                    </Link>
                  </div>
                </article>
              );
            })}
          </div>

          <div className={styles.controls}>
            <div className={styles.gameNav} role="group" aria-label="Öne çıkan oyunu seç">
              {games.map((game, index) => (
                <button
                  className={styles.gameTab}
                  type="button"
                  key={game.slug}
                  aria-pressed={index === activeIndex}
                  aria-controls="home-game-showcase-track"
                  onClick={() => selectGame(index)}
                >
                  {game.title}
                </button>
              ))}
            </div>
            {games.length > 1 && (
              <div className={styles.arrows}>
                <button type="button" className={styles.arrow} aria-label="Önceki oyun" onClick={() => selectGame(activeIndex - 1)}>←</button>
                <button type="button" className={styles.arrow} aria-label="Sonraki oyun" onClick={() => selectGame(activeIndex + 1)}>→</button>
              </div>
            )}
          </div>
          <p className="sr-only" role="status" aria-live="polite" aria-atomic="true">
            {activeIndex + 1} / {games.length}: {current.title}
          </p>
        </div>
      </div>
    </section>
  );
}
