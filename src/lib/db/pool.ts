import { Pool } from 'pg';

const globalForDatabase = globalThis as typeof globalThis & {
  gameJamDatabasePool?: Pool;
};

export function getDatabasePool(): Pool {
  if (!process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL is required. Configure the local PostgreSQL connection.');
  }

  if (!globalForDatabase.gameJamDatabasePool) {
    globalForDatabase.gameJamDatabasePool = new Pool({
      connectionString: process.env.DATABASE_URL,
      max: 5,
    });
  }

  return globalForDatabase.gameJamDatabasePool;
}
