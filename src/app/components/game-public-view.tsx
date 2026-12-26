import Link from "next/link";
import styles from "@/app/components/games.module.css";

export function GamePublicView({ game, preview = false }: { game: Record<string, any>; preview?: boolean }) {
  const screenshotCount = Number(game.screenshotCount ?? 0);
  const members = Array.isArray(game.members) ? game.members as { name?: string; roleType?: string }[] : [];
  const tasks = Array.isArray(game.memberTasks) ? game.memberTasks as { name?: string; task?: string }[] : [];
  return <article className={styles.detail}>
    {!preview && <Link className="back-link" href="/games">← Oyunlara dön</Link>}
    <section className={styles.hero}>
      <div className={styles.heroMedia}>{game.coverUrl || game.hasCover ? <img src={game.coverUrl ?? `/api/game-content/${game.slug}.v${game.versionNumber}/public/media/cover`} alt={`${game.title} kapak görseli`} /> : null}</div>
      <div><p className={styles.eyebrow}>{preview ? "TASLAK ÖN İZLEMESİ" : `${game.isDemo ? "DEMO · " : ""}${game.eventName} · ${game.eventYear}`}</p><h1>{game.title}</h1><p className={styles.muted}>{game.shortDescription || game.description || "Takım tarafından yayımlanan oyun."}</p><p className={styles.muted}>{[game.genre, game.engine].filter(Boolean).join(" · ")}</p>
        {!preview && <div className={styles.actions}>{game.hasHtml5 && <Link className={styles.button} href={`/games/${game.slug}/play`}>Oyna</Link>}{game.hasDownload && <a className={styles.secondary} href={`/api/game-content/${game.slug}.v${game.versionNumber}/public/download`}>İndir</a>}{game.githubUrl && <a className={styles.secondary} href={String(game.githubUrl)} target="_blank" rel="noopener noreferrer">GitHub deposu ↗</a>}{game.downloadUrl && <a className={styles.secondary} href={String(game.downloadUrl)} target="_blank" rel="noopener noreferrer">Dış indirme ↗</a>}</div>}
        {!preview && (game.githubUrl || game.downloadUrl) && <p className={styles.muted}>Dış bağlantılar yeni sekmede açılır.</p>}
      </div>
    </section>
    {game.description && <section className={styles.section}><h2>Oyun hakkında</h2><p className={styles.muted}>{game.description}</p></section>}
    {game.instructions && <section className={styles.section}><h2>Nasıl oynanır?</h2><p className={styles.muted}>{game.instructions}</p></section>}
    {screenshotCount > 0 && <section className={styles.section}><h2>Ekran görüntüleri</h2><div className={styles.screens}>{Array.from({ length: screenshotCount }, (_, index) => <img key={index} src={game.screenshotUrls?.[index] ?? `/api/game-content/${game.slug}.v${game.versionNumber}/public/media/screenshot/${index}`} alt={`${game.title} ekran görüntüsü`} loading="lazy" />)}</div></section>}
    {(members.length > 0 || tasks.length > 0) && <section className={styles.section}><h2>Takım</h2>{members.length > 0 && <ul>{members.map((member, index) => <li key={`${member.name}-${index}`}>{member.name}{member.roleType && ` · ${member.roleType === "programmer" ? "Programcı" : member.roleType === "designer" ? "Tasarımcı" : "Takım üyesi"}`}</li>)}</ul>}{tasks.length > 0 && <ul>{tasks.map((item, index) => <li key={`${item.name}-${index}`}>{item.name}: {item.task}</li>)}</ul>}</section>}
    {game.videoUrl && <section className={styles.section}><h2>Tanıtım videosu</h2><p className={styles.muted}><a href={String(game.videoUrl)} target="_blank" rel="noopener noreferrer">Videoyu dış bağlantıda aç ↗</a> · Dış bağlantı</p></section>}
  </article>;
}
