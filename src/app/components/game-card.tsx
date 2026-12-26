import Link from "next/link";
import styles from "./games.module.css";

export type PublicGame = {
  slug: string; versionNumber?: number; title: string; shortDescription?: string; genre?: string; engine?: string; eventName: string; eventYear: number;
  hasCover?: boolean; hasHtml5?: boolean; isDemo?: boolean; coverUrl?: string; preview?: boolean;
};
export function GameCard({ game, preview = false }: { game: PublicGame; preview?: boolean }) {
  const content = <>
      <div className={styles.cover}>
        {game.coverUrl || game.hasCover ? <img src={game.coverUrl ?? `/api/game-content/${game.slug}.v${game.versionNumber}/public/media/cover`} alt={`${game.title} kapak görseli`} /> : <span className={styles.fallback} aria-hidden="true">GJ</span>}
        {game.isDemo && <span className={styles.demo}>Demo</span>}
      </div>
      <div className={styles.cardBody}>
        <p className={styles.eyebrow}>{game.eventName} · {game.eventYear}</p>
        <h2>{game.title}</h2>
        <p>{game.shortDescription || "Bu oyunun tanıtımı yakında eklenecek."}</p>
        <div className={styles.tags}>{game.genre && <span>{game.genre}</span>}{game.engine && <span>{game.engine}</span>}</div>
        <span className={styles.cardAction}>{game.hasHtml5 ? "Oyunu keşfet" : "Oyun sayfasını aç"} <span aria-hidden="true">↗</span></span>
      </div>
    </>;
  return <article className={styles.card}>{preview ? <div className={styles.cardLink}>{content}</div> : <Link className={styles.cardLink} href={`/games/${game.slug}`} aria-label={`${game.title} oyun sayfası`}>{content}</Link>}</article>;
}
