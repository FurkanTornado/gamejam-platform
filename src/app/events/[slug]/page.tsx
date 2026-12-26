import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { EventExperience } from '@/app/components/event-experience';
import { listPublicSponsorsForEventSlug } from '@/lib/budget/budget-repository';
import { getVisitorEventBySlug } from '@/lib/events/event-service';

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
  const publicSponsors = await listPublicSponsorsForEventSlug(event.slug);
  return <EventExperience event={event} publicSponsors={publicSponsors} />;
}
