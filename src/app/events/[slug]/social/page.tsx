import Link from 'next/link';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { getAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { getVisitorEventBySlug } from '@/lib/events/event-service';
import { getSocialWall } from '@/lib/social/social-service';
import { AppError } from '@/lib/errors/app-error';
import { EventSectionNav } from '@/app/components/event-section-nav';
import { SignOutButton } from '@/app/components/sign-out-button';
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
  const [principal, publicEvent] = await Promise.all([
    getAuthenticatedPrincipal(await headers()),
    getVisitorEventBySlug(slug),
  ]);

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
              {principal && publicEvent && (
                <EventSectionNav
                  slug={data.event.slug}
                  eventId={publicEvent.id}
                  principal={principal}
                  current="social"
                  showApply={publicEvent.status === 'published'}
                  showParticipation
                />
              )}
            </nav>
            {principal && <SignOutButton mode="applicant" eventSlug={data.event.slug} />}
          </div>
          <SocialWallPanel slug={data.event.slug} initial={data} />
        </main>
      </>
    );
  } catch (error) {
    if (error instanceof AppError && error.code === 'NOT_FOUND') notFound();
    throw error;
  }
}
