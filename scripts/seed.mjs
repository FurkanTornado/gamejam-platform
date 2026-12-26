import { Client } from 'pg';
import { config } from 'dotenv';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

config({ path: '.env.local' });

export const syntheticEvents = [
  {
    slug: 'yerel-game-jam-yayinlandi',
    name: 'Yerel Game Jam 2026',
    year: 2026,
    description: 'Katılımcıların kısa sürede özgün oyunlar geliştirdiği sentetik bir etkinlik.',
    date: '2026-10-17',
    status: 'published',
  },
  {
    slug: 'yerel-game-jam-taslak',
    name: 'Yerel Game Jam 2027 Taslağı',
    year: 2027,
    description: 'Yalnızca düzenleme aşamasında kullanılmak üzere hazırlanmış sentetik taslak.',
    date: '2027-05-15',
    status: 'draft',
  },
  {
    slug: 'yerel-game-jam-arsiv',
    name: 'Yerel Game Jam 2025 Arşivi',
    year: 2025,
    description: 'Tamamlanmış ve ziyaretçi arşivinde gösterilen sentetik etkinlik.',
    date: '2025-06-21',
    status: 'archived',
  },
];

export async function seedSyntheticEvents(client) {
  await client.query('BEGIN');
  try {
    for (const event of syntheticEvents) {
      await client.query(
        `INSERT INTO events (slug, name, event_year, description, event_date, status)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (slug) DO UPDATE SET
           name = EXCLUDED.name,
           event_year = EXCLUDED.event_year,
           description = EXCLUDED.description,
           event_date = EXCLUDED.event_date,
           status = EXCLUDED.status`,
        [event.slug, event.name, event.year, event.description, event.date, event.status],
      );
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}

async function main() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('DATABASE_URL is required. Set it in .env.local.');
  }

  const client = new Client({ connectionString });
  await client.connect();
  try {
    await seedSyntheticEvents(client);
    console.info(`Seeded ${syntheticEvents.length} synthetic events (repeatable).`);
  } finally {
    await client.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error('Database seed failed:', error);
    process.exitCode = 1;
  });
}
