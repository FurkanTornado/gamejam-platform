import Link from 'next/link';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { getAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { getMemberAnnouncements } from '@/lib/announcements/announcement-service';
import { getVisitorEventBySlug } from '@/lib/events/event-service';
import { AppError } from '@/lib/errors/app-error';
import { AnnouncementsMemberPanel } from '@/app/components/announcements-member-panel';
import { EventSectionNav } from '@/app/components/event-section-nav';
import { OrganizerSignInForm } from '@/app/components/organizer-sign-in-form';
import { SignOutButton } from '@/app/components/sign-out-button';
import { SiteHeader } from '@/app/components/site-header';

export const dynamic = 'force-dynamic';

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const [principal, publicEvent] = await Promise.all([
    getAuthenticatedPrincipal(await headers()),
    getVisitorEventBySlug(slug),
  ]);

  if (!principal) {
    return (
      <>
        <SiteHeader />
        <main id="icerik" tabIndex={-1} className="site-shell">
          <section className="management-panel sign-in-panel">
            <h1>Duyurulara giriş</h1>
            <OrganizerSignInForm mode="applicant" eventSlug={slug} section="announcements" />
          </section>
        </main>
      </>
    );
  }

  try {
    const data = await getMemberAnnouncements(principal, slug);
    const eventId = publicEvent?.id ?? '';
    return (
      <>
        <SiteHeader />
        <main id="icerik" tabIndex={-1} className="site-shell">
          <div
            style={{
              paddingTop: '20px',
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '12px',
            }}
          >
            <nav
              className="editor-links"
              style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '12px' }}
              aria-label="Sayfa bağlantıları"
            >
              {publicEvent && (
                <Link className="back-link" href={`/events/${encodeURIComponent(data.event.slug)}`}>
                  Etkinliğe dön
                </Link>
              )}
              {eventId && (
                <EventSectionNav
                  slug={data.event.slug}
                  eventId={eventId}
                  principal={principal}
                  current="announcements"
                  showApply={Boolean(publicEvent && publicEvent.status === 'published')}
                  showParticipation={Boolean(publicEvent)}
                />
              )}
            </nav>
            <SignOutButton mode="applicant" eventSlug={data.event.slug} />
          </div>
          <AnnouncementsMemberPanel
            slug={data.event.slug}
            eventName={data.event.name}
            initialItems={data.items}
            initialUnreadCount={data.unreadCount}
          />
        </main>
      </>
    );
  } catch (error) {
    if (error instanceof AppError && error.code === 'NOT_FOUND') notFound();
    throw error;
  }
}
