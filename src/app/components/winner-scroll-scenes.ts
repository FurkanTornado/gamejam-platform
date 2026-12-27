import type { PublishedWinnerInfo } from '@/lib/jury/jury-service';

export const WINNER_SCROLL_SCENE_SLUGS: ReadonlySet<string> = new Set([
  'demo-yanki-saati',
]);

export function hasWinnerScrollScene(
  gameSlug: string,
  winner: PublishedWinnerInfo | null,
): winner is PublishedWinnerInfo {
  return (
    winner !== null &&
    WINNER_SCROLL_SCENE_SLUGS.has(gameSlug) &&
    winner.criterionAverages.length === 3
  );
}
