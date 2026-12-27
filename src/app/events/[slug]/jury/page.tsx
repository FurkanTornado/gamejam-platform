import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { SiteHeader } from '@/app/components/site-header';
import { EventSectionNav } from '@/app/components/event-section-nav';
import { JuryWorkspacePanel } from '@/app/components/jury-workspace-panel';
import { getAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { findVisibleEventBySlugForPrincipal } from '@/lib/events/event-repository';
import { notFound } from 'next/navigation';
import styles from '@/app/components/w05-panels.module.css';

export const dynamic = 'force-dynamic';

export default async function EventJuryPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const principal = await getAuthenticatedPrincipal(await headers()).catch(() => null);
  if (!principal) {
    redirect(`/organizer/sign-in?mode=applicant&event=${encodeURIComponent(slug)}&section=jury`);
  }
  const event = await findVisibleEventBySlugForPrincipal(slug, principal);
  if (!event) notFound();

  return (
    <>
      <SiteHeader />
      <EventSectionNav slug={event.slug} eventId={event.id} eventStatus={event.status as 'draft' | 'published' | 'archived'} principal={principal} current="jury" />
      <main id="icerik" tabIndex={-1} className={styles.page}>
        <div className={styles.header}>
          <div>
            <p className={styles.eyebrow}>{event.name}</p>
            <h1 className={styles.title}>Jüri Değerlendirme Alanı</h1>
            <p className={styles.lead}>
              Size atanan sabitlenmiş sürümleri oynayın, bağımsız puanlarınızı kaydedin ve hazır olduğunuzda onaylayın.
            </p>
          </div>
        </div>
        <JuryWorkspacePanel slug={event.slug} />
      </main>
    </>
  );
}
