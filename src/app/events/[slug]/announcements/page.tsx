import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { getAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { getMemberAnnouncements } from '@/lib/announcements/announcement-service';
import { findVisibleEventBySlugForPrincipal } from '@/lib/events/event-repository';
import { AppError } from '@/lib/errors/app-error';
import { AnnouncementsMemberPanel } from '@/app/components/announcements-member-panel';
import { EventSectionNav } from '@/app/components/event-section-nav';
import { OrganizerSignInForm } from '@/app/components/organizer-sign-in-form';
import { SiteHeader } from '@/app/components/site-header';

export const dynamic = 'force-dynamic';

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const principal = await getAuthenticatedPrincipal(await headers());
  const eventContext = await findVisibleEventBySlugForPrincipal(slug, principal);

  if (!principal) {
    return (
      <>
        <SiteHeader />
        {eventContext && <EventSectionNav slug={eventContext.slug} eventId={eventContext.id} eventStatus={eventContext.status as 'draft' | 'published' | 'archived'} principal={null} current={null} />}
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
    const eventId = eventContext?.id ?? '';
    return (
      <>
        <SiteHeader />
        <EventSectionNav slug={data.event.slug} eventId={eventId} eventStatus={eventContext?.status as 'draft' | 'published' | 'archived' ?? 'draft'} principal={principal} current="announcements" />
        <main id="icerik" tabIndex={-1} className="site-shell">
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
