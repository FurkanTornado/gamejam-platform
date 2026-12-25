import type { Metadata } from 'next';
import Link from 'next/link';
import { EventCard } from '@/app/components/event-card';
import { RevealOnScroll } from '@/app/components/reveal-on-scroll';
import { SiteFooter } from '@/app/components/site-footer';
import { SiteHeader } from '@/app/components/site-header';
import type { GameJamEvent } from '@/lib/events/event';
import { listArchivedEvents } from '@/lib/events/event-service';
import styles from '@/app/archive/page.module.css';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Etkinlik arşivi · Game Jam Platform',
  description: 'Tamamlanmış game jam etkinliklerinin kalıcı arşivi.',
};

function groupByYear(events: GameJamEvent[]): Array<[number, GameJamEvent[]]> {
  const groups = new Map<number, GameJamEvent[]>();
  for (const event of events) {
    const existing = groups.get(event.year) ?? [];
    existing.push(event);
    groups.set(event.year, existing);
  }
  return [...groups.entries()].sort((a, b) => b[0] - a[0]);
}

export default async function ArchivePage() {
  const events = await listArchivedEvents();
  const yearGroups = groupByYear(events);

  return (
    <>
      <SiteHeader />
      <main id="icerik" tabIndex={-1} className={styles.main}>
        <section className={styles.intro} aria-labelledby="archive-title">
          <div className="container">
            <Link className={styles.backLink} href="/">
              <span aria-hidden="true">←</span> Etkinliklere dön
            </Link>
            <div className={styles.introRow}>
              <div>
                <h1 id="archive-title" className={styles.title}>Etkinlik arşivi</h1>
                <p className={styles.lead}>
                  Tamamlanmış game jam etkinlikleri, yıllara göre gruplanmış biçimde ve kendi görünümleri korunarak burada saklanır.
                </p>
              </div>
              {events.length > 0 && (
                <span className={styles.totalCount}>{events.length} kayıtlı etkinlik</span>
              )}
            </div>
          </div>
        </section>

        <section className={`container ${styles.content}`} aria-label="Arşivlenmiş etkinlikler">
          {yearGroups.length > 0 ? (
            yearGroups.map(([year, items]) => {
              const gridClass =
                items.length === 1
                  ? `${styles.grid} ${styles.gridSingle}`
                  : items.length === 2
                    ? `${styles.grid} ${styles.gridTwo}`
                    : styles.grid;
              return (
                <RevealOnScroll key={year} className={styles.yearGroup}>
                  <section aria-labelledby={`year-${year}`}>
                    <div className={styles.yearHead}>
                      <h2 id={`year-${year}`} className={styles.yearTitle}>{year}</h2>
                      <span className={styles.yearCount}>{items.length} etkinlik</span>
                    </div>
                    <div className={gridClass} style={{ marginTop: 20 }}>
                      {items.map((event) => (
                        <EventCard key={event.id} event={event} archived />
                      ))}
                    </div>
                  </section>
                </RevealOnScroll>
              );
            })
          ) : (
            <div className={styles.emptyState}>
              <h2 className={styles.emptyTitle}>Arşiv henüz boş</h2>
              <p className={styles.emptyText}>
                Tamamlanan etkinlikler yayın süreci sona erdiğinde burada birikecek.
              </p>
              <Link className="btn" href="/">
                Yayındaki etkinliklere dön
              </Link>
            </div>
          )}
        </section>
      </main>
      <SiteFooter />
    </>
  );
}
