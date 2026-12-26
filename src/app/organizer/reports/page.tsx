import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { getAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { getOrganizerComparison } from '@/lib/reports/reports-service';
import { AppError } from '@/lib/errors/app-error';
import { OrganizerHeader } from '@/app/components/organizer-header';
import { OrganizerSignInForm } from '@/app/components/organizer-sign-in-form';
import { OrganizerComparisonReport } from '@/app/components/organizer-comparison-report';

export const dynamic = 'force-dynamic';

type PageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export default async function Page({ searchParams }: PageProps) {
  const query = await searchParams;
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
    const report = await getOrganizerComparison(principal, query);
    return (
      <>
        <OrganizerHeader authenticated />
        <main id="icerik" tabIndex={-1} className="site-shell">
          <OrganizerComparisonReport report={report} />
        </main>
      </>
    );
  } catch (error) {
    if (error instanceof AppError && error.code === 'FORBIDDEN') redirect('/organizer/events');
    if (error instanceof AppError && error.code === 'VALIDATION_ERROR') {
      return (
        <>
          <OrganizerHeader authenticated />
          <main id="icerik" tabIndex={-1} className="site-shell">
            <section className="management-panel">
              <h1>Karşılaştırma süzgeci geçersiz</h1>
              <p role="alert">{error.message}</p>
              <a className="button button-secondary" href="/organizer/reports">Süzgeçleri temizle</a>
            </section>
          </main>
        </>
      );
    }
    throw error;
  }
}
