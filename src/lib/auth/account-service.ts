import { createHash, randomBytes } from 'node:crypto';
import { getDatabasePool } from '@/lib/db/pool';
import {
  getBetterAuth,
  hashPasswordWithBetterAuth,
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
} from '@/lib/auth/better-auth';
import {
  consumeOneTimeTokenAtomic,
  endActiveTeamMembershipForEventRole,
  insertAuditLog,
  insertOneTimeToken,
  listAuditLogsByEvent,
  listEventMembers,
  lockEventForMembershipChange,
  revokeAllBetterAuthSessionsForUser,
  revokeEventMembership,
  updateCredentialAccountPasswordHash,
  updateUserAccountStatus,
  updateUserProfileDisplayName,
  upsertEventMembership,
  userExistsById,
} from '@/lib/auth/auth-repository';
import {
  authorizeEventAction,
  authorizeGlobalAction,
} from '@/lib/auth/authorization-service';
import {
  isEventRoleCode,
  type AccountStatus,
  type AuthenticatedPrincipal,
} from '@/lib/auth/roles';
import { AppError, toAppError } from '@/lib/errors/app-error';

function sha256Hex(raw: string): string {
  return createHash('sha256').update(raw, 'utf8').digest('hex');
}

function validatePasswordPolicy(password: string): void {
  if (typeof password !== 'string') {
    throw new AppError('VALIDATION_ERROR', 'Geçerli bir parola gereklidir.');
  }
  if (password.length < MIN_PASSWORD_LENGTH || password.length > MAX_PASSWORD_LENGTH) {
    throw new AppError(
      'VALIDATION_ERROR',
      `Parola uzunluğu ${MIN_PASSWORD_LENGTH} ile ${MAX_PASSWORD_LENGTH} karakter arasında olmalıdır.`,
    );
  }
}

export async function updateOwnProfile(
  principal: AuthenticatedPrincipal,
  displayName: string,
) {
  const trimmed = displayName.trim();
  if (trimmed.length < 2 || trimmed.length > 120) {
    throw new AppError('VALIDATION_ERROR', 'Görünen ad 2 ile 120 karakter arasında olmalıdır.');
  }

  const client = await getDatabasePool().connect();
  try {
    await client.query('BEGIN');
    const updated = await updateUserProfileDisplayName(principal.userId, trimmed, client);
    if (!updated) {
      throw new AppError('NOT_FOUND', 'Kullanıcı profili bulunamadı.');
    }
    await insertAuditLog(
      {
        actorUserId: principal.userId,
        action: 'profile:update',
        resourceType: 'user_profile',
        resourceId: principal.userId,
        outcome: 'succeeded',
        metadata: { field: 'displayName' },
      },
      client,
    );
    await client.query('COMMIT');
    return updated;
  } catch (error) {
    await client.query('ROLLBACK');
    if (error instanceof AppError) {
      throw error;
    }
    throw toAppError(error, 'AUTH_UNAVAILABLE', 'Profil güncellenemedi.');
  } finally {
    client.release();
  }
}

export async function changeOwnPassword(
  requestHeaders: Headers,
  principal: AuthenticatedPrincipal,
  currentPassword: string,
  newPassword: string,
) {
  validatePasswordPolicy(newPassword);
  if (typeof currentPassword !== 'string' || currentPassword.length === 0) {
    throw new AppError('VALIDATION_ERROR', 'Mevcut parola gereklidir.');
  }

  try {
    await getBetterAuth().api.changePassword({
      headers: requestHeaders,
      body: {
        currentPassword,
        newPassword,
        revokeOtherSessions: true,
      },
    });

    await insertAuditLog({
      actorUserId: principal.userId,
      action: 'password:change',
      resourceType: 'user_account',
      resourceId: principal.userId,
      outcome: 'succeeded',
      metadata: { revokeOtherSessions: true },
    });
  } catch (error) {
    await insertAuditLog({
      actorUserId: principal.userId,
      action: 'password:change',
      resourceType: 'user_account',
      resourceId: principal.userId,
      outcome: 'failed',
      metadata: { reason: 'better_auth_rejected' },
    }).catch(() => undefined);

    if (error instanceof AppError) {
      throw error;
    }
    throw new AppError('VALIDATION_ERROR', 'Parola değiştirilemedi; mevcut parolanızı kontrol edin.');
  }
}

