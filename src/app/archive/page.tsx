import Link from 'next/link';
import { EventCard } from '@/app/components/event-card';
import { listArchivedEvents } from '@/lib/events/event-service';

export const dynamic = 'force-dynamic';

export default async function ArchivePage() {
  const events = await listArchivedEvents();

  return (
    <main className="site-shell archive-shell">
      <header className="site-header">
        <Link className="brand" href="/" aria-label="Game Jam Platform ana sayfa">
          <span className="brand-mark" aria-hidden="true">G</span>
          <span>gamejam<span className="brand-light">.platform</span></span>
        </Link>
        <nav aria-label="Ana gezinme">
          <Link className="nav-link" href="/">Etkinlikler</Link>
          <Link className="nav-link active" href="/archive" aria-current="page">Arşiv</Link>
        </nav>
      </header>

      <section className="archive-intro" aria-labelledby="page-title">
        <Link className="back-link" href="/">← Etkinliklere dön</Link>
        <p className="eyebrow">GEÇMİŞTEN İLHAM AL</p>
        <h1 id="page-title">Game jam arşivi</h1>
        <p>Birlikte üretilen oyunlar ve geride kalan güzel anlar.</p>
      </section>

      <section className="events-section archive-events" aria-label="Arşivlenmiş etkinlikler">
        {events.length > 0 ? (
          <div className="event-grid">
            {events.map((event) => <EventCard key={event.id} event={event} archived />)}
          </div>
        ) : (
          <div className="empty-state">
            <span className="empty-icon" aria-hidden="true">◷</span>
            <h2>Arşiv henüz boş</h2>
            <p>Tamamlanan etkinlikler burada birikecek.</p>
          </div>
        )}
      </section>

      <footer className="site-footer">
        <span>Her oyun yeni bir başlangıç.</span>
        <Link href="/">Yayındaki etkinlikler <span aria-hidden="true">↗</span></Link>
      </footer>
    </main>
  );
}
