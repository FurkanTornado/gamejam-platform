import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { EventExperience } from '@/app/components/event-experience';
import { listPublicSponsorsForEventSlug } from '@/lib/budget/budget-repository';
import { getArchiveDetails } from '@/lib/archive/archive-service';
import { getVisitorEventBySlug } from '@/lib/events/event-service';
import styles from '@/app/components/w05-panels.module.css';

export const dynamic = 'force-dynamic';

type EventDetailPageProps = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: EventDetailPageProps): Promise<Metadata> {
  const { slug } = await params;
  const event = await getVisitorEventBySlug(slug);
  if (!event) {
    return { title: 'Etkinlik bulunamadı · Game Jam Platform' };
  }
  return {
    title: `${event.name} · Game Jam Platform`,
    description: event.description,
  };
}

export default async function EventDetailPage({ params }: EventDetailPageProps) {
  const { slug } = await params;
  const event = await getVisitorEventBySlug(slug);
  if (!event) notFound();
  const [publicSponsors, archiveDetails] = await Promise.all([
    listPublicSponsorsForEventSlug(event.slug),
    event.status === 'archived' ? getArchiveDetails(event.slug) : Promise.resolve(null),
  ]);
  if (event.status === 'archived' && !archiveDetails) notFound();
  return (
    <EventExperience
      event={event}
      publicSponsors={publicSponsors}
      archiveDetails={archiveDetails ?? undefined}
      footerActions={(
        <nav className={styles.inlineActionBar} aria-label="Etkinlik bağlantıları">
          <Link className={styles.btnSecondary} href={`/events/${event.slug}/vote`}>
            Halk oylaması
          </Link>
          <Link className={styles.btnSecondary} href={`/events/${event.slug}/results`}>
            Sonuçlar
          </Link>
          <Link className={styles.btnSecondary} href={`/events/${event.slug}/certificates`}>
            Belgelerim
          </Link>
        </nav>
      )}
    />
  );
}
