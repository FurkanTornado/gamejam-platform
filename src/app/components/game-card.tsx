import Link from "next/link";
import styles from "./games.module.css";
import cardStyles from "./game-card.module.css";

export type PublicGame = {
  slug: string; versionNumber?: number; title: string; shortDescription?: string; genre?: string; engine?: string; eventName: string; eventYear: number;
  hasCover?: boolean; hasHtml5?: boolean; isDemo?: boolean; coverUrl?: string; preview?: boolean;
};
export function GameCard({ game, preview = false, winner = false, headingLevel = 2 }: { game: PublicGame; preview?: boolean; winner?: boolean; headingLevel?: 2 | 3 }) {
  const Heading = headingLevel === 3 ? "h3" : "h2";
  const content = <>
      <div className={styles.cover}>
        {game.coverUrl || game.hasCover ? <img src={game.coverUrl ?? `/api/game-content/${game.slug}.v${game.versionNumber}/public/media/cover`} alt={`${game.title} kapak görseli`} loading="lazy" decoding="async" /> : <span className={styles.fallback} aria-hidden="true">GJ</span>}
        {winner && <span className={cardStyles.winner}>Kazanan</span>}
        {game.isDemo && <span className={styles.demo}>Demo</span>}
      </div>
      <div className={styles.cardBody}>
        <p className={styles.eyebrow}>{game.eventName} · {game.eventYear}</p>
        <Heading className={cardStyles.title}>{game.title}</Heading>
        <p>{game.shortDescription || "Bu oyunun tanıtımı yakında eklenecek."}</p>
        <div className={styles.tags}>{game.genre && <span>{game.genre}</span>}{game.engine && <span>{game.engine}</span>}</div>
        <span className={styles.cardAction}>{game.hasHtml5 ? "Oyunu keşfet" : "Oyun sayfasını aç"} <span aria-hidden="true">↗</span></span>
      </div>
    </>;
  return <article className={styles.card} data-game-slug={game.slug} data-game-winner={winner ? "true" : "false"}>{preview ? <div className={styles.cardLink}>{content}</div> : <Link className={styles.cardLink} href={`/games/${game.slug}`} aria-label={`${game.title} oyun sayfası`}>{content}</Link>}</article>;
}
