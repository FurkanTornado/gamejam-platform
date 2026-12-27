'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import styles from './games.module.css';

export function GamePlayer({
  title,
  publicReference,
  gameHref,
}: {
  title: string;
  publicReference: string;
  gameHref: string;
}) {
  const frame = useRef<HTMLIFrameElement | null>(null);
  const [restart, setRestart] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const source = `/api/game-content/${publicReference}/public/index.html`;

  function restartGame() {
    setLoaded(false);
    setRestart((value) => value + 1);
  }

  function focusGame() {
    window.requestAnimationFrame(() => {
      frame.current?.focus({ preventScroll: true });
      frame.current?.contentWindow?.focus();
    });
  }

  useEffect(() => {
    const currentFrame = frame.current;
    if (!currentFrame) return;

    let didLoad = false;
    const handleLoad = () => {
      didLoad = true;
      setLoaded(true);
      focusGame();
    };

    currentFrame.addEventListener('load', handleLoad);
    focusGame();
    const fallbackTimer = window.setTimeout(() => {
      if (didLoad) return;
      setLoaded(true);
      focusGame();
    }, 1200);

    return () => {
      currentFrame.removeEventListener('load', handleLoad);
      window.clearTimeout(fallbackTimer);
    };
  }, [restart]);

  return (
    <section className={styles.playerShell} aria-label={`${title} oyun alanı`}>
      <div className={styles.playerToolbar}>
        <button className={styles.secondary} type="button" onClick={restartGame}>
          Yeniden başlat
        </button>
        <button
          className={styles.secondary}
          type="button"
          onClick={() => void frame.current?.requestFullscreen()}
        >
          Tam ekran
        </button>
        <Link className={styles.secondary} href={gameHref}>
          Oyundan çık
        </Link>
      </div>
      <div className={styles.screen}>
        {!loaded && (
          <p className={styles.playerLoading} role="status" aria-live="polite">
            Oyun yükleniyor…
          </p>
        )}
        <iframe
          key={restart}
          ref={frame}
          src={source}
          title={`${title} oynanışı`}
          tabIndex={0}
          sandbox="allow-scripts allow-pointer-lock"
          allow="fullscreen; gamepad"
          referrerPolicy="no-referrer"
        />
      </div>
    </section>
  );
}
