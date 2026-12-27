import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { getAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { findVisibleEventBySlugForPrincipal } from '@/lib/events/event-repository';
import { getSocialWall } from '@/lib/social/social-service';
import { AppError } from '@/lib/errors/app-error';
import { EventSectionNav } from '@/app/components/event-section-nav';
import { SiteHeader } from '@/app/components/site-header';
import { SocialWallPanel } from '@/app/components/social-wall-panel';

export const dynamic = 'force-dynamic';

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ album?: string; dateFrom?: string; dateTo?: string; page?: string }>;
}) {
  const { slug } = await params;
  const query = await searchParams;
  const principal = await getAuthenticatedPrincipal(await headers());
  const eventContext = await findVisibleEventBySlugForPrincipal(slug, principal);

  try {
    const data = await getSocialWall(principal, slug, {
      album: query.album,
      dateFrom: query.dateFrom,
      dateTo: query.dateTo,
      page: query.page,
    });
    return (
      <>
        <SiteHeader />
        {eventContext && <EventSectionNav slug={data.event.slug} eventId={eventContext.id} eventStatus={eventContext.status as 'draft' | 'published' | 'archived'} principal={principal} current="social" />}
        <main id="icerik" tabIndex={-1} className="site-shell">
          <SocialWallPanel slug={data.event.slug} initial={data} />
        </main>
      </>
    );
  } catch (error) {
    if (error instanceof AppError && error.code === 'NOT_FOUND') notFound();
    throw error;
  }
}
