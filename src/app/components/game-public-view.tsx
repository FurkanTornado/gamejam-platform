import Link from "next/link";
import styles from "@/app/components/games.module.css";

function safeHttpsUrl(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:" && !parsed.username && !parsed.password ? parsed.toString() : null;
  } catch {
    return null;
  }
}

export function GamePublicView({
  game,
  preview = false,
  headingLevel = preview ? 2 : 1,
}: {
  game: Record<string, any>;
  preview?: boolean;
  headingLevel?: 1 | 2 | 3;
}) {
  const screenshotUrls = Array.isArray(game.screenshotUrls) ? (game.screenshotUrls as string[]) : null;
  const screenshotCount = screenshotUrls ? screenshotUrls.length : Number(game.screenshotCount ?? 0);
  const members = Array.isArray(game.members) ? (game.members as { name?: string; roleType?: string }[]) : [];
  const tasks = Array.isArray(game.memberTasks) ? (game.memberTasks as { name?: string; task?: string }[]) : [];
  const technologies = Array.isArray(game.technologies) ? (game.technologies as string[]).filter(Boolean) : [];
  const videoUrl = safeHttpsUrl(game.videoUrl);
  const githubUrl = safeHttpsUrl(game.githubUrl);
  const downloadUrl = safeHttpsUrl(game.downloadUrl);
  const Heading = headingLevel === 1 ? "h1" : headingLevel === 2 ? "h2" : "h3";
  const SubHeading = headingLevel === 1 ? "h2" : headingLevel === 2 ? "h3" : "h4";
  const coverSrc = game.coverUrl || (game.hasCover && game.slug && game.versionNumber ? `/api/game-content/${game.slug}.v${game.versionNumber}/public/media/cover` : null);

  return (
    <article className={styles.detail}>
      {!preview && <Link className="back-link" href="/games">← Oyunlara dön</Link>}
      <section className={styles.hero}>
        <div className={styles.heroMedia}>
          {coverSrc ? (
            <img src={coverSrc} alt={`${game.title} kapak görseli`} />
          ) : (
            <span className={styles.fallback} aria-hidden="true">GJ</span>
          )}
        </div>
        <div>
          <p className={styles.eyebrow}>
            {preview ? "ÖN İZLEME" : `${game.isDemo ? "DEMO · " : ""}${game.eventName} · ${game.eventYear}`}
          </p>
          <Heading className={styles.heroTitle}>{game.title}</Heading>
          <p className={styles.muted}>{game.shortDescription || game.description || "Takım tarafından yayımlanan oyun."}</p>
          {(game.genre || game.engine) && (
            <p className={styles.muted}>{[game.genre, game.engine].filter(Boolean).join(" · ")}</p>
          )}
          {technologies.length > 0 && (
            <div className={styles.tags} aria-label="Kullanılan teknolojiler">
              {technologies.map((tech) => (
                <span key={tech}>{tech}</span>
              ))}
            </div>
          )}
          {!preview && (
            <div className={styles.actions}>
              {game.hasHtml5 && <Link className={styles.button} href={`/games/${game.slug}/play`}>Oyna</Link>}
              {game.hasDownload && (
                <a className={styles.secondary} href={`/api/game-content/${game.slug}.v${game.versionNumber}/public/download`}>
                  İndir
                </a>
              )}
              {githubUrl && (
                <a className={styles.secondary} href={githubUrl} target="_blank" rel="noopener noreferrer">
                  GitHub deposu ↗
                </a>
              )}
              {downloadUrl && (
                <a className={styles.secondary} href={downloadUrl} target="_blank" rel="noopener noreferrer">
                  Dış indirme ↗
                </a>
              )}
            </div>
          )}
          {(githubUrl || downloadUrl) && (
            <p className={styles.muted}>
              {preview && (
                <span className={styles.actionsInline}>
                  {githubUrl && (
                    <a className={styles.secondary} href={githubUrl} target="_blank" rel="noopener noreferrer">
                      GitHub deposu ↗
                    </a>
                  )}
                  {downloadUrl && (
                    <a className={styles.secondary} href={downloadUrl} target="_blank" rel="noopener noreferrer">
                      Dış indirme ↗
                    </a>
                  )}
                </span>
              )}
              {preview ? " " : ""}Dış bağlantılar yeni sekmede açılır.
            </p>
          )}
        </div>
      </section>
      {game.description && (
        <section className={styles.section}>
          <SubHeading>Oyun hakkında</SubHeading>
          <p className={styles.muted}>{game.description}</p>
        </section>
      )}
      {game.instructions && (
        <section className={styles.section}>
          <SubHeading>Nasıl oynanır?</SubHeading>
          <p className={styles.muted}>{game.instructions}</p>
        </section>
      )}
      {screenshotCount > 0 && (
        <section className={styles.section}>
          <SubHeading>Ekran görüntüleri</SubHeading>
          <div className={styles.screens}>
            {Array.from({ length: screenshotCount }, (_, index) => {
              const src = screenshotUrls
                ? screenshotUrls[index]
                : `/api/game-content/${game.slug}.v${game.versionNumber}/public/media/screenshot/${index}`;
              return (
                <img
                  key={src}
                  src={src}
                  alt={`${game.title} ekran görüntüsü ${index + 1}`}
                  loading="lazy"
                />
              );
            })}
          </div>
        </section>
      )}
      {(members.length > 0 || tasks.length > 0) && (
        <section className={styles.section}>
          <SubHeading>Takım</SubHeading>
          {members.length > 0 && (
            <ul>
              {members.map((member, index) => (
                <li key={`${member.name}-${index}`}>
                  {member.name}
                  {member.roleType &&
                    ` · ${member.roleType === "programmer" ? "Programcı" : member.roleType === "designer" ? "Tasarımcı" : "Takım üyesi"}`}
                </li>
              ))}
            </ul>
          )}
          {tasks.length > 0 && (
            <ul>
              {tasks.map((item, index) => (
                <li key={`${item.name}-${index}`}>
                  {item.name}: {item.task}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      {videoUrl && (
        <section className={styles.section}>
          <SubHeading>Tanıtım videosu</SubHeading>
          <p className={styles.muted}>
            <a href={videoUrl} target="_blank" rel="noopener noreferrer">
              Videoyu dış bağlantıda aç ↗
            </a>{" "}
            · Dış bağlantı
          </p>
        </section>
      )}
    </article>
  );
}
