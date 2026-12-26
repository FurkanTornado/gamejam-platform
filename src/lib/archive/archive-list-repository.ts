import { createContentRevision } from '@/lib/concurrency/content-revision';
import { getDatabasePool } from '@/lib/db/pool';
import type { EventSettings, EventStatus, EventTheme, GameJamEvent } from '@/lib/events/event';
import type { ArchiveSearch } from './archive-service';

export const ARCHIVE_PAGE_SIZE = 12;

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

function mapEvent(row: EventRow): GameJamEvent {
  return {
    ...row,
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

const SELECT_EVENT = `SELECT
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

export async function listPublicArchivedEvents(search: ArchiveSearch) {
  const pool = getDatabasePool();
  const filters: string[] = ["event.status = 'archived'", "event.settings #>> '{visibility,public}' = 'true'"];
  const values: unknown[] = [];
  if (search.year !== null) {
    values.push(search.year);
    filters.push(`event.event_year = $${values.length}`);
  }
  if (search.query) {
    values.push(search.query);
    filters.push(`strpos(lower(translate(event.name, 'Iİ', 'ıi')), $${values.length}) > 0`);
  }
  const where = filters.join(' AND ');
  const count = await pool.query<{ total: number }>(`SELECT count(*)::int AS total FROM events event WHERE ${where}`, values);
  const total = count.rows[0]?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / ARCHIVE_PAGE_SIZE));
  const page = Math.min(search.page, pageCount);
  const pageValues = [...values, ARCHIVE_PAGE_SIZE, (page - 1) * ARCHIVE_PAGE_SIZE];
  const [events, years] = await Promise.all([
    pool.query<EventRow>(
      `${SELECT_EVENT}
       WHERE ${where}
       ORDER BY event.event_date DESC, event.name ASC, event.id ASC
       LIMIT $${pageValues.length - 1} OFFSET $${pageValues.length}`,
      pageValues,
    ),
    pool.query<{ year: number }>(
      `SELECT DISTINCT event.event_year AS year FROM events event
       WHERE event.status = 'archived' AND event.settings #>> '{visibility,public}' = 'true'
       ORDER BY event.event_year DESC`,
    ),
  ]);
  return {
    events: events.rows.map(mapEvent),
    years: years.rows.map((row) => row.year),
    total,
    page,
    pageCount,
  };
}
