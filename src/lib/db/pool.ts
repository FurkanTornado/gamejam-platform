import { Pool } from 'pg';
import { AppError } from '@/lib/errors/app-error';
import { isDemoReadOnly } from '@/lib/demo/read-only.mjs';
import { READ_ONLY_ROLE_NAME, readOnlyRoleProblems } from '@/lib/db/read-only-permissions.mjs';

const globalForDatabase = globalThis as typeof globalThis & {
  gameJamDatabasePool?: Pool;
};

export function getDatabasePool(): Pool {
  if (!process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL is required. Configure the local PostgreSQL connection.');
  }

  if (!globalForDatabase.gameJamDatabasePool) {
    const pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      max: 5,
    });
    if (isDemoReadOnly()) {
      const originalConnect = pool.connect.bind(pool);
      let validation: Promise<void> | null = null;
      const validate = async (client: Parameters<Parameters<Pool['connect']>[0]>[1]) => {
        if (!client) return;
        if (!validation) {
          validation = (async () => {
            const { rows } = await client.query('SELECT current_user AS role_name');
            const roleName = String(rows[0]?.role_name ?? '');
            const problems = await readOnlyRoleProblems(client, roleName);
            if (roleName !== READ_ONLY_ROLE_NAME || problems.length > 0) {
              const detail = problems.length ? ` ${problems.join('; ')}` : '';
              throw new AppError(
                'DEMO_READ_ONLY_DATABASE',
                `Salt okunur demo veritabanı kullanıcısının izinleri uygun değil.${detail}`,
              );
            }
          })();
        }
        await validation;
      };
      const checkedConnect = ((callback?: unknown) => {
        if (typeof callback === 'function') {
          return originalConnect((error, client, release) => {
            if (error || !client) {
              (callback as (error: Error | undefined, client?: unknown, release?: unknown) => void)(error ?? undefined, client, release);
              return;
            }
            void validate(client).then(
              () => (callback as (error: Error | undefined, client?: unknown, release?: unknown) => void)(undefined, client, release),
              (validationError) => {
                release?.();
                (callback as (error: Error, client?: unknown, release?: unknown) => void)(validationError as Error);
              },
            );
          });
        }
        return originalConnect().then(async (client) => {
          try {
            await validate(client);
            return client;
          } catch (error) {
            client.release();
            throw error;
          }
        });
      }) as typeof pool.connect;
      pool.connect = checkedConnect;
    }
    globalForDatabase.gameJamDatabasePool = pool;
  }

  return globalForDatabase.gameJamDatabasePool;
}
