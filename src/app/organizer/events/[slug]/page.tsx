import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { headers } from 'next/headers';
import { AppError } from '@/lib/errors/app-error';
import { getAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { OrganizerEventEditor } from '@/app/components/organizer-event-editor';
import { OrganizerSignInForm } from '@/app/components/organizer-sign-in-form';
import { getOrganizerEvent } from '@/lib/events/event-management';

export const dynamic = 'force-dynamic';

type PageProps = { params: Promise<{ slug: string }> };

export default async function OrganizerEventPage({ params }: PageProps) {
  const { slug } = await params;
  const principal = await getAuthenticatedPrincipal(await headers());
  if (!principal) {
    return (
      <main className="site-shell organizer-shell">
        <header className="site-header"><Link className="brand" href="/">Game Jam Platform</Link></header>
        <section className="management-panel sign-in-panel"><p className="eyebrow">ORGANİZATÖR ALANI</p><h1>Giriş gerekli</h1><OrganizerSignInForm /></section>
      </main>
    );
  }

  try {
    const event = await getOrganizerEvent(principal, slug);
    return (
      <main className="site-shell organizer-shell">
        <header className="site-header"><Link className="brand" href="/">Game Jam Platform</Link><nav aria-label="Organizatör gezinme"><Link className="nav-link" href={`/organizer/events/${event.slug}/applications`}>Başvurular ve belgeler</Link><Link className="nav-link" href="/organizer/events">Etkinlik listesi</Link></nav></header>
        <section className="archive-intro editor-intro"><p className="eyebrow">ETKİNLİK YÖNETİMİ</p><h1>Ayarları düzenle</h1><p>Değişiklikler PostgreSQL'e kaydedilir. Tema değişiklikleri yeni, bağımsız bir sürüm oluşturur.</p></section>
        <OrganizerEventEditor event={event} />
      </main>
    );
  } catch (error) {
    if (error instanceof AppError && error.code === 'NOT_FOUND') notFound();
    if (error instanceof AppError && error.code === 'FORBIDDEN') redirect('/organizer/events');
    throw error;
  }
}