export async function setAccountStatusByAdmin(
  principal: AuthenticatedPrincipal,
  targetUserId: string,
  nextStatus: Extract<AccountStatus, 'active' | 'inactive'>,
) {
  const normalizedTarget = targetUserId.trim();
  if (!normalizedTarget) {
    throw new AppError('VALIDATION_ERROR', 'Hedef kullanıcı kimliği gereklidir.');
  }

  await authorizeGlobalAction(principal, 'user:manage_account_status', normalizedTarget);

  const client = await getDatabasePool().connect();
  try {
    await client.query('BEGIN');
    const updated = await updateUserAccountStatus(
      normalizedTarget,
      nextStatus,
      principal.userId,
      client,
    );
    if (!updated) {
      throw new AppError('NOT_FOUND', 'Hedef kullanıcı profili bulunamadı.');
    }

    let revokedSessions = 0;
    if (nextStatus === 'inactive') {
      revokedSessions = await revokeAllBetterAuthSessionsForUser(normalizedTarget, client);
    }

    await insertAuditLog(
      {
        actorUserId: principal.userId,
        action: nextStatus === 'inactive' ? 'account:deactivate' : 'account:activate',
        resourceType: 'user_account',
        resourceId: normalizedTarget,
        outcome: 'succeeded',
        metadata: { nextStatus, revokedSessions },
      },
      client,
    );

    await client.query('COMMIT');
    return { profile: updated, revokedSessions };
  } catch (error) {
    await client.query('ROLLBACK');
    if (error instanceof AppError) {
      throw error;
    }
    throw toAppError(error, 'AUTH_UNAVAILABLE', 'Hesap durumu güncellenemedi.');
  } finally {
    client.release();
  }
}

export async function listEventMembersForAuthorizedUser(
  principal: AuthenticatedPrincipal,
  eventSlug: string,
) {
  const { event } = await authorizeEventAction(principal, eventSlug, 'event:manage_members');
  const members = await listEventMembers(event.id);
  return { event, members };
}

export async function assignEventRole(
  principal: AuthenticatedPrincipal,
  eventSlug: string,
  targetUserId: string,
  roleCode: string,
) {
  if (!isEventRoleCode(roleCode)) {
    throw new AppError('VALIDATION_ERROR', 'Geçersiz etkinlik rolü.');
  }

  const normalizedTarget = targetUserId.trim();
  if (!normalizedTarget) {
    throw new AppError('VALIDATION_ERROR', 'Hedef kullanıcı kimliği gereklidir.');
  }

  const { event } = await authorizeEventAction(principal, eventSlug, 'event:manage_members');

  const client = await getDatabasePool().connect();
  try {
    await client.query('BEGIN');
    await lockEventForMembershipChange(event.id, client);
    const exists = await userExistsById(normalizedTarget, client);
    if (!exists) {
      throw new AppError('NOT_FOUND', 'Hedef kullanıcı bulunamadı.');
    }

    const membership = await upsertEventMembership(
      {
        eventId: event.id,
        userId: normalizedTarget,
        roleCode,
        assignedBy: principal.userId,
      },
      client,
    );

    await insertAuditLog(
      {
        actorUserId: principal.userId,
        action: 'event_membership:assign',
        resourceType: 'event_membership',
        resourceId: membership.id,
        eventId: event.id,
        outcome: 'succeeded',
        metadata: {
          targetUserId: normalizedTarget,
          roleCode,
          eventSlug: event.slug,
        },
      },
      client,
    );

    await client.query('COMMIT');
    return membership;
  } catch (error) {
    await client.query('ROLLBACK');
    if (error instanceof AppError) {
      throw error;
    }
    throw toAppError(error, 'AUTH_UNAVAILABLE', 'Etkinlik üyeliği atanamadı.');
  } finally {
    client.release();
  }
}

export async function revokeEventRole(
  principal: AuthenticatedPrincipal,
  eventSlug: string,
  targetUserId: string,
  roleCode: string,
) {
  if (!isEventRoleCode(roleCode)) {
    throw new AppError('VALIDATION_ERROR', 'Geçersiz etkinlik rolü.');
  }

  const normalizedTarget = targetUserId.trim();
  if (!normalizedTarget) {
    throw new AppError('VALIDATION_ERROR', 'Hedef kullanıcı kimliği gereklidir.');
  }

  const { event } = await authorizeEventAction(principal, eventSlug, 'event:manage_members');

  const client = await getDatabasePool().connect();
  try {
    await client.query('BEGIN');
    await lockEventForMembershipChange(event.id, client);
    const revoked = await revokeEventMembership(
      {
        eventId: event.id,
        userId: normalizedTarget,
        roleCode,
      },
      client,
    );
    if (!revoked) {
      throw new AppError('NOT_FOUND', 'Aktif etkinlik üyeliği bulunamadı.');
    }
    if (roleCode === 'participant') {
      await endActiveTeamMembershipForEventRole(
        event.id,
        normalizedTarget,
        principal.userId,
        'Etkinlik katılımcı üyeliği iptal edildi.',
        client,
      );
    }

    await insertAuditLog(
      {
        actorUserId: principal.userId,
        action: 'event_membership:revoke',
        resourceType: 'event_membership',
        resourceId: `${event.id}:${normalizedTarget}:${roleCode}`,
        eventId: event.id,
        outcome: 'succeeded',
        metadata: {
          targetUserId: normalizedTarget,
          roleCode,
          eventSlug: event.slug,
        },
      },
      client,
    );

    await client.query('COMMIT');
    return { revoked: true };
  } catch (error) {
    await client.query('ROLLBACK');
    if (error instanceof AppError) {
      throw error;
    }
    throw toAppError(error, 'AUTH_UNAVAILABLE', 'Etkinlik üyeliği iptal edilemedi.');
  } finally {
    client.release();
  }
}

