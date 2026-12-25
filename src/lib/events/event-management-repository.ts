import { validateCategoryUpdate } from '@/lib/selection/selection-repository';
import { AppError } from '@/lib/errors/app-error';
import type { PoolClient } from 'pg';
import { getDatabasePool } from '@/lib/db/pool';
import { createContentRevision } from '@/lib/concurrency/content-revision';
import { AppError } from '@/lib/errors/app-error';
import type { EventDraftInput, EventSettings, EventStatus, EventTheme, GameJamEvent } from '@/lib/events/event';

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

async function withTransaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await getDatabasePool().connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function recordEventAudit(
  client: PoolClient,
  input: { actorUserId: string; action: string; eventId: string; slug: string },
) {
  await client.query(
    `INSERT INTO audit_logs (actor_user_id, action, resource_type, resource_id, event_id, outcome, metadata)
     VALUES ($1, $2, 'event', $3, $4, 'succeeded', $5::jsonb)`,
    [input.actorUserId, input.action, input.eventId, input.eventId, JSON.stringify({ eventSlug: input.slug })],
  );
}

async function createEventRow(
  client: PoolClient,
  input: EventDraftInput,
  actorUserId: string,
  theme: EventTheme,
  settings: EventSettings,
): Promise<string> {
  const eventResult = await client.query<{ id: string }>(
    `INSERT INTO events (
       slug, name, event_year, description, event_date, status, location,
       contact_email, rules, registration_open_date, registration_close_date, settings
     ) VALUES ($1, $2, $3, $4, $5, 'draft', $6, $7, $8, $9, $10, $11::jsonb)
     RETURNING id::text`,
    [
      input.slug,
      input.name,
      input.year,
      input.description,
      input.eventDate,
      input.location,
      input.contactEmail,
      input.rules,
      input.registrationOpenDate,
      input.registrationCloseDate,
      JSON.stringify(settings),
    ],
  );
  const eventId = eventResult.rows[0].id;

  await client.query(
    `INSERT INTO event_memberships (event_id, user_id, role_code, assigned_by)
     VALUES ($1, $2, 'organizer', $2)`,
    [eventId, actorUserId],
  );

  const initialThemeResult = await client.query<{ version: number; theme: EventTheme }>(
    `SELECT theme.version, theme.theme
     FROM events AS event
     JOIN event_theme_versions AS theme
       ON theme.id = event.current_theme_version_id AND theme.event_id = event.id
     WHERE event.id = $1
     FOR UPDATE OF event`,
    [eventId],
  );
  const initialTheme = initialThemeResult.rows[0];
  if (!themesEqual(initialTheme.theme, theme)) {
    const themeResult = await client.query<{ id: string }>(
      `INSERT INTO event_theme_versions (event_id, version, theme, created_by)
       VALUES ($1, $2, $3::jsonb, $4)
       RETURNING id::text`,
      [eventId, initialTheme.version + 1, JSON.stringify(theme), actorUserId],
    );
    await client.query(
      `UPDATE events SET current_theme_version_id = $2 WHERE id = $1`,
      [eventId, themeResult.rows[0].id],
    );
  }
  await recordEventAudit(client, { actorUserId, action: 'event:create', eventId, slug: input.slug ?? '' });
  return eventId;
}

export async function listManagedEvents(
  userId: string,
  isSystemAdmin: boolean,
): Promise<GameJamEvent[]> {
  const result = await getDatabasePool().query<EventRow>(
    `${EVENT_SELECT}
     WHERE $1::boolean OR EXISTS (
       SELECT 1 FROM event_memberships AS membership
       WHERE membership.event_id = event.id
         AND membership.user_id = $2
         AND membership.role_code = 'organizer'
         AND membership.status = 'active'
     )
     ORDER BY event.event_date DESC, event.name ASC`,
    [isSystemAdmin, userId],
  );
  return result.rows.map(mapEvent);
}

export async function findManagedEventBySlug(slug: string, client?: PoolClient): Promise<GameJamEvent | null> {
  const result = await (client ?? getDatabasePool()).query<EventRow>(
    `${EVENT_SELECT} WHERE event.slug = $1 LIMIT 1`,
    [slug],
  );
  return result.rows[0] ? mapEvent(result.rows[0]) : null;
}

