import { Suspense } from "react";
import { SiteHeader } from "@/app/components/site-header";
import { GameCard } from "@/app/components/game-card";
import { GamesLoading } from "@/app/games/games-loading";
import styles from "@/app/components/games.module.css";
import { listPublishedGames } from "@/lib/games/game-service";
export const dynamic = "force-dynamic";
export default function GamesPage() {
  return <><SiteHeader /><Suspense fallback={<GamesLoading />}><GamesContent /></Suspense></>;
}
async function GamesContent() {
  const games = await listPublishedGames();
  return <main id="icerik" tabIndex={-1} className={styles.page}>
    <header className={styles.intro}><p className={styles.eyebrow}>TOPLULUKTAN</p><h1>Oyunlar</h1><p>Game jam takımlarının yayımladığı oyunları keşfet. Her oyun, takımın gönderdiği son onaylı sürümle burada yer alır.</p></header>
    {games.length ? <div className={styles.grid}>{games.map((game) => <GameCard key={String(game.slug)} game={game as never} />)}</div> : <section className="management-panel"><h2>Henüz yayımlanmış oyun yok</h2><p>Organizatörler oyunları yayımladığında burada görünür.</p></section>}
  </main>;
}
