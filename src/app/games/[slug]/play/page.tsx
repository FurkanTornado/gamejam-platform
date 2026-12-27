import Link from "next/link";
import { notFound } from "next/navigation";
import { SiteHeader } from "@/app/components/site-header";
import { GamePlayer } from "@/app/components/game-player";
import styles from "@/app/components/games.module.css";
import { getPublishedGame } from "@/lib/games/game-service";

export const dynamic = "force-dynamic";

export default async function PlayGamePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const game = await getPublishedGame(slug);
  if (!game?.hasHtml5) notFound();
  return (
    <>
      <SiteHeader />
      <main id="icerik" tabIndex={-1} className={styles.player}>
        <Link className="back-link" href={`/games/${game.slug}`}>← {String(game.title)}</Link>
        <h1>{String(game.title)}</h1>
        <GamePlayer
          title={String(game.title)}
          publicReference={`${game.slug}.v${game.versionNumber}`}
          gameHref={`/games/${game.slug}`}
        />
      </main>
    </>
  );
}
