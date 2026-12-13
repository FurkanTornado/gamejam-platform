import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { Client } from 'pg';
import { config } from 'dotenv';

config({ path: '.env.local' });

const migrationsDirectory = fileURLToPath(new URL('../db/migrations/', import.meta.url));
const migrationNamePattern = /^\d{4}_[a-z0-9_]+\.sql$/;

async function main() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('DATABASE_URL is required. Set it in .env.local.');
  }

  const client = new Client({ connectionString });
  await client.connect();
  let hasLock = false;

  try {
    await client.query("SELECT pg_advisory_lock(hashtext('gamejam_platform:migrations'))");
    hasLock = true;
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version text PRIMARY KEY,
        applied_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `);

    const files = (await readdir(migrationsDirectory))
      .filter((name) => migrationNamePattern.test(name))
      .sort();
    const appliedResult = await client.query('SELECT version FROM schema_migrations');
    const applied = new Set(appliedResult.rows.map((row) => row.version));
    const available = new Set(files);
    const unknown = [...applied].filter((version) => !available.has(version));
    if (unknown.length > 0) {
      throw new Error(`Applied migration source is missing: ${unknown.join(', ')}`);
    }

    for (const file of files) {
      if (applied.has(file)) {
        console.info(`Already applied: ${file}`);
        continue;
      }

      const sql = await readFile(new URL(`../db/migrations/${file}`, import.meta.url), 'utf8');
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (version) VALUES ($1)', [file]);
        await client.query('COMMIT');
        console.info(`Applied: ${file}`);
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      }
    }
  } finally {
    if (hasLock) {
      await client.query("SELECT pg_advisory_unlock(hashtext('gamejam_platform:migrations'))");
    }
    await client.end();
  }
}

main().catch((error) => {
  console.error('Database migration failed:', error);
  process.exitCode = 1;
});
