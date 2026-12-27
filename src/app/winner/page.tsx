import { notFound, redirect } from 'next/navigation';
import { getLatestPublishedWinnerDestination } from '@/lib/jury/jury-service';

export const dynamic = 'force-dynamic';

export default async function WinnerPage() {
  const destination = await getLatestPublishedWinnerDestination().catch(() => null);
  if (!destination) notFound();
  redirect(destination);
}
