import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { EventExperience } from '@/app/components/event-experience';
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
  return (
    <>
      <EventExperience event={event} />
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
    </>
  );
}
