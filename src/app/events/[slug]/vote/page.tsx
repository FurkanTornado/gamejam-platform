import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { SiteHeader } from '@/app/components/site-header';
import { EventSectionNav } from '@/app/components/event-section-nav';
import { PublicVotingPanel } from '@/app/components/public-voting-panel';
import { getAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { findVisibleEventBySlugForPrincipal } from '@/lib/events/event-repository';
import styles from '@/app/components/w05-panels.module.css';

export const dynamic = 'force-dynamic';

export default async function EventVotePage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const principal = await getAuthenticatedPrincipal(await headers()).catch(() => null);
  const event = await findVisibleEventBySlugForPrincipal(slug, principal);
  if (!event) notFound();

  return (
    <>
      <SiteHeader />
      <EventSectionNav slug={event.slug} eventId={event.id} eventStatus={event.status as 'draft' | 'published' | 'archived'} principal={principal} current="vote" />
      <main id="icerik" tabIndex={-1} className={styles.page}>
        <div className={styles.header}>
          <div>
            <p className={styles.eyebrow}>{event.name}</p>
            <h1 className={styles.title}>Halk Oylaması</h1>
            <p className={styles.lead}>
              Favori oyununuzu seçin. Her etkinlikte kişi başına bir geçerli oy vardır ve oylama bitene kadar değiştirilebilir.
            </p>
          </div>
        </div>
        <PublicVotingPanel slug={event.slug} authenticated={Boolean(principal)} />
      </main>
    </>
  );
}
