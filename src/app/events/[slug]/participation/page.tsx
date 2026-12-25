import Link from 'next/link';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { getAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { AppError } from '@/lib/errors/app-error';
import { getParticipationEvent } from '@/lib/selection/selection-service';
import { EventSectionNav } from '@/app/components/event-section-nav';
import { buildEventThemeVars, formatEventDateTr } from '@/app/components/event-theme';
import { OrganizerSignInForm } from '@/app/components/organizer-sign-in-form';
import { ParticipationPanel } from '@/app/components/participation-panel';
import { SignOutButton } from '@/app/components/sign-out-button';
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
  const canLinkEventDetail = event.status === 'published' || event.status === 'archived';

  return (
    <>
      <SiteHeader />
      <main
        id="icerik"
        tabIndex={-1}
        className={styles.scope}
        style={themeVars}
        data-event-slug={event.slug}
      >
        <div className={`container ${styles.wrap}`}>
          <div className={styles.topbar}>
            <div className={styles.topbarLinks}>
              {canLinkEventDetail && (
                <Link className={styles.backLink} href={`/events/${event.slug}`}>
                  <span aria-hidden="true">←</span> Etkinlik detayı
                </Link>
              )}
              <EventSectionNav
                slug={event.slug}
                eventId={event.id}
                principal={principal}
                current="participation"
                showApply={event.status === 'published'}
              />
            </div>
            {principal && <SignOutButton mode="applicant" eventSlug={event.slug} />}
          </div>

          {principal ? (
            <ParticipationPanel slug={event.slug} eventName={event.name} />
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
