import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { getAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { getOwnApplicationForEvent } from '@/lib/applications/application-service';
import { AppError } from '@/lib/errors/app-error';
import { getParticipationEvent } from '@/lib/selection/selection-service';
import { EventSectionNav } from '@/app/components/event-section-nav';
import { buildEventThemeVars, formatEventDateTr } from '@/app/components/event-theme';
import { OrganizerSignInForm } from '@/app/components/organizer-sign-in-form';
import { ParticipationPanel } from '@/app/components/participation-panel';
import { SiteFooter } from '@/app/components/site-footer';
import { SiteHeader } from '@/app/components/site-header';
import styles from '@/app/components/participation.module.css';

export const dynamic = 'force-dynamic';

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const principal = await getAuthenticatedPrincipal(await headers());

  let event;
  try {
    event = await getParticipationEvent(principal, slug);
  } catch (error) {
    if (error instanceof AppError && error.code === 'NOT_FOUND') notFound();
    throw error;
  }

  const themeVars = buildEventThemeVars(event.theme);
  const isParticipant = Boolean(principal?.eventMemberships.some(
    (membership) =>
      membership.eventId === event.id &&
      membership.roleCode === 'participant' &&
      membership.status === 'active',
  ));
  const application = principal && event.status !== 'draft'
    ? await getOwnApplicationForEvent(principal, event.slug)
    : null;
  const hasApplication = Boolean(application) || event.status === 'draft';

  return (
    <>
      <SiteHeader />
      <EventSectionNav
        slug={event.slug}
        eventId={event.id}
        eventStatus={event.status}
        principal={principal}
        current="participation"
      />
      <main
        id="icerik"
        tabIndex={-1}
        className={styles.scope}
        style={themeVars}
        data-event-slug={event.slug}
      >
        <div className={`container ${styles.wrap}`}>
          {principal ? (
            <ParticipationPanel
              slug={event.slug}
              eventName={event.name}
              eventStatus={event.status}
              applicationStatus={application?.application.applicationStatus ?? null}
              hasApplication={hasApplication}
              isParticipant={isParticipant}
            />
          ) : (
            <section
              className={`${styles.panel} ${styles.signInPanel}`}
              aria-labelledby="katilim-giris-baslik"
            >
              <div>
                <p className={styles.eyebrow}>Katılım daveti · {event.year}</p>
                <h1 id="katilim-giris-baslik" className={styles.title}>
                  {event.name}
                </h1>
              </div>
              <p className={styles.eventMeta}>
                Etkinlik tarihi: {formatEventDateTr(event.eventDate)}
              </p>
              <p className={styles.lead}>
                Katılım davetinizi görüntülemek ve yanıtlamak için oturum açın.
              </p>
              <OrganizerSignInForm mode="applicant" eventSlug={event.slug} section="participation" />
            </section>
          )}
        </div>
      </main>
      <SiteFooter />
    </>
  );
}
