import Link from 'next/link';
import type { AuthenticatedPrincipal, EventRoleCode } from '@/lib/auth/roles';
import styles from '@/app/components/event-section-nav.module.css';

export type EventSectionKey =
  | 'apply'
  | 'participation'
  | 'training'
  | 'payouts'
  | 'team'
  | 'support'
  | 'announcements'
  | 'social'
  | 'jury'
  | 'vote'
  | 'results'
  | 'certificates';

type EventSectionNavProps = {
  slug: string;
  eventId: string;
  principal: AuthenticatedPrincipal | null;
  current: EventSectionKey;
  showApply?: boolean;
  showParticipation?: boolean;
};

type SectionLink = {
  key: EventSectionKey;
  href: string;
  label: string;
};

const TRAINING_LINK_ROLES: ReadonlySet<EventRoleCode> = new Set([
  'participant',
  'instructor',
  'assistant',
]);

const PAYOUT_LINK_ROLES: ReadonlySet<EventRoleCode> = new Set([
  'instructor',
  'assistant',
]);
const TEAM_LINK_ROLES: ReadonlySet<EventRoleCode> = new Set(['participant']);
const SUPPORT_LINK_ROLES: ReadonlySet<EventRoleCode> = new Set(['instructor', 'assistant']);

export function EventSectionNav({
  slug,
  eventId,
  principal,
  current,
  showApply = true,
  showParticipation = true,
}: EventSectionNavProps) {
  if (!principal) return null;

  const activeRoles = new Set<EventRoleCode>();
  for (const membership of principal.eventMemberships) {
    if (membership.eventId === eventId && membership.status === 'active') {
      activeRoles.add(membership.roleCode);
    }
  }

  const canSeeTraining = [...activeRoles].some((role) => TRAINING_LINK_ROLES.has(role));
  const canSeePayouts = [...activeRoles].some((role) => PAYOUT_LINK_ROLES.has(role));
  const canSeeTeam = [...activeRoles].some((role) => TEAM_LINK_ROLES.has(role));
  const canSeeSupport = [...activeRoles].some((role) => SUPPORT_LINK_ROLES.has(role));
  const canSeeJury = activeRoles.has('jury');
  const baseHref = `/events/${encodeURIComponent(slug)}`;

  const items: SectionLink[] = [];
  if (showApply) {
    items.push({ key: 'apply', href: `${baseHref}/apply`, label: 'Başvuru' });
  }
  if (showParticipation) {
    items.push({ key: 'participation', href: `${baseHref}/participation`, label: 'Katılım' });
  }
  if (canSeeTraining) {
    items.push({ key: 'training', href: `${baseHref}/training`, label: 'Eğitimler' });
  }
  if (canSeePayouts) {
    items.push({ key: 'payouts', href: `${baseHref}/payouts`, label: 'Kişisel hakediş' });
  }
  if (canSeeTeam) {
    items.push({ key: 'team', href: `${baseHref}/team`, label: 'Takımım' });
  }
  if (canSeeSupport) {
    items.push({ key: 'support', href: `${baseHref}/support`, label: 'Destek' });
  }
  if (activeRoles.size > 0) {
    items.push({ key: 'announcements', href: `${baseHref}/announcements`, label: 'Duyurular' });
    items.push({ key: 'social', href: `${baseHref}/social`, label: 'Sosyal alan' });
  }
  if (canSeeJury) {
    items.push({ key: 'jury', href: `${baseHref}/jury`, label: 'Jüri' });
  }
  items.push({ key: 'vote', href: `${baseHref}/vote`, label: 'Oylama' });
  items.push({ key: 'results', href: `${baseHref}/results`, label: 'Sonuçlar' });
  items.push({ key: 'certificates', href: `${baseHref}/certificates`, label: 'Belgelerim' });

  if (items.length <= 1) return null;

  return (
    <nav className={styles.nav} aria-label="Etkinlik bölümleri">
      {items.map((item) => (
        <Link
          key={item.key}
          className={styles.link}
          href={item.href}
          aria-current={item.key === current ? 'page' : undefined}
        >
          {item.label}
        </Link>
      ))}
    </nav>
  );
}
