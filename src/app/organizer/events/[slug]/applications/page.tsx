import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import {
  getOrganizerEventApplicationConfig,
  listEventApplicationsForOrganizer,
} from '@/lib/applications/application-service';
import { getAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { AppError } from '@/lib/errors/app-error';
import { getOrganizerEvent } from '@/lib/events/event-management';
import { OrganizerApplicationsPanel } from '@/app/components/organizer-applications-panel';
import { OrganizerHeader } from '@/app/components/organizer-header';
import { OrganizerSignInForm } from '@/app/components/organizer-sign-in-form';

export const dynamic = 'force-dynamic';

type PageProps = { params: Promise<{ slug: string }> };

export default async function OrganizerEventApplicationsPage({ params }: PageProps) {
  const { slug } = await params;
  const principal = await getAuthenticatedPrincipal(await headers());

  if (!principal) {
    return (
      <>
        <OrganizerHeader authenticated={false} />
        <main id="icerik" tabIndex={-1} className="site-shell organizer-shell">
          <section className="management-panel sign-in-panel">
            <p className="eyebrow">ORGANİZATÖR ALANI</p>
            <h1>Giriş gerekli</h1>
            <OrganizerSignInForm />
          </section>
        </main>
      </>
    );
  }

  try {
    const [event, applications, config] = await Promise.all([
      getOrganizerEvent(principal, slug),
      listEventApplicationsForOrganizer(principal, slug),
      getOrganizerEventApplicationConfig(principal, slug),
    ]);

    return (
      <>
        <OrganizerHeader authenticated event={{ slug: event.slug }} />
        <main id="icerik" tabIndex={-1} className="site-shell organizer-shell">
          <section className="archive-intro editor-intro">
            <p className="eyebrow">BAŞVURU VE BELGE YÖNETİMİ</p>
            <h1>{event.name} — Başvurular</h1>
            <p>
              Yetkili organizatör inceleme alanı. Sentetik e-Devlet öğrenci belgeleri manuel
              incelenir; gerçek OBS veya canlı SMTP bağlantısı yoktur.
            </p>
          </section>

          <OrganizerApplicationsPanel
            eventSlug={event.slug}
            initialApplications={applications}
            initialConfig={config}
          />
        </main>
      </>
    );
  } catch (error) {
    if (error instanceof AppError && error.code === 'NOT_FOUND') notFound();
    if (error instanceof AppError && error.code === 'FORBIDDEN') redirect('/organizer/events');
    throw error;
  }
}
