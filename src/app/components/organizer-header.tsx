'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useId, useRef, useState } from 'react';
import { SignOutButton } from '@/app/components/sign-out-button';
import { ThemeControls } from '@/app/components/theme-controls';
import styles from '@/app/components/organizer-header.module.css';

type OrganizerHeaderProps = {
  authenticated?: boolean;
  event?: {
    slug: string;
  };
};

type NavItem = {
  href: string;
  label: string;
  active: boolean;
  externalMark?: boolean;
};

export function OrganizerHeader({ authenticated = false, event }: OrganizerHeaderProps) {
  const pathname = usePathname();
  const [menuOpen, setMenuOpen] = useState(false);
  const drawerId = useId();
  const triggerRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const handleKey = (keyEvent: KeyboardEvent) => {
      if (keyEvent.key === 'Escape') {
        setMenuOpen(false);
        triggerRef.current?.focus();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [menuOpen]);

  const baseEventHref = event ? `/organizer/events/${event.slug}` : null;
  const globalNavItems: NavItem[] = authenticated
    ? [
        {
          href: '/organizer/events',
          label: 'Etkinlik listesi',
          active: pathname === '/organizer/events',
        },
        {
          href: '/organizer/reports',
          label: 'Yıllar arası rapor',
          active: pathname === '/organizer/reports',
        },
        {
          href: '/',
          label: 'Ziyaretçi görünümü',
          active: false,
          externalMark: true,
        },
      ]
    : [
        {
          href: '/',
          label: 'Ziyaretçi görünümü',
          active: false,
          externalMark: true,
        },
      ];

  const eventNavItems: NavItem[] =
    authenticated && baseEventHref
      ? [
          {
            href: baseEventHref,
            label: 'Ayarlar',
            active: pathname === baseEventHref,
          },
          {
            href: `${baseEventHref}/applications`,
            label: 'Başvurular',
            active: pathname === `${baseEventHref}/applications`,
          },
          {
            href: `${baseEventHref}/selection`,
            label: 'Aday seçimi',
            active: pathname === `${baseEventHref}/selection`,
          },
          {
            href: `${baseEventHref}/training`,
            label: 'Eğitimler',
            active: pathname === `${baseEventHref}/training`,
          },
          {
            href: `${baseEventHref}/payouts`,
            label: 'Hakedişler',
            active: pathname === `${baseEventHref}/payouts`,
          },
          {
            href: `${baseEventHref}/preview`,
            label: 'Ön izleme',
            active: pathname === `${baseEventHref}/preview`,
          },
          {
            href: `${baseEventHref}/teams`,
            label: 'Takımlar',
            active: pathname === `${baseEventHref}/teams`,
          },
          {
            href: `${baseEventHref}/jam`,
            label: 'Yarışma',
            active: pathname === `${baseEventHref}/jam`,
          },
          {
            href: `${baseEventHref}/games`,
            label: 'Oyun teslimleri',
            active: pathname === `${baseEventHref}/games`,
          },
          {
            href: `${baseEventHref}/announcements`,
            label: 'Duyurular',
            active: pathname === `${baseEventHref}/announcements`,
          },
          {
            href: `${baseEventHref}/social`,
            label: 'Sosyal alan',
            active: pathname === `${baseEventHref}/social`,
          },
          {
            href: `${baseEventHref}/budget`,
            label: 'Sponsor ve bütçe',
            active: pathname === `${baseEventHref}/budget`,
          },
          {
            href: `${baseEventHref}/jury`,
            label: 'Jüri',
            active: pathname === `${baseEventHref}/jury`,
          },
          {
            href: `${baseEventHref}/results`,
            label: 'Sonuçlar',
            active: pathname === `${baseEventHref}/results`,
          },
          {
            href: `${baseEventHref}/certificates`,
            label: 'Sertifikalar',
            active: pathname === `${baseEventHref}/certificates`,
          },
          {
            href: `${baseEventHref}/reports`,
            label: 'Raporlar',
            active: pathname === `${baseEventHref}/reports`,
          },
        ]
      : [];

  const navItems: NavItem[] = authenticated
    ? [globalNavItems[0], ...eventNavItems, globalNavItems[1]]
    : globalNavItems;

  return (
    <>
      <a className="skip-link" href="#icerik">
        İçeriğe atla
      </a>
      <header className={styles.header}>
        <div className={`container ${styles.headerInner}`}>
          <div className={styles.brandGroup}>
            <Link
              className={styles.brand}
              href={authenticated ? '/organizer/events' : '/'}
              aria-label={authenticated ? 'Organizatör etkinlik listesi' : 'Game Jam Platform ana sayfa'}
            >
              <span className={styles.brandMark} aria-hidden="true">GJ</span>
              <span>
                gamejam<span className={styles.brandMuted}>.platform</span>
              </span>
            </Link>
            <span className={styles.areaTag}>Organizatör</span>
          </div>

          <nav className={styles.primaryNav} aria-label="Organizatör gezinme">
            {globalNavItems.map((item) => (
              <Link
                key={item.href}
                className={styles.navLink}
                href={item.href}
                aria-current={item.active ? 'page' : undefined}
              >
                {item.label}
              </Link>
            ))}
          </nav>

          <div className={styles.tools}>
            <ThemeControls />
            {authenticated && (
              <div className={`${styles.signOutWrap} ${styles.desktopSignOut}`}>
                <SignOutButton mode="organizer" />
              </div>
            )}
            <button
              ref={triggerRef}
              type="button"
              className={styles.menuToggle}
              aria-expanded={menuOpen}
              aria-controls={drawerId}
              aria-label={menuOpen ? 'Gezinme menüsünü kapat' : 'Gezinme menüsünü aç'}
              onClick={() => setMenuOpen((prev) => !prev)}
            >
              {menuOpen ? (
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                  <path d="M6 6l12 12M18 6 6 18" />
                </svg>
              ) : (
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                  <path d="M4 7h16M4 12h16M4 17h16" />
                </svg>
              )}
            </button>
          </div>
        </div>

        {menuOpen && (
          <nav
            id={drawerId}
            className={styles.mobileDrawer}
            aria-label="Mobil organizatör gezinme"
          >
            <div className={`container ${styles.mobileDrawerInner}`}>
              {navItems.map((item) => (
                <Link
                  key={item.href}
                  className={styles.mobileNavLink}
                  href={item.href}
                  aria-current={item.active ? 'page' : undefined}
                  onClick={() => setMenuOpen(false)}
                >
                  <span>{item.label}</span>
                  <span aria-hidden="true">{item.externalMark ? '↗' : '→'}</span>
                </Link>
              ))}
              <div className={styles.mobileToolsRow}>
                <ThemeControls alwaysShowLabels />
                {authenticated && (
                  <div className={styles.mobileSignOut}>
                    <SignOutButton mode="organizer" />
                  </div>
                )}
              </div>
            </div>
          </nav>
        )}
      </header>

      {eventNavItems.length > 0 && (
        <nav className={styles.eventNavBar} aria-label="Etkinlik gezinme">
          <div className={`container ${styles.eventNavInner}`}>
            {eventNavItems.map((item) => (
              <Link
                key={item.href}
                className={styles.eventNavLink}
                href={item.href}
                aria-current={item.active ? 'page' : undefined}
              >
                {item.label}
              </Link>
            ))}
          </div>
        </nav>
      )}
    </>
  );
}
