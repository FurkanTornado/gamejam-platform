'use client';

import Link from 'next/link';
import { useEffect, useRef } from 'react';
import type { AuthenticatedPrincipal, EventRoleCode } from '@/lib/auth/roles';
import {
  getEventSectionNavigation,
  type EventSectionKey,
  type EventSectionStatus,
} from '@/lib/events/event-section-links';
import { SignOutButton } from '@/app/components/sign-out-button';
import styles from '@/app/components/event-section-nav.module.css';

export type { EventSectionKey } from '@/lib/events/event-section-links';

type EventSectionNavProps = {
  slug: string;
  eventId: string;
  eventStatus: EventSectionStatus;
  principal: AuthenticatedPrincipal | null;
  current: EventSectionKey | null;
  variant?: 'bar' | 'menu';
};

export function EventSectionNav({
  slug,
  eventId,
  eventStatus,
  principal,
  current,
  variant = 'bar',
}: EventSectionNavProps) {
  const activeLinkRef = useRef<HTMLAnchorElement | null>(null);
  const activeRoles: EventRoleCode[] = principal
    ? principal.eventMemberships
        .filter((membership) => membership.eventId === eventId && membership.status === 'active')
        .map((membership) => membership.roleCode)
    : [];
  const { links: items, activeKey } = getEventSectionNavigation({
    slug,
    status: eventStatus,
    roles: activeRoles,
    authenticated: Boolean(principal),
    current,
  });
  const backHref = eventStatus === 'draft'
    ? (activeRoles.includes('organizer') ? `/organizer/events/${encodeURIComponent(slug)}` : null)
    : `/events/${encodeURIComponent(slug)}`;

  useEffect(() => {
    activeLinkRef.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [current, eventStatus, slug]);

  const menu = items.length > 0 ? (
    <nav className={variant === 'bar' ? styles.nav : `${styles.nav} ${styles.inlineNav}`} aria-label="Etkinlik bölümleri">
      {items.map((item) => (
        <Link
          key={item.key}
          ref={item.key === activeKey ? activeLinkRef : undefined}
          className={styles.link}
          href={item.href}
          aria-current={item.key === activeKey ? 'page' : undefined}
        >
          {item.label}
        </Link>
      ))}
    </nav>
  ) : null;

  if (variant === 'menu') return menu;

  if (!backHref && !principal && !menu) return null;

  return (
    <div className={styles.bar}>
      {backHref ? (
        <Link className={styles.backLink} href={backHref}>
          <span aria-hidden="true">←</span>{' '}
          {eventStatus === 'draft' ? 'Etkinlik yönetimi' : 'Etkinlik detayı'}
        </Link>
      ) : <span />}
      {menu}
      {principal && (
        <div className={styles.signOut}>
          <SignOutButton mode="applicant" eventSlug={slug} />
        </div>
      )}
    </div>
  );
}
