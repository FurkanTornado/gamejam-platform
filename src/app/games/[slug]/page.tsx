import { notFound } from "next/navigation";
import { SiteHeader } from "@/app/components/site-header";
import { GamePublicView } from "@/app/components/game-public-view";
import { GameWinnerShowcase } from "@/app/components/game-winner-showcase";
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
  return (
    <>
      <SiteHeader winnerPage={Boolean(winner)} />
      <main id="icerik" tabIndex={-1}>
        {winner ? <GameWinnerShowcase game={game} winner={winner} /> : <GamePublicView game={game} />}
      </main>
    </>
  );
}
