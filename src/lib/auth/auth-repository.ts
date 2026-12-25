import type { Pool, PoolClient } from 'pg';
import { getDatabasePool } from '@/lib/db/pool';
import type {
  AccountStatus,
  AuditLogRecord,
  AuditOutcome,
  EventMembership,
  EventResourceRecord,
  EventResourceType,
  EventRoleCode,
  GlobalRoleCode,
} from '@/lib/auth/roles';

type Queryable = Pick<Pool, 'query'> | Pick<PoolClient, 'query'>;

function resolveDb(db?: Queryable): Queryable {
  return db ?? getDatabasePool();
}

export type UserProfileRow = {
  userId: string;
  displayName: string;
  accountStatus: AccountStatus;
  deactivatedAt: string | null;
  deactivatedBy: string | null;
};

export type EventRefRow = {
  id: string;
  slug: string;
  name: string;
  status: string;
};

export type EventMemberRow = {
  id: string;
  eventId: string;
  userId: string;
  email: string;
  displayName: string;
  roleCode: EventRoleCode;
  status: 'active' | 'revoked';
  assignedAt: string;
};

export async function ensureUserProfile(
  userId: string,
  displayName: string,
  accountStatus: AccountStatus = 'pending_activation',
  db?: Queryable,
): Promise<void> {
  const safeName = displayName.trim() || 'Kullanıcı';
  await resolveDb(db).query(
    `INSERT INTO user_profiles (user_id, display_name, account_status)
     VALUES ($1, $2, $3)
     ON CONFLICT (user_id) DO NOTHING`,
    [userId, safeName, accountStatus],
  );
}

export async function findUserProfileByUserId(
  userId: string,
  db?: Queryable,
): Promise<UserProfileRow | null> {
  const result = await resolveDb(db).query<UserProfileRow>(
    `SELECT
       user_id AS "userId",
       display_name AS "displayName",
       account_status AS "accountStatus",
       deactivated_at::text AS "deactivatedAt",
       deactivated_by AS "deactivatedBy"
     FROM user_profiles
     WHERE user_id = $1
     LIMIT 1`,
    [userId],
  );

  return result.rows[0] ?? null;
}

export async function updateUserProfileDisplayName(
  userId: string,
  displayName: string,
  db?: Queryable,
): Promise<UserProfileRow | null> {
  const result = await resolveDb(db).query<UserProfileRow>(
    `UPDATE user_profiles
     SET display_name = $2,
         updated_at = CURRENT_TIMESTAMP
     WHERE user_id = $1
     RETURNING
       user_id AS "userId",
       display_name AS "displayName",
       account_status AS "accountStatus",
       deactivated_at::text AS "deactivatedAt",
       deactivated_by AS "deactivatedBy"`,
    [userId, displayName],
  );

  return result.rows[0] ?? null;
}

export async function updateUserAccountStatus(
  userId: string,
  accountStatus: AccountStatus,
  actorUserId: string | null,
  db?: Queryable,
): Promise<UserProfileRow | null> {
  const result = await resolveDb(db).query<UserProfileRow>(
    `UPDATE user_profiles
     SET account_status = $2,
         deactivated_at = CASE WHEN $2 = 'inactive' THEN CURRENT_TIMESTAMP ELSE NULL END,
         deactivated_by = CASE WHEN $2 = 'inactive' THEN $3 ELSE NULL END,
         updated_at = CURRENT_TIMESTAMP
     WHERE user_id = $1
     RETURNING
       user_id AS "userId",
       display_name AS "displayName",
       account_status AS "accountStatus",
       deactivated_at::text AS "deactivatedAt",
       deactivated_by AS "deactivatedBy"`,
    [userId, accountStatus, actorUserId],
  );

  return result.rows[0] ?? null;
}

export async function listUserGlobalRoles(
  userId: string,
  db?: Queryable,
): Promise<GlobalRoleCode[]> {
  const result = await resolveDb(db).query<{ roleCode: GlobalRoleCode }>(
    `SELECT role_code AS "roleCode"
     FROM user_global_roles
     WHERE user_id = $1
     ORDER BY role_code ASC`,
    [userId],
  );

  return result.rows.map((row) => row.roleCode);
}

export async function listActiveEventMembershipsForUser(
  userId: string,
  db?: Queryable,
): Promise<EventMembership[]> {
  const result = await resolveDb(db).query<EventMembership>(
    `SELECT
       em.id::text AS id,
       em.event_id::text AS "eventId",
       e.slug AS "eventSlug",
       e.name AS "eventName",
       em.role_code AS "roleCode",
       em.status
     FROM event_memberships em
     INNER JOIN events e ON e.id = em.event_id
     WHERE em.user_id = $1
       AND em.status = 'active'
     ORDER BY em.event_id ASC, em.role_code ASC`,
    [userId],
  );

  return result.rows;
}

