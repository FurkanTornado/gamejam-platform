import { getDatabasePool } from '@/lib/db/pool';
import { createContentRevision } from '@/lib/concurrency/content-revision';
import type { EventSettings, EventStatus, EventTheme, GameJamEvent } from '@/lib/events/event';

type EventRow = {
  id: string;
  slug: string;
  name: string;
  year: number;
  description: string;
  eventDate: string;
  status: EventStatus;
  location: string;
  contactEmail: string;
  rules: string;
  registrationOpenDate: string | null;
  registrationCloseDate: string | null;
  settings: EventSettings;
  theme: EventTheme;
  themeVersion: number;
};

const EVENT_SELECT = `SELECT
  event.id::text,
  event.slug,
  event.name,
  event.event_year AS year,
  event.description,
  to_char(event.event_date, 'YYYY-MM-DD') AS "eventDate",
  event.status,
  event.location,
  event.contact_email AS "contactEmail",
  event.rules,
  to_char(event.registration_open_date, 'YYYY-MM-DD') AS "registrationOpenDate",
  to_char(event.registration_close_date, 'YYYY-MM-DD') AS "registrationCloseDate",
  event.settings,
  theme.theme,
  theme.version AS "themeVersion"
FROM events AS event
JOIN event_theme_versions AS theme
  ON theme.id = event.current_theme_version_id
 AND theme.event_id = event.id`;

function mapEvent(row: EventRow): GameJamEvent {
  return {
    ...row,
    settings: row.settings,
    theme: row.theme,
    revision: createContentRevision({
      slug: row.slug,
      name: row.name,
      year: row.year,
      description: row.description,
      eventDate: row.eventDate,
      status: row.status,
      location: row.location,
      contactEmail: row.contactEmail,
      rules: row.rules,
      registrationOpenDate: row.registrationOpenDate,
      registrationCloseDate: row.registrationCloseDate,
      settings: row.settings,
      theme: row.theme,
    }),
  };
}

export async function findEventsByStatus(
  status: Extract<EventStatus, 'published' | 'archived'>,
): Promise<GameJamEvent[]> {
  const result = await getDatabasePool().query<EventRow>(
    `${EVENT_SELECT}
     WHERE event.status = $1
       AND event.settings #>> '{visibility,public}' = 'true'
     ORDER BY event.event_date DESC, event.name ASC`,
    [status],
  );

  return result.rows.map(mapEvent);
}

export async function findVisitorEventBySlug(slug: string): Promise<GameJamEvent | null> {
  const result = await getDatabasePool().query<EventRow>(
    `${EVENT_SELECT}
     WHERE event.slug = $1
       AND event.status IN ('published', 'archived')
       AND event.settings #>> '{visibility,public}' = 'true'
     LIMIT 1`,
    [slug],
  );

  return result.rows[0] ? mapEvent(result.rows[0]) : null;
}
