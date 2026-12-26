import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { getAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { getEventReport } from '@/lib/reports/reports-service';
import { AppError } from '@/lib/errors/app-error';
import { OrganizerHeader } from '@/app/components/organizer-header';
import { OrganizerSignInForm } from '@/app/components/organizer-sign-in-form';
import { OrganizerEventReports } from '@/app/components/organizer-event-reports';

export const dynamic = 'force-dynamic';

type PageProps = {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export default async function Page({ params, searchParams }: PageProps) {
  const [{ slug }, query] = await Promise.all([params, searchParams]);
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
    const report = await getEventReport(principal, slug, query);
    return (
      <>
        <OrganizerHeader authenticated event={{ slug: report.event.slug }} />
        <main id="icerik" tabIndex={-1} className="site-shell">
          <OrganizerEventReports report={report} />
        </main>
      </>
    );
  } catch (error) {
    if (error instanceof AppError && error.code === 'NOT_FOUND') notFound();
    if (error instanceof AppError && error.code === 'FORBIDDEN') redirect('/organizer/events');
    if (error instanceof AppError && error.code === 'VALIDATION_ERROR') {
      return (
        <>
          <OrganizerHeader authenticated event={{ slug }} />
          <main id="icerik" tabIndex={-1} className="site-shell">
            <section className="management-panel">
              <h1>Rapor süzgeci geçersiz</h1>
              <p role="alert">{error.message}</p>
              <a className="button button-secondary" href={'/organizer/events/' + encodeURIComponent(slug) + '/reports'}>Süzgeçleri temizle</a>
            </section>
          </main>
        </>
      );
    }
    throw error;
  }
}
