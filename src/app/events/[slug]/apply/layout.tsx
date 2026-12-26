import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { getVisitorEventBySlug } from '@/lib/events/event-service';

export const dynamic = 'force-dynamic';

export default async function ApplicationLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  if (!await getVisitorEventBySlug(slug)) notFound();
  return children;
}
