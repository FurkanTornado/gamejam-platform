'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useId, useRef, useState } from 'react';
import { ThemeControls } from '@/app/components/theme-controls';
import styles from '@/app/components/site-chrome.module.css';

export function SiteHeaderClient({
  authenticated,
  winnerHref,
  winnerPage = false,
  winnerOverlay = false,
}: {
  authenticated: boolean;
  winnerHref: string | null;
  winnerPage?: boolean;
  winnerOverlay?: boolean;
}) {
  const pathname = usePathname();
  const [menuOpen, setMenuOpen] = useState(false);
  const drawerId = useId();
  const triggerRef = useRef<HTMLButtonElement | null>(null);

  const isHome = pathname === '/';
  const isArchive = pathname === '/archive';
  const isWinner = winnerPage || pathname === '/winner' || pathname === winnerHref;
  const isGames = pathname === '/games' || (pathname.startsWith('/games/') && !isWinner);
  const isSubmit = pathname === '/submit';
  const isAccount = pathname === '/sign-in';

  const items = [
    { href: '/', label: 'Ana Sayfa', current: isHome },
    { href: '/games', label: 'Oyunlar', current: isGames },
    ...(winnerHref ? [{ href: '/winner', label: 'Kazanan', current: isWinner }] : []),
    { href: '/submit', label: 'Oyun Ekle', current: isSubmit },
    { href: '/archive', label: 'Arşiv', current: isArchive },
  ];

  useEffect(() => {
    if (!menuOpen) return;
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMenuOpen(false);
        triggerRef.current?.focus();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [menuOpen]);

  return (
    <>
      <a className="skip-link" href="#icerik">
        İçeriğe atla
      </a>
      <header
        className={`${styles.header} ${winnerOverlay ? styles.headerOverlay : ''} ${winnerOverlay && menuOpen ? styles.headerOverlayMenuOpen : ''}`}
      >
        <div className={`container ${styles.headerInner}`}>
          <Link className={styles.brand} href="/" aria-label="Game Jam Platform ana sayfa">
            <span className={styles.brandMark} aria-hidden="true">GJ</span>
            <span>
              gamejam<span className={styles.brandMuted}>.platform</span>
            </span>
          </Link>

          <nav className={styles.primaryNav} aria-label="Ana gezinme">
            {items.map((item) => (
              <Link
                key={item.href}
                className={styles.navLink}
                href={item.href}
                aria-current={item.current ? 'page' : undefined}
              >
                {item.label}
              </Link>
            ))}
          </nav>

          <div className={styles.tools}>
            <ThemeControls />
            <Link
              className={`${styles.navLink} ${styles.accountLink}`}
              href="/sign-in"
              aria-current={isAccount ? 'page' : undefined}
            >
              {authenticated ? 'Hesabım' : 'Giriş'}
            </Link>
            <button
              ref={triggerRef}
              type="button"
              className={`${styles.toolBtn} ${styles.menuToggle}`}
              aria-expanded={menuOpen}
              aria-controls={drawerId}
              aria-label={menuOpen ? 'Gezinme menüsünü kapat' : 'Gezinme menüsünü aç'}
              onClick={() => setMenuOpen((prev) => !prev)}
            >
              <span className={styles.toolIcon} aria-hidden="true">
                {menuOpen ? (
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                    <path d="M6 6l12 12M18 6 6 18" />
                  </svg>
                ) : (
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                    <path d="M4 7h16M4 12h16M4 17h16" />
                  </svg>
                )}
              </span>
            </button>
          </div>
        </div>

        {menuOpen && (
          <nav
            id={drawerId}
            className={styles.mobileDrawer}
            aria-label="Mobil gezinme"
          >
            <div className={`container ${styles.mobileDrawerInner}`}>
              {items.map((item) => (
                <Link
                  key={item.href}
                  className={styles.mobileNavLink}
                  href={item.href}
                  aria-current={item.current ? 'page' : undefined}
                  onClick={() => setMenuOpen(false)}
                >
                  <span>{item.label}</span>
                  <span aria-hidden="true">→</span>
                </Link>
              ))}
              <Link
                className={styles.mobileNavLink}
                href="/sign-in"
                aria-current={isAccount ? 'page' : undefined}
                onClick={() => setMenuOpen(false)}
              >
                <span>{authenticated ? 'Hesabım' : 'Giriş'}</span>
                <span aria-hidden="true">→</span>
              </Link>
              <Link
                className={styles.mobileNavLink}
                href="/organizer/events"
                onClick={() => setMenuOpen(false)}
              >
                <span>Organizatör alanı</span>
                <span aria-hidden="true">↗</span>
              </Link>
              <div className={styles.mobileToolsRow}>
                <ThemeControls alwaysShowLabels />
              </div>
            </div>
          </nav>
        )}
      </header>
    </>
  );
}
