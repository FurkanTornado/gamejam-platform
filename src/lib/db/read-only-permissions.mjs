export const READ_ONLY_ROLE_NAME = 'gamejam_readonly';

/** Built-in functions that create large objects; PUBLIC may execute them by default. */
export const LARGE_OBJECT_CREATORS = Object.freeze([
  'pg_catalog.lo_create(oid)',
  'pg_catalog.lo_creat(integer)',
  'pg_catalog.lo_from_bytea(oid, bytea)',
]);

export async function readOnlyRoleProblems(client, roleName) {
  const problems = [];
  const roleResult = await client.query(
    `SELECT rolname, rolsuper, rolcreatedb, rolcreaterole, rolreplication,
            rolbypassrls, rolinherit, rolcanlogin,
            (SELECT count(*)::int FROM pg_auth_members m WHERE m.member = r.oid) AS memberships,
            (SELECT count(*)::int FROM pg_auth_members m WHERE m.roleid = r.oid) AS members
     FROM pg_roles r WHERE rolname = $1`,
    [roleName],
  );
  const role = roleResult.rows[0];
  if (!role) return [`role ${roleName} does not exist`];
  if (role.rolname !== READ_ONLY_ROLE_NAME) problems.push(`connected role must be ${READ_ONLY_ROLE_NAME}`);
  if (role.rolsuper || role.rolcreatedb || role.rolcreaterole || role.rolreplication || role.rolbypassrls) {
    problems.push(`${roleName} has an administrative role attribute`);
  }
  if (!role.rolcanlogin) problems.push(`${roleName} cannot log in`);
  if (Number(role.memberships) > 0) problems.push(`${roleName} is a member of another role`);
  if (Number(role.members) > 0) problems.push(`another role can inherit ${roleName}`);

  const databaseResult = await client.query(
    `SELECT has_database_privilege($1, current_database(), 'CREATE') AS can_create,
            has_database_privilege($1, current_database(), 'TEMPORARY') AS can_temp,
            pg_get_userbyid(d.datdba) = $1 AS is_database_owner
     FROM pg_database d WHERE d.datname = current_database()`,
    [roleName],
  );
  const database = databaseResult.rows[0];
  if (database.can_create) problems.push(`${roleName} can create schemas in the database`);
  if (database.can_temp) problems.push(`${roleName} can create temporary tables`);
  if (database.is_database_owner) problems.push(`${roleName} owns the database`);

  const schemaResult = await client.query(
    `SELECT n.nspname FROM pg_namespace n
     WHERE has_schema_privilege($1, n.oid, 'CREATE')
       AND n.nspname NOT IN ('pg_catalog', 'information_schema')`,
    [roleName],
  );
  for (const row of schemaResult.rows) problems.push(`${roleName} can create objects in schema ${row.nspname}`);

  const tableResult = await client.query(
    `SELECT c.relname,
            pg_get_userbyid(c.relowner) = $1 AS is_owner,
            has_table_privilege($1, c.oid, 'SELECT') AS can_select,
            has_table_privilege($1, c.oid, 'INSERT') AS can_insert,
            has_table_privilege($1, c.oid, 'UPDATE') AS can_update,
            has_table_privilege($1, c.oid, 'DELETE') AS can_delete,
            has_table_privilege($1, c.oid, 'TRUNCATE') AS can_truncate,
            has_table_privilege($1, c.oid, 'REFERENCES') AS can_reference,
            has_table_privilege($1, c.oid, 'TRIGGER') AS can_trigger
     FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
     ORDER BY c.relname`,
    [roleName],
  );
  const writePrivileges = ['can_insert', 'can_update', 'can_delete', 'can_truncate', 'can_reference', 'can_trigger'];
  const allowedWrites = new Map([
    ['session', new Set(['can_insert', 'can_update', 'can_delete'])],
    ['rateLimit', new Set(['can_insert', 'can_update', 'can_delete'])],
    ['public_action_rate_limits', new Set(['can_insert', 'can_update', 'can_delete'])],
    ['audit_logs', new Set(['can_insert'])],
  ]);
  const seenTables = new Set();
  for (const row of tableResult.rows) {
    seenTables.add(row.relname);
    if (row.is_owner) problems.push(`${row.relname}: ${roleName} owns the table`);
    if (!row.can_select) problems.push(`${row.relname}: SELECT is missing`);
    for (const privilege of writePrivileges) {
      if (row[privilege] && !allowedWrites.get(row.relname)?.has(privilege)) {
        problems.push(`${row.relname}: unexpected ${privilege.slice(4).toUpperCase()} privilege`);
      }
    }
  }
  for (const name of allowedWrites.keys()) {
    if (!seenTables.has(name)) problems.push(`${name}: expected table is missing`);
  }

  const sequenceResult = await client.query(
    `SELECT c.relname,
            has_sequence_privilege($1, c.oid, 'USAGE') AS can_use,
            has_sequence_privilege($1, c.oid, 'UPDATE') AS can_update
     FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relkind = 'S'
     ORDER BY c.relname`,
    [roleName],
  );
  let auditSequenceSeen = false;
  for (const row of sequenceResult.rows) {
    if (row.relname === 'audit_logs_id_seq') {
      auditSequenceSeen = true;
      if (!row.can_use) problems.push('audit_logs_id_seq: USAGE is missing for audit insert identity');
      if (row.can_update) problems.push('audit_logs_id_seq: unexpected UPDATE privilege');
    } else if (row.can_use || row.can_update) {
      problems.push(`${row.relname}: unexpected sequence write privilege`);
    }
  }
  if (!auditSequenceSeen) problems.push('audit_logs_id_seq: expected sequence is missing');

  const largeObjectResult = await client.query(
    `SELECT signature FROM unnest($2::text[]) AS signature
     WHERE has_function_privilege($1, signature, 'EXECUTE')`,
    [roleName, LARGE_OBJECT_CREATORS],
  );
  for (const row of largeObjectResult.rows) problems.push(`${roleName} can execute ${row.signature}`);

  return problems;
}

