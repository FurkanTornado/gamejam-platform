import { headers } from 'next/headers';
import { getAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { OrganizerEventDashboard } from '@/app/components/organizer-event-dashboard';
import { OrganizerHeader } from '@/app/components/organizer-header';
import { OrganizerSignInForm } from '@/app/components/organizer-sign-in-form';
import { listOrganizerEvents } from '@/lib/events/event-management';
import styles from '@/app/components/organizer-screens.module.css';

export const dynamic = 'force-dynamic';

export default async function OrganizerEventsPage() {
  const principal = await getAuthenticatedPrincipal(await headers());
  if (!principal) {
    return (
      <>
        <OrganizerHeader authenticated={false} />
        <main id="icerik" tabIndex={-1} className={`container ${styles.pageMain}`}>
          <div className={styles.signInWrap}>
            <section className={styles.signInPanel} aria-labelledby="sign-in-heading">
              <p className={styles.kicker}>Organizatör alanı</p>
              <h1 id="sign-in-heading" className={styles.pageTitle}>Organizatör girişi</h1>
              <p className={styles.pageLead}>
                Etkinlik ayarlarını ve başvuruları görmek için etkin hesabınla giriş yap.
              </p>
              <OrganizerSignInForm />
            </section>
          </div>
        </main>
      </>
    );
  }

  const events = await listOrganizerEvents(principal);
  const canCreate = principal.globalRoles.includes('system_admin') || principal.eventMemberships.some(
    (membership) => membership.status === 'active' && membership.roleCode === 'organizer',
  );

  return (
    <>
      <OrganizerHeader authenticated />
      <main id="icerik" tabIndex={-1} className={`container ${styles.pageMain}`}>
        <header className={styles.pageHeader}>
          <div className={styles.pageHeaderText}>
            <p className={styles.kicker}>Etkinlik yönetimi</p>
            <h1 className={styles.pageTitle}>Organizatör alanı</h1>
            <p className={styles.pageLead}>
              Etkinlik bilgilerini, yayın durumunu, görünüm ayarlarını ve başvuruları buradan yönet.
            </p>
          </div>
        </header>
        <OrganizerEventDashboard events={events} canCreate={canCreate} />
      </main>
    </>
  );
}
