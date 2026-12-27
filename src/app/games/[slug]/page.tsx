import { notFound } from "next/navigation";
import { SiteFooter } from "@/app/components/site-footer";
import { SiteHeader } from "@/app/components/site-header";
import { GamePublicView } from "@/app/components/game-public-view";
import { GameWinnerShowcase } from "@/app/components/game-winner-showcase";
import { hasWinnerScrollScene } from "@/app/components/winner-scroll-scenes";
import { YankiSaatiWinnerScene } from "@/app/components/yanki-saati-winner-scene";
import { getPublishedGame } from "@/lib/games/game-service";
import { getPublishedWinnerForGameSlug } from "@/lib/jury/jury-service";

export const dynamic = "force-dynamic";

export default async function GamePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const [game, winner] = await Promise.all([
    getPublishedGame(slug),
    getPublishedWinnerForGameSlug(slug),
  ]);
  if (!game) notFound();
  const useScrollScene = hasWinnerScrollScene(slug, winner);
  return (
    <>
      <SiteHeader winnerPage={Boolean(winner)} winnerOverlay={useScrollScene} />
      <main id="icerik" tabIndex={-1}>
        {useScrollScene ? (
          <YankiSaatiWinnerScene game={game} winner={winner} />
        ) : winner ? (
          <GameWinnerShowcase game={game} winner={winner} />
        ) : (
          <GamePublicView game={game} />
        )}
      </main>
      {useScrollScene && <SiteFooter />}
    </>
  );
}
