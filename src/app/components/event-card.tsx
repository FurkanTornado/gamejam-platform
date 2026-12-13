import Link from 'next/link';
import type { CSSProperties } from 'react';
import type { GameJamEvent } from '@/lib/events/event';

type EventCardProps = {
  event: GameJamEvent;
  archived?: boolean;
};

export function EventCard({ event, archived = false }: EventCardProps) {
  const date = new Intl.DateTimeFormat('tr-TR', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${event.eventDate}T00:00:00Z`));
  const themeStyle = {
    '--event-accent': event.theme.accentColor,
    '--event-background': event.theme.backgroundColor,
    '--event-surface': event.theme.surfaceColor,
    '--event-text': event.theme.textColor,
  } as CSSProperties;
  const coverStyle = event.theme.coverPath
    ? { backgroundImage: `linear-gradient(145deg, ${event.theme.accentColor}55, ${event.theme.backgroundColor}66), url("${event.theme.coverPath}")` }
    : undefined;

  return (
    <Link
      className="event-card-link"
      href={`/events/${event.slug}`}
      aria-label={`${event.name} etkinlik detayını görüntüle`}
    >
      <article className={`event-card themed-event-card${archived ? ' archived-card' : ''}`} style={themeStyle}>
        <div className="card-art" aria-hidden="true" style={coverStyle}>
          <span className="card-art-label">{event.year}</span>
          <span className="card-shape shape-one" />
          <span className="card-shape shape-two" />
          <span className="card-shape shape-three" />
          <span className="card-art-symbol">{archived ? '◷' : '✳'}</span>
          <span className="status-pill">{archived ? 'ARŞİV' : 'YAYINDA'}</span>
        </div>
        <div className="card-content">
          <p className="card-date"><span aria-hidden="true">▦</span> {date}</p>
          <h3>{event.name}</h3>
          <p className="card-description">{event.description}</p>
          <div className="card-footer">
            <span>GAME JAM · {event.year}</span>
            <span className="card-arrow" aria-hidden="true">↗</span>
          </div>
        </div>
      </article>
    </Link>
  );
}
