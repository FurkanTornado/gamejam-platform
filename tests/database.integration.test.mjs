import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Client, Pool } from 'pg';
import { config } from 'dotenv';
import { seedSyntheticEvents, syntheticEvents } from '../scripts/seed.mjs';

config({ path: '.env.local' });

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error('DATABASE_URL is required. Configure .env.local before integration tests.');
}

const pool = new Pool({ connectionString, max: 2 });
const eventBySlug = new Map(syntheticEvents.map((event) => [event.slug, event]));

test('synthetic seed is repeatable and database constraints reject invalid events', async (t) => {
  t.after(async () => pool.end());

  await seedSyntheticEvents(pool);
  const first = await pool.query(
    `SELECT slug, name, event_year, description, event_date::text, status
     FROM events WHERE slug = ANY($1::text[]) ORDER BY slug`,
    [[...eventBySlug.keys()]],
  );
  assert.equal(first.rowCount, 3, 'the three seed rows should exist');

  await seedSyntheticEvents(pool);
  const second = await pool.query(
    `SELECT slug, name, event_year, description, event_date::text, status
     FROM events WHERE slug = ANY($1::text[]) ORDER BY slug`,
    [[...eventBySlug.keys()]],
  );
  assert.deepEqual(second.rows, first.rows, 'a repeated seed should preserve the same rows');

  const statuses = new Set(second.rows.map((row) => row.status));
  assert.deepEqual(statuses, new Set(['draft', 'published', 'archived']));
  for (const row of second.rows) {
    assert.equal(row.name, eventBySlug.get(row.slug).name);
  }

  const client = new Client({ connectionString });
  await client.connect();
  try {
    await client.query('BEGIN');
    const fixture = {
      slug: `constraint-test-${Date.now()}`,
      name: 'Constraint test fixture',
      year: 2098,
      description: 'Temporary synthetic row used by an integration test.',
      date: '2098-04-12',
    };

    await client.query(
      `INSERT INTO events (slug, name, event_year, description, event_date, status)
       VALUES ($1, $2, $3, $4, $5, 'draft')`,
      [fixture.slug, fixture.name, fixture.year, fixture.description, fixture.date],
    );

    await client.query('SAVEPOINT invalid_status');
    await assert.rejects(
      client.query(
        `INSERT INTO events (slug, name, event_year, description, event_date, status)
         VALUES ($1, $2, $3, $4, $5, 'private')`,
        [`${fixture.slug}-status`, `${fixture.name} status`, fixture.year, fixture.description, fixture.date],
      ),
      (error) => error.code === '23514',
    );
    await client.query('ROLLBACK TO SAVEPOINT invalid_status');

    await client.query('SAVEPOINT mismatched_year');
    await assert.rejects(
      client.query(
        `INSERT INTO events (slug, name, event_year, description, event_date, status)
         VALUES ($1, $2, $3, $4, $5, 'draft')`,
        [`${fixture.slug}-year`, `${fixture.name} year`, fixture.year, fixture.description, '2097-04-12'],
      ),
      (error) => error.code === '23514',
    );
    await client.query('ROLLBACK TO SAVEPOINT mismatched_year');

    await client.query('SAVEPOINT duplicate_name_year');
    await assert.rejects(
      client.query(
        `INSERT INTO events (slug, name, event_year, description, event_date, status)
         VALUES ($1, $2, $3, $4, $5, 'draft')`,
        [`${fixture.slug}-duplicate`, fixture.name, fixture.year, fixture.description, fixture.date],
      ),
      (error) => error.code === '23505',
    );
    await client.query('ROLLBACK TO SAVEPOINT duplicate_name_year');
    await client.query('ROLLBACK');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    await client.end();
  }
});