export async function findEventBySlugForAuth(
  slug: string,
  db?: Queryable,
): Promise<EventRefRow | null> {
  const result = await resolveDb(db).query<EventRefRow>(
    `SELECT
       id::text AS id,
       slug,
       name,
       status
     FROM events
     WHERE slug = $1
     LIMIT 1`,
    [slug],
  );

  return result.rows[0] ?? null;
}

export async function listEventMembers(
  eventId: string,
  db?: Queryable,
): Promise<EventMemberRow[]> {
  const result = await resolveDb(db).query<EventMemberRow>(
    `SELECT
       em.id::text AS id,
       em.event_id::text AS "eventId",
       em.user_id AS "userId",
       u.email,
       COALESCE(up.display_name, u.name) AS "displayName",
       em.role_code AS "roleCode",
       em.status,
       em.assigned_at::text AS "assignedAt"
     FROM event_memberships em
     INNER JOIN "user" u ON u.id = em.user_id
     LEFT JOIN user_profiles up ON up.user_id = em.user_id
     WHERE em.event_id = $1::bigint
       AND em.status = 'active'
     ORDER BY u.email ASC, em.role_code ASC`,
    [eventId],
  );

  return result.rows;
}

export async function upsertEventMembership(
  input: {
    eventId: string;
    userId: string;
    roleCode: EventRoleCode;
    assignedBy: string | null;
  },
  db?: Queryable,
): Promise<{ id: string; eventId: string; userId: string; roleCode: EventRoleCode; status: 'active' }> {
  const result = await resolveDb(db).query<{
    id: string;
    eventId: string;
    userId: string;
    roleCode: EventRoleCode;
    status: 'active';
  }>(
    `INSERT INTO event_memberships (event_id, user_id, role_code, status, assigned_by, revoked_at)
     VALUES ($1::bigint, $2, $3, 'active', $4, NULL)
     ON CONFLICT (event_id, user_id, role_code) DO UPDATE SET
       status = 'active',
       assigned_by = EXCLUDED.assigned_by,
       assigned_at = CURRENT_TIMESTAMP,
       revoked_at = NULL
     RETURNING
       id::text AS id,
       event_id::text AS "eventId",
       user_id AS "userId",
       role_code AS "roleCode",
       status`,
    [input.eventId, input.userId, input.roleCode, input.assignedBy],
  );

  return result.rows[0];
}

export async function revokeEventMembership(
  input: {
    eventId: string;
    userId: string;
    roleCode: EventRoleCode;
  },
  db?: Queryable,
): Promise<boolean> {
  const result = await resolveDb(db).query(
    `UPDATE event_memberships
     SET status = 'revoked',
         revoked_at = CURRENT_TIMESTAMP
     WHERE event_id = $1::bigint
       AND user_id = $2
       AND role_code = $3
       AND status = 'active'`,
    [input.eventId, input.userId, input.roleCode],
  );

  return (result.rowCount ?? 0) > 0;
}

export async function lockEventForMembershipChange(
  eventId: string,
  db?: Queryable,
): Promise<void> {
  await resolveDb(db).query('SELECT id FROM events WHERE id=$1::bigint FOR UPDATE', [eventId]);
}

export async function endActiveTeamMembershipForEventRole(
  eventId: string,
  userId: string,
  actorId: string,
  reason: string,
  db?: Queryable,
): Promise<void> {
  await resolveDb(db).query(
    `UPDATE event_team_memberships SET active=false,ended_at=clock_timestamp(),ended_by=$3,end_reason=$4
     WHERE event_id=$1::bigint AND user_id=$2 AND active`,
    [eventId, userId, actorId, reason],
  );
}

export async function findEventResourceById(
  eventId: string,
  resourceId: string,
  db?: Queryable,
): Promise<EventResourceRecord | null> {
  const result = await resolveDb(db).query<EventResourceRecord>(
    `SELECT
       id::text AS id,
       event_id::text AS "eventId",
       owner_user_id AS "ownerUserId",
       resource_type AS "resourceType",
       title,
       created_at::text AS "createdAt"
     FROM event_resource_records
     WHERE event_id = $1::bigint
       AND id = $2::bigint
     LIMIT 1`,
    [eventId, resourceId],
  );

  return result.rows[0] ?? null;
}

