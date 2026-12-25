import styles from '@/app/components/event-artwork.module.css';

type EventArtworkProps = {
  slug: string;
  year: number;
  coverPath: string;
  archived?: boolean;
  priority?: boolean;
  className?: string;
};

function hashSlug(slug: string): number {
  let hash = 0;
  for (let i = 0; i < slug.length; i += 1) {
    hash = (hash * 31 + slug.charCodeAt(i)) | 0;
  }
  return Math.abs(hash);
}

/**
 * Pure local artwork driven by the event's own scoped CSS variables (--ev-*).
 * Uses real <img> when coverPath is provided; otherwise draws a calm geometric composition.
 */
export function EventArtwork({
  slug,
  year,
  coverPath,
  archived = false,
  priority = false,
  className,
}: EventArtworkProps) {
  if (coverPath) {
    return (
      <img
        src={coverPath}
        alt=""
        className={className ? `${styles.media} ${className}` : styles.media}
        loading={priority ? 'eager' : 'lazy'}
        decoding={priority ? 'sync' : 'async'}
      />
    );
  }

  const variant = hashSlug(slug) % 3;

  return (
    <div className={styles.wrap} aria-hidden="true">
      <svg
        viewBox="0 0 800 450"
        preserveAspectRatio="xMidYMid slice"
        className={className ? `${styles.media} ${className}` : styles.media}
      >
        <rect width="800" height="450" fill="var(--ev-band)" />
        <g opacity={archived ? 0.55 : 0.92}>
          {variant === 0 && (
            <>
              <path d="M0 320 L260 220 L520 300 L800 185 L800 450 L0 450 Z" fill="var(--ev-accent)" opacity="0.2" />
              <circle cx="585" cy="155" r="102" fill="var(--ev-accent)" opacity="0.22" />
              <circle cx="585" cy="155" r="64" fill="none" stroke="var(--ev-accent)" strokeWidth="2" opacity="0.55" />
              <line x1="60" y1="365" x2="740" y2="365" stroke="var(--ev-text)" strokeWidth="1" opacity="0.16" />
              <path d="M120 365 L120 290 L300 290 L300 365" fill="var(--ev-surface)" opacity="0.45" />
              <rect x="420" y="255" width="110" height="110" fill="var(--ev-accent)" opacity="0.28" transform="rotate(-10 475 310)" />
              <path d="M510 365 A120 120 0 0 1 750 365 Z" fill="var(--ev-accent)" opacity="0.34" />
            </>
          )}
          {variant === 1 && (
            <>
              <rect x="420" y="-40" width="240" height="530" fill="var(--ev-accent)" opacity="0.18" transform="rotate(14 540 225)" />
              <rect x="520" y="40" width="190" height="360" fill="none" stroke="var(--ev-accent)" strokeWidth="2" opacity="0.45" transform="rotate(-6 615 220)" />
              <circle cx="240" cy="230" r="126" fill="var(--ev-surface)" opacity="0.5" />
              <circle cx="240" cy="230" r="78" fill="var(--ev-accent)" opacity="0.24" />
              <path d="M0 370 Q280 280 560 350 T800 320 L800 450 L0 450 Z" fill="var(--ev-accent)" opacity="0.28" />
              <line x1="80" y1="120" x2="380" y2="120" stroke="var(--ev-text)" strokeWidth="1" opacity="0.16" />
              <line x1="80" y1="142" x2="290" y2="142" stroke="var(--ev-text)" strokeWidth="1" opacity="0.12" />
            </>
          )}
          {variant === 2 && (
            <>
              <polygon points="0,450 0,250 180,250 180,190 360,190 360,130 560,130 560,70 800,70 800,450" fill="var(--ev-accent)" opacity="0.15" />
              <polygon points="180,450 180,310 380,310 380,250 600,250 600,190 800,190 800,450" fill="var(--ev-accent)" opacity="0.24" />
              <circle cx="620" cy="145" r="56" fill="var(--ev-accent)" opacity="0.34" />
              <line x1="0" y1="365" x2="800" y2="365" stroke="var(--ev-text)" strokeWidth="1" opacity="0.18" />
              <rect x="92" y="132" width="128" height="128" rx="18" fill="var(--ev-surface)" opacity="0.48" transform="rotate(8 156 196)" />
              <rect x="260" y="210" width="90" height="90" rx="12" fill="none" stroke="var(--ev-accent)" strokeWidth="2" opacity="0.5" transform="rotate(-12 305 255)" />
            </>
          )}
        </g>
      </svg>
      <span className={styles.yearMark}>{year}</span>
    </div>
  );
}
