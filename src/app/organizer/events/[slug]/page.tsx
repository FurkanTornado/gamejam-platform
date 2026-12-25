import { notFound, redirect } from 'next/navigation';
import Link from 'next/link';
import { headers } from 'next/headers';
import { AppError } from '@/lib/errors/app-error';
import { getAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { OrganizerEventEditor } from '@/app/components/organizer-event-editor';
import { OrganizerHeader } from '@/app/components/organizer-header';
import { OrganizerSignInForm } from '@/app/components/organizer-sign-in-form';
import { formatEventStatusTr } from '@/app/components/organizer-validation';
import { getOrganizerEvent } from '@/lib/events/event-management';
import styles from '@/app/components/organizer-screens.module.css';

export const dynamic = 'force-dynamic';

type PageProps = { params: Promise<{ slug: string }> };

function statusBadgeClass(status: string): string {
  if (status === 'published') return `${styles.statusBadge} ${styles.statusPublished}`;
  if (status === 'draft') return `${styles.statusBadge} ${styles.statusDraft}`;
  if (status === 'archived') return `${styles.statusBadge} ${styles.statusArchived}`;
  return `${styles.statusBadge} ${styles.statusNeutral}`;
}

export default async function OrganizerEventPage({ params }: PageProps) {
  const { slug } = await params;
  const principal = await getAuthenticatedPrincipal(await headers());
  if (!principal) {
    return (
      <>
        <OrganizerHeader authenticated={false} />
        <main id="icerik" tabIndex={-1} className={`container ${styles.pageMain}`}>
          <div className={styles.signInWrap}>
            <section className={styles.signInPanel} aria-labelledby="sign-in-heading">
              <p className={styles.kicker}>Organizatör alanı</p>
              <h1 id="sign-in-heading" className={styles.pageTitle}>Giriş gerekli</h1>
              <p className={styles.pageLead}>
                Etkinlik ayarlarını düzenlemek için etkin hesabınla giriş yap.
              </p>
              <OrganizerSignInForm />
            </section>
          </div>
        </main>
      </>
    );
  }

  try {
    const event = await getOrganizerEvent(principal, slug);
    return (
      <>
        <OrganizerHeader authenticated event={{ slug: event.slug }} />
        <main id="icerik" tabIndex={-1} className={`container ${styles.pageMain}`}>
          <header className={styles.pageHeader}>
            <div className={styles.pageHeaderText}>
              <p className={styles.kicker}>Etkinlik ayarları</p>
              <h1 className={styles.pageTitle}>{event.name}</h1>
              <p className={styles.pageLead}>
                Temel bilgiler, başvuru tarihleri, program, kişiler, sponsorlar, görünüm ve yayın seçeneklerini düzenle.
              </p>
            </div>
            <div className={styles.headerMeta}>
              <span className={statusBadgeClass(event.status)}>
                {formatEventStatusTr(event.status)}
              </span>
            </div>
          </header>
          <nav className="editor-links" aria-label="Etkinlik çalışma alanları">
            <Link className="back-link" href={`/organizer/events/${slug}/teams`}>Takım yönetimi</Link>
            <Link className="back-link" href={`/organizer/events/${slug}/jam`}>Yarışma alanı</Link>
          </nav>
          <OrganizerEventEditor event={event} />
        </main>
      </>
    );
  } catch (error) {
    if (error instanceof AppError && error.code === 'NOT_FOUND') notFound();
    if (error instanceof AppError && error.code === 'FORBIDDEN') redirect('/organizer/events');
    throw error;
  }
}
