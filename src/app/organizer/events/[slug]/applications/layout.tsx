import type { ReactNode } from 'react';
import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { getAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { AppError } from '@/lib/errors/app-error';
import { getOrganizerEvent } from '@/lib/events/event-management';

export const dynamic = 'force-dynamic';

export default async function ApplicationsLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ slug: string }>;
}) {
  const principal = await getAuthenticatedPrincipal(await headers());
  if (principal) {
    const { slug } = await params;
    try {
      await getOrganizerEvent(principal, slug);
    } catch (error) {
      if (error instanceof AppError && error.code === 'NOT_FOUND') notFound();
      if (error instanceof AppError && error.code === 'FORBIDDEN') redirect('/organizer/events');
      if (!(error instanceof AppError)) throw error;
    }
  }
  return children;
}
