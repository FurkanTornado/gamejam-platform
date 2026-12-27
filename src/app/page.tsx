import Link from 'next/link';
import { EventArtwork } from '@/app/components/event-artwork';
import { EventCard } from '@/app/components/event-card';
import { EventCountdown } from '@/app/components/event-countdown';
import { buildEventThemeVars, formatEventDateTr } from '@/app/components/event-theme';
import { GameCard, type PublicGame } from '@/app/components/game-card';
import { HomeGameShowcase } from '@/app/components/home-game-showcase';
import { RevealOnScroll } from '@/app/components/reveal-on-scroll';
import { SiteFooter } from '@/app/components/site-footer';
import { SiteHeader } from '@/app/components/site-header';
import { listPublishedEvents } from '@/lib/events/event-service';
import { listPublishedGames } from '@/lib/games/game-service';
import { getLatestPublishedWinnerDestination, getLatestPublishedWinnerGameSlugs } from '@/lib/jury/jury-service';
import styles from '@/app/page.module.css';

export const dynamic = 'force-dynamic';

function pickFeaturedIndex(events: Awaited<ReturnType<typeof listPublishedEvents>>): number {
  if (events.length <= 1) return 0;
  const now = Date.now();
  let bestUpcomingIdx = -1;
  let bestUpcomingTime = Infinity;

  for (let i = 0; i < events.length; i += 1) {
    const time = new Date(`${events[i].eventDate}T00:00:00+03:00`).getTime();
    if (Number.isFinite(time) && time >= now && time < bestUpcomingTime) {
      bestUpcomingTime = time;
      bestUpcomingIdx = i;
    }
  }

  return bestUpcomingIdx >= 0 ? bestUpcomingIdx : 0;
}

function formatMaybeDate(value: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return formatEventDateTr(value);
  }
  return value;
}

