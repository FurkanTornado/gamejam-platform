import { notFound } from 'next/navigation';
import { EventExperience } from '@/app/components/event-experience';
import { getVisitorEventBySlug } from '@/lib/events/event-service';

export const dynamic = 'force-dynamic';

type EventDetailPageProps = { params: Promise<{ slug: string }> };

export default async function EventDetailPage({ params }: EventDetailPageProps) {
  const { slug } = await params;
  const event = await getVisitorEventBySlug(slug);
  if (!event) notFound();
  return <EventExperience event={event} />;
}
