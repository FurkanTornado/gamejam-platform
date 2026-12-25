'use client';

import Link from 'next/link';
import styles from '@/app/status-page.module.css';

type ErrorPageProps = {
  error: Error & { digest?: string };
  retry?: () => void;
  reset: () => void;
};

export default function ErrorPage({ retry, reset }: ErrorPageProps) {
  function handleRetry() {
    if (retry) {
      retry();
      return;
    }
    reset();
  }

  return (
    <div className={styles.page}>
      <header className={styles.topbar}>
        <div className={`container ${styles.topbarInner}`}>
          <Link className={styles.brand} href="/" aria-label="Game Jam Platform ana sayfa">
            <span className={styles.brandMark} aria-hidden="true">GJ</span>
            <span>
              gamejam<span className={styles.brandMuted}>.platform</span>
            </span>
          </Link>
          <nav className={styles.nav} aria-label="Ana gezinme">
            <Link className={styles.navLink} href="/">Etkinlikler</Link>
            <Link className={styles.navLink} href="/archive">Arşiv</Link>
          </nav>
        </div>
      </header>

      <main id="icerik" className={`container ${styles.main}`} role="alert">
        <div className={styles.card}>
          <p className={styles.codeLabel}>Beklenmeyen hata</p>
          <h1 className={styles.title}>Etkinlikleri yükleyemedik.</h1>
          <p className={styles.description}>
            Geçici bir sorun oluştu. Biraz sonra yeniden deneyebilir veya ana sayfaya dönebilirsin.
          </p>
          <div className={styles.actions}>
            <button type="button" className="btn btn-primary" onClick={handleRetry}>
              Yeniden dene
            </button>
            <Link className="btn btn-ghost" href="/">Ana sayfaya dön</Link>
          </div>
        </div>
      </main>

      <footer className={styles.footer}>
        <div className="container">Game Jam Platform</div>
      </footer>
    </div>
  );
}
