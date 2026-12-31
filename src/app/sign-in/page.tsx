import Link from 'next/link';
import { headers } from 'next/headers';
import { SiteHeader } from '@/app/components/site-header';
import { OrganizerSignInForm } from '@/app/components/organizer-sign-in-form';
import { SignOutButton } from '@/app/components/sign-out-button';
import { EventSectionNav } from '@/app/components/event-section-nav';
import { getAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { findVisibleEventBySlugForPrincipal } from '@/lib/events/event-repository';
import { APP_ROLES } from '@/lib/auth/roles';
import styles from './page.module.css';
import { TeacherDemoLink } from '@/app/components/teacher-demo-link';

export const dynamic = 'force-dynamic';

export default async function SignInPage() {
  const principal = await getAuthenticatedPrincipal(await headers()).catch(() => null);
  if (!principal) {
    return (
      <>
        <SiteHeader />
        <main id="icerik" tabIndex={-1} className="site-shell">
          <section className="management-panel sign-in-panel">
            <p className="eyebrow">Hesap</p>
            <h1>Giriş yap</h1>
            <p>Hesabına açık alanları görmek ve etkinliklerine geçmek için giriş yap.</p>
            <OrganizerSignInForm mode="general" returnTo="/sign-in" />
            <TeacherDemoLink />
          </section>
        </main>
      </>
    );
  }

  const memberships = principal.eventMemberships.filter((membership) => membership.status === 'active');
  const eventGroups = await Promise.all([...new Map(memberships.map((membership) => [membership.eventId, {
    id: membership.eventId,
    slug: membership.eventSlug,
    name: membership.eventName,
  }])).values()].map(async (event) => ({
    ...event,
    status: (await findVisibleEventBySlugForPrincipal(event.slug, principal))?.status ?? 'draft',
  })));
  const hasOrganizerAccess = principal.globalRoles.includes('system_admin') || memberships.some(
    (membership) => membership.roleCode === 'organizer',
  );

  return (
    <>
      <SiteHeader />
      <main id="icerik" tabIndex={-1} className={`site-shell ${styles.accountPage}`}>
        <header className={styles.accountHeader}>
          <div>
            <p className="eyebrow">Hesap</p>
            <h1>Merhaba, {principal.displayName || principal.name}</h1>
            <p className={styles.accountEmail}>{principal.email}</p>
          </div>
          <SignOutButton mode="organizer" />
        </header>

        {hasOrganizerAccess && (
          <section className={styles.accountCard} aria-labelledby="organizer-access-heading">
            <h2 id="organizer-access-heading">Yönetim alanları</h2>
            <ul className={styles.accountLinks}>
              <li><Link href="/organizer/events">Etkinlik yönetimi</Link></li>
              {principal.globalRoles.includes('system_admin') && (
                <li><Link href="/organizer/reports">Genel raporlar</Link></li>
              )}
            </ul>
          </section>
        )}

        {eventGroups.map((event) => {
          const roles = memberships
            .filter((membership) => membership.eventId === event.id)
            .map((membership) => APP_ROLES.find((role) => role.code === membership.roleCode)?.displayName ?? membership.roleCode);
          const isEventOrganizer = memberships.some(
            (membership) => membership.eventId === event.id && membership.roleCode === 'organizer',
          );

          return (
            <section key={event.id} className={styles.accountCard} aria-labelledby={`event-${event.id}`}>
              <p className={styles.eventRoles}>{roles.join(' · ')}</p>
              <h2 id={`event-${event.id}`}>{event.name}</h2>
              {isEventOrganizer && (
                <p className={styles.accountLinks}>
                  <Link href={`/organizer/events/${encodeURIComponent(event.slug)}`}>Etkinlik yönetimini aç</Link>
                </p>
              )}
              <EventSectionNav
                slug={event.slug}
                eventId={event.id}
                eventStatus={event.status as 'draft' | 'published' | 'archived'}
                principal={principal}
                current={null}
                variant="menu"
              />
            </section>
          );
        })}

        {!hasOrganizerAccess && eventGroups.length === 0 && (
          <section className={styles.accountCard}>
            <h2>Açık alan yok</h2>
            <p>Bu hesapta şu anda açık bir etkinlik alanı bulunmuyor.</p>
          </section>
        )}
      </main>
    </>
  );
}
