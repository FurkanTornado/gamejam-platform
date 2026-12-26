import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { getAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { getOrganizerAnnouncementsDashboard } from '@/lib/announcements/announcement-service';
import { AppError } from '@/lib/errors/app-error';
import { OrganizerAnnouncementsPanel } from '@/app/components/organizer-announcements-panel';
import { OrganizerHeader } from '@/app/components/organizer-header';
import { OrganizerSignInForm } from '@/app/components/organizer-sign-in-form';

export const dynamic = 'force-dynamic';

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const principal = await getAuthenticatedPrincipal(await headers());
  if (!principal) {
    return (
      <>
        <OrganizerHeader authenticated={false} />
        <main id="icerik" tabIndex={-1} className="site-shell">
          <section className="management-panel sign-in-panel">
            <h1>Organizatör girişi</h1>
            <OrganizerSignInForm />
          </section>
        </main>
      </>
    );
  }

  try {
    const data = await getOrganizerAnnouncementsDashboard(principal, slug);
    return (
      <>
        <OrganizerHeader authenticated event={{ slug: data.event.slug }} />
        <main id="icerik" tabIndex={-1} className="site-shell">
          <OrganizerAnnouncementsPanel slug={data.event.slug} initial={data} />
        </main>
      </>
    );
  } catch (error) {
    if (error instanceof AppError && error.code === 'NOT_FOUND') notFound();
    if (error instanceof AppError && error.code === 'FORBIDDEN') redirect('/organizer/events');
    throw error;
  }
}
