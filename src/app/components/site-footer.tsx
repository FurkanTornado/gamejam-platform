import Link from 'next/link';
import { ThemeControls } from '@/app/components/theme-controls';
import styles from '@/app/components/site-chrome.module.css';

export function SiteFooter() {
  return (
    <footer className={styles.footer}>
      <div className="container">
        <div className={styles.footerGrid}>
          <div>
            <h2 className={styles.footerHeading}>Gezinme</h2>
            <ul className={styles.footerList}>
              <li>
                <Link className={styles.footerLink} href="/">
                  Yayındaki etkinlikler
                </Link>
              </li>
              <li>
                <Link className={styles.footerLink} href="/archive">
                  Geçmiş etkinlik arşivi
                </Link>
              </li>
              <li>
                <Link className={styles.footerLink} href="/organizer/events">
                  Organizatör alanı <span aria-hidden="true">↗</span>
                </Link>
              </li>
            </ul>
          </div>

          <div>
            <h2 className={styles.footerHeading}>Görünüm ve erişilebilirlik</h2>
            <p className={styles.footerText}>
              Açık ve koyu görünüm tercihiniz tarayıcınızda saklanır. Sistem hareket azaltma tercihi otomatik olarak uygulanır.
            </p>
            <div className={styles.footerPrefs}>
              <ThemeControls alwaysShowLabels />
            </div>
          </div>

          <div>
            <h2 className={styles.footerHeading}>Platform</h2>
            <p className={styles.footerText}>
              Üniversite Game Jam etkinliklerinin duyuru, başvuru ve dönem arşivi akışlarını tek çatı altında toplar.
            </p>
          </div>
        </div>

        <div className={styles.footerBottom}>
          <span><strong>Game Jam Platform</strong> · Fikirler küçük başlar, oyunlar birlikte büyür.</span>
          <span>Saat dilimi: Türkiye saati (TSİ, UTC+03:00)</span>
        </div>
      </div>
    </footer>
  );
}
