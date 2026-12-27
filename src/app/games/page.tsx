import { Suspense } from 'react';
import Link from 'next/link';
import { SiteHeader } from '@/app/components/site-header';
import { GameCard } from '@/app/components/game-card';
import { GamesLoading } from '@/app/games/games-loading';
import styles from '@/app/components/games.module.css';
import filterStyles from '@/app/games/games-filter.module.css';
import { listPublishedGames } from '@/lib/games/game-service';
import { getLatestPublishedWinnerGameSlugs } from '@/lib/jury/jury-service';

export const dynamic = 'force-dynamic';

type SearchParams = Promise<Record<string, string | string[] | undefined>>;
type GenreChoice = { key: string; label: string };

function normalizeGenre(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLocaleLowerCase('tr-TR');
}

function getGenreChoices(games: Awaited<ReturnType<typeof listPublishedGames>>): GenreChoice[] {
  const choices = new Map<string, string>();
  for (const game of games) {
    if (typeof game.genre !== 'string') continue;
    const label = game.genre.trim().replace(/\s+/g, ' ');
    const key = normalizeGenre(label);
    if (key && !choices.has(key)) choices.set(key, label);
  }
  return [...choices].map(([key, label]) => ({ key, label })).sort((a, b) => a.label.localeCompare(b.label, 'tr-TR'));
}

export default function GamesPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <>
      <SiteHeader />
      <Suspense fallback={<GamesLoading />}>
        <GamesContent searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function GamesContent({ searchParams }: { searchParams: SearchParams }) {
  const [games, winnerSlugs, query] = await Promise.all([
    listPublishedGames(),
    getLatestPublishedWinnerGameSlugs().catch(() => []),
    searchParams,
  ]);
  const genreChoices = getGenreChoices(games);
  const requestedGenre = typeof query.tur === 'string' ? normalizeGenre(query.tur) : '';
  const selectedGenre = genreChoices.find((choice) => choice.key === requestedGenre) ?? null;
  const winners = new Set(winnerSlugs);
  const orderedGames = [
    ...games.filter((game) => winners.has(String(game.slug))),
    ...games.filter((game) => !winners.has(String(game.slug))),
  ];
  const filteredGames = selectedGenre
    ? orderedGames.filter((game) => typeof game.genre === 'string' && normalizeGenre(game.genre) === selectedGenre.key)
    : orderedGames;

  return (
    <main id="icerik" tabIndex={-1} className={styles.page}>
      <header className={styles.intro}>
        <p className={styles.eyebrow}>Topluluktan</p>
        <h1>Oyunlar</h1>
        <p>Game jam takımlarının yayımladığı oyunları keşfet. Her oyun, takımın gönderdiği son onaylı sürümle burada yer alır.</p>
      </header>

      {genreChoices.length > 1 && (
        <nav className={filterStyles.filters} aria-label="Oyunları türe göre filtrele">
          <Link className={filterStyles.chip} href="/games" scroll={false} aria-current={selectedGenre ? undefined : 'true'}>Tümü</Link>
          {genreChoices.map((choice) => (
            <Link
              key={choice.key}
              className={filterStyles.chip}
              href={`/games?tur=${encodeURIComponent(choice.label)}`}
              scroll={false}
              aria-current={selectedGenre?.key === choice.key ? 'true' : undefined}
            >
              {choice.label}
            </Link>
          ))}
        </nav>
      )}

      <p className={filterStyles.count} aria-live="polite">
        {selectedGenre ? `${selectedGenre.label} türünde ` : ''}{filteredGames.length} oyun listeleniyor
      </p>

      {filteredGames.length ? (
        <div className={styles.grid}>
          {filteredGames.map((game) => (
            <GameCard key={String(game.slug)} game={game as never} winner={winners.has(String(game.slug))} />
          ))}
        </div>
      ) : games.length ? (
        <section className="management-panel">
          <h2>Bu türde yayımlanmış oyun yok</h2>
          <p>Başka bir tür seçerek yayımlanmış oyunları görebilirsin.</p>
        </section>
      ) : (
        <section className="management-panel">
          <h2>Henüz yayımlanmış oyun yok</h2>
          <p>Organizatörler oyunları yayımladığında burada görünür.</p>
        </section>
      )}
    </main>
  );
}
