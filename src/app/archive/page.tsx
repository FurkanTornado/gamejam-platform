import type { Metadata } from 'next';
import Link from 'next/link';
import { EventCard } from '@/app/components/event-card';
import { RevealOnScroll } from '@/app/components/reveal-on-scroll';
import { SiteFooter } from '@/app/components/site-footer';
import { SiteHeader } from '@/app/components/site-header';
import { listArchiveEvents, parseArchiveSearch } from '@/lib/archive/archive-service';
import styles from '@/app/archive/page.module.css';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Etkinlik arşivi · Game Jam Platform',
  description: 'Tamamlanmış game jam etkinliklerinin kalıcı arşivi.',
};

type PageProps = { searchParams: Promise<Record<string, string | string[] | undefined>> };

function pageHref(page: number, search: ReturnType<typeof parseArchiveSearch>): string {
  const query = new URLSearchParams();
  if (search.year !== null) query.set('year', String(search.year));
  if (search.query) query.set('q', search.query);
  if (page > 1) query.set('page', String(page));
  const suffix = query.toString();
  return '/archive' + (suffix ? '?' + suffix : '');
}

export default async function ArchivePage({ searchParams }: PageProps) {
  const search = parseArchiveSearch(await searchParams);
  const result = await listArchiveEvents(search);
  const yearGroups = new Map<number, typeof result.events>();
  for (const event of result.events) {
    const items = yearGroups.get(event.year) ?? [];
    items.push(event);
    yearGroups.set(event.year, items);
  }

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
              <span className={styles.totalCount}>{result.total} kayıtlı etkinlik</span>
            </div>
            <form className={styles.filters} method="get" aria-label="Arşiv süzgeçleri">
              <label>
                Etkinlik adı
                <input name="q" type="search" maxLength={120} defaultValue={search.query} placeholder="Etkinlik ara" />
              </label>
              <label>
                Yıl
                <select name="year" defaultValue={search.year === null ? '' : String(search.year)}>
                  <option value="">Tüm yıllar</option>
                  {result.years.map((year) => <option key={year} value={year}>{year}</option>)}
                </select>
              </label>
              <button className="btn btn-primary" type="submit">Ara</button>
              <Link className="btn btn-ghost" href="/archive">Temizle</Link>
            </form>
          </div>
        </section>

        <section className={`container ${styles.content}`} aria-label="Arşivlenmiş etkinlikler">
          {result.events.length > 0 ? (
            [...yearGroups.entries()].sort((a, b) => b[0] - a[0]).map(([year, items]) => {
              const gridClass = items.length === 1
                ? `${styles.grid} ${styles.gridSingle}`
                : items.length === 2 ? `${styles.grid} ${styles.gridTwo}` : styles.grid;
              return (
                <RevealOnScroll key={year} className={styles.yearGroup}>
                  <section aria-labelledby={`year-${year}`}>
                    <div className={styles.yearHead}>
                      <h2 id={`year-${year}`} className={styles.yearTitle}>{year}</h2>
                      <span className={styles.yearCount}>{items.length} etkinlik</span>
                    </div>
                    <div className={gridClass} style={{ marginTop: 20 }}>
                      {items.map((event) => <EventCard key={event.id} event={event} archived />)}
                    </div>
                  </section>
                </RevealOnScroll>
              );
            })
          ) : (
            <div className={styles.emptyState}>
              <h2 className={styles.emptyTitle}>Bu süzgeçte etkinlik bulunamadı</h2>
              <p className={styles.emptyText}>Yıl veya ad aramasını değiştirip yeniden deneyin.</p>
              <Link className="btn btn-ghost" href="/archive">Tüm arşivi göster</Link>
            </div>
          )}
          {result.pageCount > 1 && (
            <nav className={styles.pagination} aria-label="Arşiv sayfaları">
              {result.page > 1
                ? <Link className="btn btn-ghost" rel="prev" href={pageHref(result.page - 1, search)}>Önceki</Link>
                : <span />}
              <span aria-current="page">Sayfa {result.page} / {result.pageCount}</span>
              {result.page < result.pageCount
                ? <Link className="btn btn-ghost" rel="next" href={pageHref(result.page + 1, search)}>Sonraki</Link>
                : <span />}
            </nav>
          )}
        </section>
      </main>
      <SiteFooter />
    </>
  );
}
