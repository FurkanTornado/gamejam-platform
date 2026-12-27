'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import type { PublishedWinnerInfo } from '@/lib/jury/jury-service';
import { PREFS_CHANGE_EVENT, resolveMotionMode } from '@/app/components/theme-preferences';
import styles from './game-winner-showcase.module.css';

function safeHttpsUrl(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' && !parsed.username && !parsed.password
      ? parsed.toString()
      : null;
  } catch {
    return null;
  }
}

function formatScoreTr(value: string): string {
  const num = Number(value);
  if (!Number.isFinite(num)) return value;
  return num.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function GameWinnerShowcase({
  game,
  winner,
}: {
  game: Record<string, any>;
  winner: PublishedWinnerInfo;
}) {
  const [paused, setPaused] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [scoresActive, setScoresActive] = useState(false);
  const scoresRef = useRef<HTMLElement | null>(null);
  const motionPaused = paused || reducedMotion;

  useEffect(() => {
    const syncMotionPreference = () => {
      const reduced = resolveMotionMode() === 'reduced';
      setReducedMotion(reduced);
      if (reduced) setScoresActive(true);
    };
    syncMotionPreference();
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    window.addEventListener(PREFS_CHANGE_EVENT, syncMotionPreference);
    media.addEventListener('change', syncMotionPreference);
    return () => {
      window.removeEventListener(PREFS_CHANGE_EVENT, syncMotionPreference);
      media.removeEventListener('change', syncMotionPreference);
    };
  }, []);

  useEffect(() => {
    if (reducedMotion || paused) {
      setScoresActive(true);
      return;
    }
    const target = scoresRef.current;
    if (!target || typeof IntersectionObserver === 'undefined') {
      setScoresActive(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          // Fills when entering viewport, smoothly empties when scrolling back above
          setScoresActive(entry.isIntersecting);
        }
      },
      { threshold: 0.2 },
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [paused, reducedMotion]);

  const coverSrc =
    game.hasCover && game.slug && game.versionNumber
      ? `/api/game-content/${game.slug}.v${game.versionNumber}/public/media/cover`
      : null;
  const screenshotCount = Number(game.screenshotCount ?? 0);
  const members = Array.isArray(game.members)
    ? (game.members as { name?: string; roleType?: string }[])
    : [];
  const tasks = Array.isArray(game.memberTasks)
    ? (game.memberTasks as { name?: string; task?: string }[])
    : [];
  const videoUrl = safeHttpsUrl(game.videoUrl);
  const githubUrl = safeHttpsUrl(game.githubUrl);
  const downloadUrl = safeHttpsUrl(game.downloadUrl);

  return (
    <article className={`${styles.showcase} ${motionPaused ? styles.paused : ''}`}>
      {!motionPaused && (
        <div className={styles.burst} aria-hidden="true">
          {Array.from({ length: 72 }, (_, index) => (
            <span
              key={index}
              className={styles.confetti}
              style={{
                top: `${18 + (index % 7) * 12}px`,
                width: `${7 + (index % 4) * 2}px`,
                height: `${12 + (index % 5) * 3}px`,
                animationDelay: `${(index % 12) * 24}ms`,
                animationDuration: `${1450 + (index % 8) * 130}ms`,
                '--confetti-drift': `${(((index * 47) % 101) - 50) * 0.72}vw`,
                '--confetti-drift-end': `${(((index * 47) % 101) - 50) * 1.22}vw`,
                '--confetti-mid-fall': `${(230 + (index % 9) * 36) * 0.7}px`,
                '--confetti-fall': `${230 + (index % 9) * 36}px`,
                '--confetti-mid-rotation': `${(index % 2 ? 1 : -1) * (190 + (index % 7) * 95) * 0.7}deg`,
                '--confetti-rotation': `${(index % 2 ? 1 : -1) * (190 + (index % 7) * 95)}deg`,
              } as React.CSSProperties}
            />
          ))}
        </div>
      )}

      <div className={styles.topbar}>
        <Link className="back-link" href={`/events/${winner.eventSlug}/results`}>
          ← Sonuçlara dön
        </Link>
        <button
          type="button"
          className={styles.motionBtn}
          aria-pressed={motionPaused}
          disabled={reducedMotion}
          onClick={() => setPaused((prev) => !prev)}
        >
          {reducedMotion ? 'Hareket azaltıldı' : paused ? 'Hareketi aç' : 'Hareketi durdur'}
        </button>
      </div>

      {/* Sahne 1: Kazanan açılışı */}
      <section className={`${styles.scene} ${styles.heroScene}`} aria-label="Kazanan oyun özeti">
        <div className={styles.coverFrame}>
          {coverSrc ? (
            <img src={coverSrc} alt={`${game.title} kapak görseli`} />
          ) : (
            <span className={styles.coverFallback} aria-hidden="true">GJ</span>
          )}
        </div>
        <div>
          <span className={styles.awardRibbon}>
            {winner.tied ? 'Paylaşılan Birincilik' : 'Dönemin Birincisi'} · {winner.eventName}
          </span>
          <h1 className={styles.heroTitle}>{game.title}</h1>
          <p className={styles.muted}>
            {game.shortDescription || game.description || 'Yayımlanan kazanan oyun.'}
          </p>
          <div className={styles.scoreHero}>
            <span className={styles.scoreNumber}>{formatScoreTr(winner.score)}</span>
            <span className={styles.muted}>/ 100 jüri puanı</span>
          </div>
          {winner.awards.length > 0 && (
            <div className={styles.awardsRow}>
              {winner.awards.map((award, idx) => (
                <span key={`${award.categoryLabel}-${idx}`} className={styles.awardChip}>
                  {award.categoryLabel}
                </span>
              ))}
            </div>
          )}
          <div className={styles.actions}>
            {game.hasHtml5 && (
              <Link className={styles.btnPrimary} href={`/games/${game.slug}/play`}>
                Oyna
              </Link>
            )}
            {game.hasDownload && (
              <a
                className={styles.btnSecondary}
                href={`/api/game-content/${game.slug}.v${game.versionNumber}/public/download`}
              >
                İndir
              </a>
            )}
            {githubUrl && (
              <a className={styles.btnSecondary} href={githubUrl} target="_blank" rel="noopener noreferrer">
                GitHub ↗
              </a>
            )}
            {downloadUrl && (
              <a className={styles.btnSecondary} href={downloadUrl} target="_blank" rel="noopener noreferrer">
                Dış indirme ↗
              </a>
            )}
          </div>
        </div>
      </section>

      {/* Sahne 2: Jüri değerlendirme özeti */}
      <section ref={scoresRef} className={styles.scene} aria-labelledby="winner-scores-heading">
        <h2 id="winner-scores-heading" className={styles.sectionHeading}>Jüri puan dağılımı</h2>
        <p className={styles.muted}>
          Ölçüt ortalamaları 0–100 ölçeğinde ağırlıklı olarak hesaplanmıştır.
        </p>
        <div className={styles.bars}>
          {winner.criterionAverages.map((criterion) => {
            const ratio = Math.max(0, Math.min(1, Number(criterion.average) / 100));
            return (
              <div key={criterion.key} className={styles.barRow}>
                <div className={styles.barLabel}>
                  <span>{criterion.name} (%{criterion.weight})</span>
                  <span>{formatScoreTr(criterion.average)}</span>
                </div>
                <div className={styles.barTrack} role="presentation">
                  <div
                    className={styles.barFill}
                    style={
                      {
                        '--bar-final': String(ratio),
                        '--bar-progress': motionPaused || scoresActive ? String(ratio) : '0',
                      } as React.CSSProperties
                    }
                  />
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Sahne 3: Hikâye ve oynanış */}
      {(game.description || game.instructions || videoUrl) && (
        <section className={styles.scene} aria-labelledby="winner-about-heading">
          <h2 id="winner-about-heading" className={styles.sectionHeading}>Oyun ve oynanış</h2>
          <div className={styles.split}>
            <div>
              {game.description && <p className={styles.muted}>{game.description}</p>}
              {videoUrl && (
                <p className={styles.muted}>
                  <a href={videoUrl} target="_blank" rel="noopener noreferrer">
                    Tanıtım videosunu aç ↗
                  </a>
                </p>
              )}
            </div>
            <div>
              {game.instructions ? (
                <>
                  <h3>Nasıl oynanır?</h3>
                  <p className={styles.muted}>{game.instructions}</p>
                </>
              ) : (
                <p className={styles.muted}>Ek oynanış notu paylaşılmamış.</p>
              )}
            </div>
          </div>
        </section>
      )}

      {/* Sahne 4: Görseller */}
      {screenshotCount > 0 && (
        <section className={styles.scene} aria-labelledby="winner-gallery-heading">
          <h2 id="winner-gallery-heading" className={styles.sectionHeading}>Ekran görüntüleri</h2>
          <div className={styles.screens}>
            {Array.from({ length: screenshotCount }, (_, index) => (
              <img
                key={index}
                src={`/api/game-content/${game.slug}.v${game.versionNumber}/public/media/screenshot/${index}`}
                alt={`${game.title} ekran görüntüsü ${index + 1}`}
                loading="lazy"
              />
            ))}
          </div>
        </section>
      )}

      {/* Sahne 5: Takım ve ödül gerekçesi */}
      <section className={styles.scene} aria-labelledby="winner-team-heading">
        <h2 id="winner-team-heading" className={styles.sectionHeading}>Takım ve katkılar</h2>
        <div className={styles.split}>
          <div>
            {members.length > 0 ? (
              <ul className={styles.memberList}>
                {members.map((member, index) => (
                  <li key={`${member.name}-${index}`}>
                    {member.name}
                    {member.roleType &&
                      ` · ${member.roleType === 'programmer' ? 'Programcı' : member.roleType === 'designer' ? 'Tasarımcı' : 'Takım üyesi'}`}
                  </li>
                ))}
              </ul>
            ) : (
              <p className={styles.muted}>Takım bilgisi bulunmuyor.</p>
            )}
          </div>
          <div>
            {tasks.length > 0 ? (
              <ul className={styles.memberList}>
                {tasks.map((item, index) => (
                  <li key={`${item.name}-${index}`}>
                    {item.name}: {item.task}
                  </li>
                ))}
              </ul>
            ) : (
              <p className={styles.muted}>
                Bu oyun {winner.eventName} etkinliğinde jüri değerlendirmesi sonucu birincilik elde etmiştir.
              </p>
            )}
          </div>
        </div>
      </section>
    </article>
  );
}