export async function createManagedEvent(
  input: EventDraftInput,
  actorUserId: string,
  settings: EventSettings,
): Promise<GameJamEvent> {
  return withTransaction(async (client) => {
    const eventId = await createEventRow(client, input, actorUserId, input.theme, settings);
    const result = await client.query<EventRow>(`${EVENT_SELECT} WHERE event.id = $1`, [eventId]);
    return mapEvent(result.rows[0]);
  });
}

function themesEqual(left: EventTheme, right: EventTheme): boolean {
  return (
    left.accentColor === right.accentColor &&
    left.backgroundColor === right.backgroundColor &&
    left.surfaceColor === right.surfaceColor &&
    left.textColor === right.textColor &&
    left.fontFamily === right.fontFamily &&
    left.homeLayout === right.homeLayout &&
    left.logoPath === right.logoPath &&
    left.coverPath === right.coverPath &&
    left.backgroundPath === right.backgroundPath
  );
}

export async function updateManagedEvent(
  slug: string,
  input: EventDraftInput,
  actorUserId: string,
  status: EventStatus,
  action: string,
  expectedRevision: string,
): Promise<GameJamEvent> {
  return withTransaction(async (client) => {
    const currentResult = await client.query<EventRow>(
      `${EVENT_SELECT} WHERE event.slug = $1 FOR UPDATE OF event`,
      [slug],
    );
    const current = currentResult.rows[0];
    if (!current) {
      throw new Error('Authorized event disappeared before update.');
    }
    if (mapEvent(current).revision !== expectedRevision) {
      throw new AppError(
        'CONFLICT',
        'Etkinlik başka bir sekmede veya organizatör tarafından değiştirildi. Yazdıkların korundu; güncel kaydı yükleyip yeniden düzenleyebilirsin.',
      );
    }

    if (!(await validateCategoryUpdate(client, current.id, input.settings.categories))) {
      throw new AppError('CONFLICT', 'Başvurusu olan kategori değiştirilemez veya kontenjan kullanılan yerin altına indirilemez.');
    }

    await client.query(
      `UPDATE events SET
         name = $2,
         event_year = $3,
         description = $4,
         event_date = $5,
         status = $6,
         location = $7,
         contact_email = $8,
         rules = $9,
         registration_open_date = $10,
         registration_close_date = $11,
         settings = $12::jsonb
       WHERE id = $1`,
      [
        current.id,
        input.name,
        input.year,
        input.description,
        input.eventDate,
        status,
        input.location,
        input.contactEmail,
        input.rules,
        input.registrationOpenDate,
        input.registrationCloseDate,
        JSON.stringify(input.settings),
      ],
    );

    if (!themesEqual(current.theme, input.theme)) {
      const version = current.themeVersion + 1;
      const themeResult = await client.query<{ id: string }>(
        `INSERT INTO event_theme_versions (event_id, version, theme, created_by)
         VALUES ($1, $2, $3::jsonb, $4)
         RETURNING id::text`,
        [current.id, version, JSON.stringify(input.theme), actorUserId],
      );
      await client.query(
        `UPDATE events SET current_theme_version_id = $2 WHERE id = $1`,
        [current.id, themeResult.rows[0].id],
      );
    }

    await recordEventAudit(client, { actorUserId, action, eventId: current.id, slug });
    const result = await client.query<EventRow>(`${EVENT_SELECT} WHERE event.id = $1`, [current.id]);
    return mapEvent(result.rows[0]);
  });
}

export async function copyManagedEvent(
  sourceSlug: string,
  input: Pick<EventDraftInput, 'slug' | 'name' | 'year' | 'eventDate'>,
  actorUserId: string,
): Promise<GameJamEvent> {
  return withTransaction(async (client) => {
    const sourceResult = await client.query<EventRow>(
      `${EVENT_SELECT} WHERE event.slug = $1 FOR UPDATE OF event`,
      [sourceSlug],
    );
    const source = sourceResult.rows[0];
    if (!source) {
      throw new Error('Authorized source event disappeared before copy.');
    }

    const copied: EventDraftInput = {
      ...source,
      slug: input.slug,
      name: input.name,
      year: input.year,
      eventDate: input.eventDate,
      status: 'draft',
    } as EventDraftInput;
    const eventId = await createEventRow(client, copied, actorUserId, source.theme, source.settings);
    const result = await client.query<EventRow>(`${EVENT_SELECT} WHERE event.id = $1`, [eventId]);
    await recordEventAudit(client, {
      actorUserId,
      action: 'event:copy_settings',
      eventId,
      slug: input.slug ?? '',
    });
    return mapEvent(result.rows[0]);
  });
}