export default async function HomePage() {
  const [events, gameRows, winnerSlugs, winnerDestination] = await Promise.all([
    listPublishedEvents(),
    listPublishedGames().catch(() => []),
    getLatestPublishedWinnerGameSlugs().catch(() => []),
    getLatestPublishedWinnerDestination().catch(() => null),
  ]);
  const winners = new Set(winnerSlugs);
  const winnerOrder = new Map(winnerSlugs.map((slug, index) => [slug, index]));
  const orderedGameRows = [...gameRows].sort((left, right) => {
    const leftIndex = winnerOrder.get(String(left.slug));
    const rightIndex = winnerOrder.get(String(right.slug));
    if (leftIndex !== undefined && rightIndex !== undefined) return leftIndex - rightIndex;
    if (leftIndex !== undefined) return -1;
    if (rightIndex !== undefined) return 1;
    return 0;
  });
  const showcaseGames = orderedGameRows.slice(0, 4) as unknown as PublicGame[];
  const selectedGames = orderedGameRows.slice(0, 6);
  const featuredIndex = pickFeaturedIndex(events);
  const featured = events[featuredIndex] ?? null;
  const remaining = featured ? events.filter((_, idx) => idx !== featuredIndex) : [];
  const featuredDate = featured ? formatEventDateTr(featured.eventDate) : null;
  const featuredThemeVars = featured ? buildEventThemeVars(featured.theme) : undefined;
  const featuredStages = featured?.settings.stages ?? [];

  return (
    <>
      <SiteHeader />
      <main id="icerik" tabIndex={-1} className={styles.main}>
        <section className={styles.hero} aria-labelledby="home-title">
          <div className={`container ${styles.heroGrid}`}>
            <div>
              <h1 id="home-title" className={styles.heroTitle}>
                <span className={styles.revealLine}>Bir sonraki fikrin</span>
                <span className={`${styles.revealLine} ${styles.revealLineDelay}`}>
                  <span className={styles.heroAccent}>oyuna dönüşsün.</span>
                </span>
              </h1>
              <p className={styles.heroLead}>
                Üniversite game jam buluşmalarını takip et, takvim ve kuralları incele, açık etkinliklere başvurunu yap.
              </p>
              <div className={styles.heroActions}>
                <Link className="btn btn-primary" href="/games">
                  Oyunları keşfet
                </Link>
                <a className="btn btn-ghost" href="#etkinlikler">
                  Etkinlikleri incele
                </a>
                <Link className="btn btn-ghost" href="/archive">
                  Geçmiş etkinlikler
                </Link>
              </div>
            </div>

            <aside className={styles.statusPanel} aria-label="Güncel etkinlik durumu">
              {featured ? (
                <>
                  <div className={styles.statusHead}>
                    <p className={styles.statusTitle}>{featured.name}</p>
                    <span className={styles.statusCount}>{events.length} etkinlik yayında</span>
                  </div>
                  <p className={styles.statusMeta}>
                    <strong>{featuredDate}</strong>
                    {featured.location ? ` · ${featured.location}` : ''}
                  </p>
                  {featured.settings.visibility.showCountdown && (
                    <EventCountdown target={featured.eventDate} variant="strip" />
                  )}
                </>
              ) : (
                <>
                  <p className={styles.statusTitle}>Güncel takvim</p>
                  <p className={styles.statusMeta}>
                    Şu an yayında açık bir etkinlik bulunmuyor. Geçmiş dönemleri arşiv sayfasından inceleyebilirsin.
                  </p>
                </>
              )}
            </aside>
          </div>
        </section>

        {showcaseGames.length > 0 && (
          <HomeGameShowcase
            games={showcaseGames}
            winnerSlugs={winnerSlugs}
            winnerDestination={winnerDestination}
          />
        )}

        {featured && featuredStages.length > 0 && (
          <section
            className={`${styles.band} ${styles.bandTinted}`}
            aria-labelledby="stages-heading"
          >
            <RevealOnScroll className="container">
              <div className={styles.sectionHead}>
                <h2 id="stages-heading" className={styles.sectionTitle}>
                  {featured.name} takvimi
                </h2>
                <Link className="btn btn-ghost" href={`/events/${featured.slug}`}>
                  Tüm ayrıntılar →
                </Link>
              </div>
              <ol className={styles.timelineRail}>
                {featuredStages.map((stage, index) => (
                  <li className={styles.timelineItem} key={`${stage.name}-${index}`}>
                    <span className={styles.timelineDot} aria-hidden="true" />
                    <h3 className={styles.timelineTitle}>{stage.name}</h3>
                    <p className={styles.timelineDate}>
                      {formatMaybeDate(stage.startDate)} – {formatMaybeDate(stage.endDate)}
                    </p>
                  </li>
                ))}
              </ol>
            </RevealOnScroll>
          </section>
        )}

        {selectedGames.length > 0 && (
          <section className={`${styles.band} ${styles.gameSelection}`} aria-labelledby="home-games-heading">
            <RevealOnScroll className="container">
              <div className={styles.sectionHead}>
                <div>
                  <p className={styles.gameSelectionEyebrow}>Dönem seçkisi</p>
                  <h2 id="home-games-heading" className={styles.sectionTitle}>Katılan oyunlardan bir seçki</h2>
                </div>
                <Link className="btn btn-ghost" href="/games">Tüm oyunları gör <span aria-hidden="true">→</span></Link>
              </div>
              <div className={styles.gameSelectionGrid}>
                {selectedGames.map((game) => (
                  <GameCard
                    key={String(game.slug)}
                    game={game as never}
                    winner={winners.has(String(game.slug))}
                    headingLevel={3}
                  />
                ))}
              </div>
            </RevealOnScroll>
          </section>
        )}

        <section id="etkinlikler" className={styles.spotlightSection} aria-labelledby="events-heading">
          <div className="container">
            <h2 id="events-heading" className={styles.eventsHeading}>Yayındaki etkinlikler</h2>

            {featured ? (
              <article
                className={styles.spotlightFrame}
                style={featuredThemeVars}
                data-featured-event={featured.slug}
              >
                <div className={styles.spotlightMedia}>
                  <div className={styles.spotlightArt}>
                    <EventArtwork
                      slug={featured.slug}
                      year={featured.year}
                      coverPath={featured.theme.coverPath}
                      priority
                    />
                  </div>
                  <span className={styles.spotlightStatus}>YAYINDA</span>
                </div>

                <div className={styles.spotlightBar}>
                  <div className={styles.spotlightCopy}>
                    <p className={styles.spotlightMeta}>
                      <span className={styles.spotlightDate}>{featuredDate}</span>
                      {featured.location && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{featured.location}</span>
                        </>
                      )}
                    </p>
                    <h3 className={styles.spotlightTitle}>{featured.name}</h3>
                    <p className={styles.spotlightDesc}>{featured.description}</p>
                  </div>
                  <div className={styles.spotlightActions}>
                    <Link className={styles.spotlightCta} href={`/events/${featured.slug}`}>
                      Etkinlik sayfası <span aria-hidden="true">→</span>
                    </Link>
                  </div>
                </div>
              </article>
            ) : (
              <div className={styles.emptyState}>
                <h3 className={styles.emptyTitle}>Şimdilik yeni bir etkinlik yok</h3>
                <p className={styles.emptyText}>
                  Yeni game jam buluşmaları duyurulduğunda burada listelenecek. Dilersen tamamlanmış etkinlikleri arşivde görebilirsin.
                </p>
                <Link className="btn" href="/archive">Arşive git</Link>
              </div>
            )}
          </div>
        </section>

        {remaining.length > 0 && (
          <section className={styles.band} aria-labelledby="more-events-heading">
            <RevealOnScroll className="container">
              <div className={styles.sectionHead}>
                <h2 id="more-events-heading" className={styles.sectionTitle}>
                  Diğer yayındaki etkinlikler
                </h2>
                <span className={styles.sectionNote}>{remaining.length} etkinlik</span>
              </div>
              <div
                className={`${styles.eventsGrid}${remaining.length === 2 ? ` ${styles.eventsGridTwo}` : ''}`}
              >
                {remaining.map((event) => (
                  <EventCard key={event.id} event={event} />
                ))}
              </div>
            </RevealOnScroll>
          </section>
        )}

        <section
          className={`${styles.band} ${styles.bandTinted}`}
          aria-labelledby="archive-callout-heading"
        >
          <RevealOnScroll className={`container ${styles.archiveCallout}`}>
            <div>
              <h2 id="archive-callout-heading">Geçmiş dönemleri incele</h2>
              <p>
                Tamamlanmış etkinlikler kendi temaları ve takvim bilgileriyle kalıcı arşivde saklanır.
              </p>
            </div>
            <Link className="btn" href="/archive">
              Arşive göz at <span aria-hidden="true">↗</span>
            </Link>
          </RevealOnScroll>
        </section>
      </main>
      <SiteFooter />
    </>
  );
}
