import { Client } from 'pg';
import { config } from 'dotenv';
import { LARGE_OBJECT_CREATORS, READ_ONLY_ROLE_NAME, readOnlyRoleProblems } from '../src/lib/db/read-only-permissions.mjs';

config({ path: '.env.local', override: false, quiet: true });

const isCheck = process.argv.includes('--check');
const unknownArgs = process.argv.slice(2).filter((arg) => arg !== '--check');
if (unknownArgs.length > 0 || process.argv.filter((arg) => arg === '--check').length > 1) {
  console.error('Kullanım: node scripts/setup-readonly-role.mjs [--check]');
  process.exit(2);
}

const connectionString = isCheck ? process.env.DATABASE_URL : process.env.DATABASE_URL_OWNER;
if (!connectionString) {
  console.error(isCheck
    ? 'Kontrol için DATABASE_URL (gamejam_readonly kullanıcısı) gereklidir.'
    : 'Kurulum için DATABASE_URL_OWNER (veritabanı sahibi) gereklidir.');
  process.exit(2);
}

function quoteIdentifier(value) {
  return `"${value.replaceAll('"', '""')}"`;
}

function quoteLiteral(value) {
  return `'${value.replaceAll("'", "''")}'`;
}

async function check(client, roleName, requireCurrentUser) {
  const problems = await readOnlyRoleProblems(client, roleName);
  if (requireCurrentUser && roleName !== READ_ONLY_ROLE_NAME) {
    problems.unshift(`connected user is ${roleName}; connect as ${READ_ONLY_ROLE_NAME}`);
  }
  return problems;
}

const client = new Client({ connectionString });
try {
  await client.connect();
  if (isCheck) {
    const { rows } = await client.query('SELECT current_user AS role_name');
    const problems = await check(client, String(rows[0]?.role_name ?? ''), true);
    if (problems.length > 0) {
      for (const problem of problems) console.error(problem);
      process.exitCode = 1;
    } else {
      console.log(`${READ_ONLY_ROLE_NAME}: izinler uygun.`);
    }
  } else {
    const password = process.env.READONLY_DATABASE_PASSWORD;
    if (!password || password.length < 24) {
      throw new Error('READONLY_DATABASE_PASSWORD en az 24 karakter olmalıdır.');
    }

    await client.query('BEGIN');
    const ownerResult = await client.query(
      `SELECT current_user AS role_name,
              pg_get_userbyid(datdba) = current_user AS is_database_owner
       FROM pg_database WHERE datname = current_database()`,
    );
    const ownerName = String(ownerResult.rows[0]?.role_name ?? '');
    if (!ownerResult.rows[0]?.is_database_owner) {
      throw new Error('Bu komut veritabanı sahibi kullanıcısıyla çalıştırılmalıdır.');
    }

    const existsResult = await client.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [READ_ONLY_ROLE_NAME]);
    if (existsResult.rowCount) {
      await client.query(
        `ALTER ROLE ${quoteIdentifier(READ_ONLY_ROLE_NAME)}
         WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS
         PASSWORD ${quoteLiteral(password)}`,
      );
    } else {
      await client.query(
        `CREATE ROLE ${quoteIdentifier(READ_ONLY_ROLE_NAME)}
         WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS
         PASSWORD ${quoteLiteral(password)}`,
      );
    }

    // Built-in functions grant EXECUTE to PUBLIC by default. Remove that route
    // to large-object creation for this database, then preserve the owner's access.
    for (const signature of LARGE_OBJECT_CREATORS) {
      await client.query(`REVOKE EXECUTE ON FUNCTION ${signature} FROM PUBLIC`);
      await client.query(`GRANT EXECUTE ON FUNCTION ${signature} TO ${quoteIdentifier(ownerName)}`);
    }

    const memberships = await client.query(
      `SELECT parent.rolname FROM pg_auth_members m
       JOIN pg_roles parent ON parent.oid = m.roleid
       JOIN pg_roles member ON member.oid = m.member
       WHERE member.rolname = $1`,
      [READ_ONLY_ROLE_NAME],
    );
    for (const membership of memberships.rows) {
      await client.query(`REVOKE ${quoteIdentifier(membership.rolname)} FROM ${quoteIdentifier(READ_ONLY_ROLE_NAME)}`);
    }

    const { rows: databaseRows } = await client.query('SELECT current_database() AS database_name');
    const databaseName = String(databaseRows[0].database_name);
    await client.query(`REVOKE CREATE, TEMPORARY ON DATABASE ${quoteIdentifier(databaseName)} FROM ${quoteIdentifier(READ_ONLY_ROLE_NAME)}`);
    await client.query(`REVOKE TEMPORARY ON DATABASE ${quoteIdentifier(databaseName)} FROM PUBLIC`);
    await client.query(`REVOKE CREATE ON SCHEMA public FROM ${quoteIdentifier(READ_ONLY_ROLE_NAME)}`);
    await client.query(`REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA public FROM ${quoteIdentifier(READ_ONLY_ROLE_NAME)}`);
    await client.query(`REVOKE ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public FROM ${quoteIdentifier(READ_ONLY_ROLE_NAME)}`);
    await client.query(`GRANT SELECT ON ALL TABLES IN SCHEMA public TO ${quoteIdentifier(READ_ONLY_ROLE_NAME)}`);
    await client.query(
      `GRANT INSERT, UPDATE, DELETE ON TABLE public."session", public."rateLimit", public.public_action_rate_limits
       TO ${quoteIdentifier(READ_ONLY_ROLE_NAME)}`,
    );
    await client.query(`GRANT INSERT ON TABLE public.audit_logs TO ${quoteIdentifier(READ_ONLY_ROLE_NAME)}`);
    await client.query(`GRANT USAGE ON SEQUENCE public.audit_logs_id_seq TO ${quoteIdentifier(READ_ONLY_ROLE_NAME)}`);
    await client.query(
      `ALTER DEFAULT PRIVILEGES FOR ROLE ${quoteIdentifier(ownerName)} IN SCHEMA public
       REVOKE ALL PRIVILEGES ON TABLES FROM ${quoteIdentifier(READ_ONLY_ROLE_NAME)}`,
    );
    await client.query(
      `ALTER DEFAULT PRIVILEGES FOR ROLE ${quoteIdentifier(ownerName)} IN SCHEMA public
       REVOKE ALL PRIVILEGES ON SEQUENCES FROM ${quoteIdentifier(READ_ONLY_ROLE_NAME)}`,
    );
    await client.query(
      `ALTER DEFAULT PRIVILEGES FOR ROLE ${quoteIdentifier(ownerName)} IN SCHEMA public
       GRANT SELECT ON TABLES TO ${quoteIdentifier(READ_ONLY_ROLE_NAME)}`,
    );

    const problems = await check(client, READ_ONLY_ROLE_NAME, false);
    if (problems.length > 0) {
      for (const problem of problems) console.error(problem);
      throw new Error('İzin denetimi başarısız oldu; değişiklikler geri alındı.');
    }
    await client.query('COMMIT');
    console.log(`${READ_ONLY_ROLE_NAME}: salt okunur izinler ayarlandı.`);
  }
} catch (error) {
  if (!isCheck) await client.query('ROLLBACK').catch(() => undefined);
  console.error(error instanceof Error ? error.message : 'İşlem tamamlanamadı.');
  process.exitCode = 1;
} finally {
  await client.end().catch(() => undefined);
}