export async function createEventResource(
  input: {
    eventId: string;
    ownerUserId: string;
    resourceType: EventResourceType;
    title: string;
  },
  db?: Queryable,
): Promise<EventResourceRecord> {
  const result = await resolveDb(db).query<EventResourceRecord>(
    `INSERT INTO event_resource_records (event_id, owner_user_id, resource_type, title)
     VALUES ($1::bigint, $2, $3, $4)
     RETURNING
       id::text AS id,
       event_id::text AS "eventId",
       owner_user_id AS "ownerUserId",
       resource_type AS "resourceType",
       title,
       created_at::text AS "createdAt"`,
    [input.eventId, input.ownerUserId, input.resourceType, input.title],
  );

  return result.rows[0];
}

export async function revokeAllBetterAuthSessionsForUser(
  userId: string,
  db?: Queryable,
): Promise<number> {
  const result = await resolveDb(db).query(
    `DELETE FROM "session"
     WHERE "userId" = $1`,
    [userId],
  );

  return result.rowCount ?? 0;
}

export async function updateCredentialAccountPasswordHash(
  userId: string,
  passwordHash: string,
  db?: Queryable,
): Promise<boolean> {
  const result = await resolveDb(db).query(
    `UPDATE "account"
     SET "password" = $2,
         "updatedAt" = CURRENT_TIMESTAMP
     WHERE "userId" = $1
       AND "providerId" = 'credential'`,
    [userId, passwordHash],
  );

  return (result.rowCount ?? 0) > 0;
}

export async function insertOneTimeToken(
  input: {
    userId: string;
    purpose: 'account_activation' | 'password_reset';
    tokenHash: string;
    expiresAt: Date;
  },
  db?: Queryable,
): Promise<{ id: string; expiresAt: string }> {
  const result = await resolveDb(db).query<{ id: string; expiresAt: string }>(
    `INSERT INTO one_time_tokens (user_id, purpose, token_hash, expires_at)
     VALUES ($1, $2, $3, $4)
     RETURNING id::text AS id, expires_at::text AS "expiresAt"`,
    [input.userId, input.purpose, input.tokenHash, input.expiresAt.toISOString()],
  );

  return result.rows[0];
}

export async function consumeOneTimeTokenAtomic(
  input: {
    tokenHash: string;
    purpose: 'account_activation' | 'password_reset';
  },
  db?: Queryable,
): Promise<{ id: string; userId: string } | null> {
  const result = await resolveDb(db).query<{ id: string; userId: string }>(
    `UPDATE one_time_tokens
     SET consumed_at = CURRENT_TIMESTAMP
     WHERE token_hash = $1
       AND purpose = $2
       AND consumed_at IS NULL
       AND expires_at > CURRENT_TIMESTAMP
     RETURNING id::text AS id, user_id AS "userId"`,
    [input.tokenHash, input.purpose],
  );

  return result.rows[0] ?? null;
}

export async function insertAuditLog(
  input: {
    actorUserId: string | null;
    action: string;
    resourceType: string;
    resourceId: string;
    eventId?: string | null;
    outcome: AuditOutcome;
    metadata?: Record<string, unknown>;
  },
  db?: Queryable,
): Promise<AuditLogRecord> {
  const result = await resolveDb(db).query<AuditLogRecord>(
    `INSERT INTO audit_logs (
       actor_user_id,
       action,
       resource_type,
       resource_id,
       event_id,
       outcome,
       metadata
     )
     VALUES ($1, $2, $3, $4, $5::bigint, $6, $7::jsonb)
     RETURNING
       id::text AS id,
       actor_user_id AS "actorUserId",
       action,
       resource_type AS "resourceType",
       resource_id AS "resourceId",
       event_id::text AS "eventId",
       outcome,
       metadata,
       created_at::text AS "createdAt"`,
    [
      input.actorUserId,
      input.action,
      input.resourceType,
      input.resourceId,
      input.eventId ?? null,
      input.outcome,
      JSON.stringify(input.metadata ?? {}),
    ],
  );

  return result.rows[0];
}

export async function listAuditLogsByEvent(
  eventId: string,
  limit = 50,
  db?: Queryable,
): Promise<AuditLogRecord[]> {
  const safeLimit = Math.min(Math.max(limit, 1), 200);
  const result = await resolveDb(db).query<AuditLogRecord>(
    `SELECT
       id::text AS id,
       actor_user_id AS "actorUserId",
       action,
       resource_type AS "resourceType",
       resource_id AS "resourceId",
       event_id::text AS "eventId",
       outcome,
       metadata,
       created_at::text AS "createdAt"
     FROM audit_logs
     WHERE event_id = $1::bigint
     ORDER BY id DESC
     LIMIT $2`,
    [eventId, safeLimit],
  );

  return result.rows;
}

export async function userExistsById(userId: string, db?: Queryable): Promise<boolean> {
  const result = await resolveDb(db).query(
    `SELECT 1 FROM "user" WHERE "id" = $1 LIMIT 1`,
    [userId],
  );
  return (result.rowCount ?? 0) > 0;
}
