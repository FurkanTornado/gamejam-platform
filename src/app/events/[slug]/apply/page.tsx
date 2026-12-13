import Link from 'next/link';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import {
  getOwnApplicationForEvent,
  getPublicEventApplicationConfig,
} from '@/lib/applications/application-service';
import { getAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { AppError } from '@/lib/errors/app-error';
import { getVisitorEventBySlug } from '@/lib/events/event-service';
import { EventApplicationPortal } from '@/app/components/event-application-portal';
import { OrganizerSignInForm } from '@/app/components/organizer-sign-in-form';
import { SignOutButton } from '@/app/components/sign-out-button';

export const dynamic = 'force-dynamic';

type PageProps = {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ verifyToken?: string }>;
};

export default async function EventApplyPage({ params, searchParams }: PageProps) {
  const { slug } = await params;
  const resolvedSearch = await searchParams;

  const event = await getVisitorEventBySlug(slug);
  if (!event || event.status !== 'published') {
    notFound();
  }

  let publicConfig;
  try {
    publicConfig = await getPublicEventApplicationConfig(slug);
  } catch (error) {
    if (error instanceof AppError && error.code === 'NOT_FOUND') {
      notFound();
    }
    throw error;
  }

  const principal = await getAuthenticatedPrincipal(await headers());

  return (
    <main className="site-shell organizer-shell">
      <header className="site-header">
        <Link className="brand" href="/">
          Game Jam Platform
        </Link>
        <nav aria-label="Etkinlik gezinme">
          <Link className="nav-link" href={`/events/${event.slug}`}>
            Etkinlik detayı
          </Link>
          <Link className="nav-link" href="/">
            Etkinlikler
          </Link>
          {principal && <SignOutButton mode="applicant" eventSlug={event.slug} />}
        </nav>
      </header>

      <section className="archive-intro editor-intro">
        <p className="eyebrow">YEREL SENTETİK BAŞVURU · {event.year}</p>
        <h1>{event.name} — Başvuru</h1>
        <p>
          E-posta sahipliği doğrulaması ve e-Devlet öğrenci belgesi manuel incelemesi ayrı
          doğrulanır; gerçek OBS/e-Devlet entegrasyonu veya canlı e-posta gönderimi yoktur.
        </p>
      </section>

      {!principal ? (
        <section className="management-panel sign-in-panel">
          <h2>Başvuru için oturum açın</h2>
          <p>
            Başvuru oluşturmak, durum takip etmek ve özel belgelerinizi güvenle yüklemek için
            etkin yerel hesabınızla giriş yapın.
          </p>
          <OrganizerSignInForm mode="applicant" eventSlug={event.slug} />
        </section>
      ) : (
        <EventApplicationPortal
          eventSlug={event.slug}
          eventName={event.name}
          categories={event.settings.categories.map((entry) => entry.name)}
          config={publicConfig.config}
          initialDetail={await getOwnApplicationForEvent(principal, slug)}
          registrationOpen={publicConfig.registrationOpen}
          initialVerifyToken={resolvedSearch.verifyToken ?? ''}
        />
      )}
    </main>
  );
}
