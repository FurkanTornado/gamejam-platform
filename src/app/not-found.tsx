import Link from 'next/link';
import styles from '@/app/status-page.module.css';

export default function NotFound() {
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

      <main id="icerik" className={`container ${styles.main}`} role="status">
        <div className={styles.card}>
          <p className={styles.codeLabel}>404 · Sayfa bulunamadı</p>
          <h1 className={styles.title}>Bu sayfa burada yok.</h1>
          <p className={styles.description}>
            Aradığın etkinlik kaldırılmış, henüz yayınlanmamış veya bağlantı adresi değişmiş olabilir.
          </p>
          <div className={styles.actions}>
            <Link className="btn btn-primary" href="/">Yayındaki etkinliklere dön</Link>
            <Link className="btn btn-ghost" href="/archive">Arşive göz at</Link>
          </div>
        </div>
      </main>

      <footer className={styles.footer}>
        <div className="container">Game Jam Platform</div>
      </footer>
    </div>
  );
}