export async function listEventAuditLogsForAuthorizedUser(
  principal: AuthenticatedPrincipal,
  eventSlug: string,
  limit = 50,
) {
  const { event } = await authorizeEventAction(principal, eventSlug, 'event:view_audit_logs');
  const logs = await listAuditLogsByEvent(event.id, limit);
  return { event, logs };
}

/**
 * Local-only single-use token issuance (no external email delivery).
 * Stores only SHA-256 digest in PostgreSQL; returns the raw token strictly to the local caller.
 */
export async function issueLocalOneTimeToken(input: {
  actorUserId: string | null;
  targetUserId: string;
  purpose: 'account_activation' | 'password_reset';
  ttlMinutes?: number;
}) {
  const ttlMinutes = input.ttlMinutes ?? 30;
  if (ttlMinutes < 1 || ttlMinutes > 24 * 60) {
    throw new AppError('VALIDATION_ERROR', 'Geçersiz token geçerlilik süresi.');
  }

  const rawToken = randomBytes(32).toString('hex');
  const tokenHash = sha256Hex(rawToken);
  const expiresAt = new Date(Date.now() + ttlMinutes * 60 * 1000);

  const client = await getDatabasePool().connect();
  try {
    await client.query('BEGIN');
    const exists = await userExistsById(input.targetUserId, client);
    if (!exists) {
      throw new AppError('NOT_FOUND', 'Hedef kullanıcı bulunamadı.');
    }

    const row = await insertOneTimeToken(
      {
        userId: input.targetUserId,
        purpose: input.purpose,
        tokenHash,
        expiresAt,
      },
      client,
    );

    await insertAuditLog(
      {
        actorUserId: input.actorUserId,
        action: `token:issue:${input.purpose}`,
        resourceType: 'one_time_token',
        resourceId: row.id,
        outcome: 'succeeded',
        metadata: { targetUserId: input.targetUserId, purpose: input.purpose },
      },
      client,
    );

    await client.query('COMMIT');
    return {
      tokenId: row.id,
      rawToken,
      expiresAt: row.expiresAt,
    };
  } catch (error) {
    await client.query('ROLLBACK');
    if (error instanceof AppError) {
      throw error;
    }
    throw toAppError(error, 'AUTH_UNAVAILABLE', 'Tek kullanımlık token oluşturulamadı.');
  } finally {
    client.release();
  }
}

export async function consumeOneTimeTokenAndSetPassword(input: {
  rawToken: string;
  purpose: 'account_activation' | 'password_reset';
  newPassword: string;
}) {
  const trimmedToken = typeof input.rawToken === 'string' ? input.rawToken.trim() : '';
  if (trimmedToken.length < 16) {
    throw new AppError('INVALID_TOKEN', 'Geçersiz veya kullanılmış token.');
  }
  validatePasswordPolicy(input.newPassword);

  const tokenHash = sha256Hex(trimmedToken);
  const passwordHash = await hashPasswordWithBetterAuth(input.newPassword);

  const client = await getDatabasePool().connect();
  try {
    await client.query('BEGIN');
    const consumed = await consumeOneTimeTokenAtomic(
      {
        tokenHash,
        purpose: input.purpose,
      },
      client,
    );

    if (!consumed) {
      await insertAuditLog(
        {
          actorUserId: null,
          action: `token:consume:${input.purpose}`,
          resourceType: 'one_time_token',
          resourceId: tokenHash.slice(0, 12),
          outcome: 'denied',
          metadata: { reason: 'invalid_expired_or_already_consumed' },
        },
        client,
      );
      await client.query('COMMIT');
      throw new AppError('INVALID_TOKEN', 'Token geçersiz, süresi dolmuş veya daha önce kullanılmış.');
    }

    const updatedPassword = await updateCredentialAccountPasswordHash(
      consumed.userId,
      passwordHash,
      client,
    );
    if (!updatedPassword) {
      throw new AppError('NOT_FOUND', 'Kullanıcı parola hesabı bulunamadı.');
    }

    if (input.purpose === 'account_activation') {
      await updateUserAccountStatus(consumed.userId, 'active', null, client);
    }

    const revokedSessions = await revokeAllBetterAuthSessionsForUser(consumed.userId, client);

    await insertAuditLog(
      {
        actorUserId: consumed.userId,
        action: `token:consume:${input.purpose}`,
        resourceType: 'one_time_token',
        resourceId: consumed.id,
        outcome: 'succeeded',
        metadata: {
          purpose: input.purpose,
          revokedSessions,
        },
      },
      client,
    );

    await client.query('COMMIT');
    return {
      userId: consumed.userId,
      purpose: input.purpose,
      revokedSessions,
    };
  } catch (error) {
    if (!(error instanceof AppError && error.code === 'INVALID_TOKEN')) {
      await client.query('ROLLBACK').catch(() => undefined);
    }
    if (error instanceof AppError) {
      throw error;
    }
    throw toAppError(error, 'AUTH_UNAVAILABLE', 'Token tüketilemedi.');
  } finally {
    client.release();
  }
}
