import Link from 'next/link';
import { EventCard } from '@/app/components/event-card';
import { listPublishedEvents } from '@/lib/events/event-service';

export const dynamic = 'force-dynamic';

export default async function HomePage() {
  const events = await listPublishedEvents();

  return (
    <main className="site-shell">
      <header className="site-header">
        <Link className="brand" href="/" aria-label="Game Jam Platform ana sayfa">
          <span className="brand-mark" aria-hidden="true">G</span>
          <span>gamejam<span className="brand-light">.platform</span></span>
        </Link>
        <nav aria-label="Ana gezinme">
          <Link className="nav-link active" href="/">Etkinlikler</Link>
          <Link className="nav-link" href="/archive">Arşiv</Link>
        </nav>
      </header>

      <section className="hero" aria-labelledby="page-title">
        <div className="hero-copy">
          <p className="eyebrow"><span className="eyebrow-dot" /> OYUNUNU YAP, DÜNYAYLA PAYLAŞ</p>
          <h1 id="page-title">Bir sonraki fikrin<br /><span>oyuna dönüşsün.</span></h1>
          <p className="hero-description">Bir araya gel, üret, oyna. Yaklaşan game jam etkinliklerini keşfet ve yerini ayırt.</p>
          <a className="hero-cta" href="#etkinlikler">Etkinlikleri keşfet <span aria-hidden="true">↓</span></a>
        </div>
        <div className="hero-art" aria-hidden="true">
          <div className="orbit orbit-one" />
          <div className="orbit orbit-two" />
          <div className="pixel pixel-one">✳</div>
          <div className="pixel pixel-two">✦</div>
          <div className="controller">
            <span className="controller-cross">✣</span>
            <span className="controller-button button-a" />
            <span className="controller-button button-b" />
            <span className="controller-center" />
          </div>
          <div className="spark spark-one" />
          <div className="spark spark-two" />
        </div>
      </section>

      <section className="events-section" id="etkinlikler" aria-labelledby="events-heading">
        <div className="section-heading">
          <div>
            <p className="eyebrow">TAKVİMİNE GÖZ AT</p>
            <h2 id="events-heading">Yayındaki etkinlikler</h2>
          </div>
          <span className="event-count">{events.length} etkinlik</span>
        </div>

        {events.length > 0 ? (
          <div className="event-grid">
            {events.map((event) => <EventCard key={event.id} event={event} />)}
          </div>
        ) : (
          <div className="empty-state">
            <span className="empty-icon" aria-hidden="true">✳</span>
            <h3>Şimdilik yeni bir etkinlik yok</h3>
            <p>Yeni game jam buluşmaları burada görünecek. Yakında tekrar uğra!</p>
          </div>
        )}
      </section>

      <footer className="site-footer">
        <span>Fikirler küçük başlar. Oyunlar birlikte büyür.</span>
        <Link href="/archive">Geçmiş etkinlikler <span aria-hidden="true">↗</span></Link>
      </footer>
    </main>
  );
}
