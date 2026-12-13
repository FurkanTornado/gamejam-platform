import { redirect } from 'next/navigation';
import { headers } from 'next/headers';
import { EventExperience } from '@/app/components/event-experience';
import { getAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { AppError } from '@/lib/errors/app-error';
import { getOrganizerEvent } from '@/lib/events/event-management';

export const dynamic = 'force-dynamic';

type PageProps = { params: Promise<{ slug: string }> };

export default async function OrganizerPreviewPage({ params }: PageProps) {
  const { slug } = await params;
  const principal = await getAuthenticatedPrincipal(await headers());
  if (!principal) redirect('/organizer/events');
  try {
    const event = await getOrganizerEvent(principal, slug);
    return <EventExperience event={event} preview />;
  } catch (error) {
    if (error instanceof AppError && (error.code === 'NOT_FOUND' || error.code === 'FORBIDDEN')) redirect('/organizer/events');
    throw error;
  }
}
