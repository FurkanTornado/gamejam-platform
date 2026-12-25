import Link from 'next/link';
import type { GameJamEvent } from '@/lib/events/event';
import { EventArtwork } from '@/app/components/event-artwork';
import { buildEventThemeVars, formatEventDateTr } from '@/app/components/event-theme';
import { LiveCard } from '@/app/components/live-card';
import styles from '@/app/components/event-card.module.css';

type EventCardProps = {
  event: GameJamEvent;
  archived?: boolean;
};

export function EventCard({ event, archived = false }: EventCardProps) {
  const dateLabel = formatEventDateTr(event.eventDate);
  const themeVars = buildEventThemeVars(event.theme);

  return (
    <Link
      className={styles.link}
      href={`/events/${event.slug}`}
      aria-label={`${event.name} etkinlik detayını görüntüle`}
    >
      <LiveCard className={styles.liveWrap}>
        <article
          data-event-card={event.slug}
          style={themeVars}
          className={styles.card}
        >
          <div className={styles.media}>
            <div className={styles.artInner}>
              <EventArtwork
                slug={event.slug}
                year={event.year}
                coverPath={event.theme.coverPath}
                archived={archived}
              />
            </div>
            <span className={styles.status}>{archived ? 'ARŞİV' : 'YAYINDA'}</span>
          </div>

          <div className={styles.body}>
            <p className={styles.meta}>
              <span className={styles.metaAccent}>{dateLabel}</span>
              {event.location && (
                <>
                  <span className={styles.sep} aria-hidden="true">·</span>
                  <span>{event.location}</span>
                </>
              )}
            </p>
            <h3 className={styles.title}>{event.name}</h3>
            <p className={styles.description}>{event.description}</p>
            <div className={styles.footer}>
              <span>{archived ? 'Arşiv detayı' : 'Etkinlik sayfası'}</span>
              <span className={styles.arrow} aria-hidden="true">↗</span>
            </div>
          </div>
        </article>
      </LiveCard>
    </Link>
  );
}
