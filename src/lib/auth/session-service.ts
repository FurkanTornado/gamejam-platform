import { getBetterAuth } from '@/lib/auth/better-auth';
import {
  findUserProfileByUserId,
  insertAuditLog,
  listActiveEventMembershipsForUser,
  listUserGlobalRoles,
} from '@/lib/auth/auth-repository';
import type { AuthenticatedPrincipal } from '@/lib/auth/roles';
import { AppError, toAppError } from '@/lib/errors/app-error';

export function rejectOpaqueWriteOrigin(requestHeaders: Headers): void {
  if (requestHeaders.get('origin')?.trim().toLowerCase() === 'null') {
    throw new AppError('FORBIDDEN', 'Yazma isteğinin kökeni kabul edilmedi.');
  }
}

export function rejectUntrustedOrigin(requestHeaders: Headers): void {
  rejectOpaqueWriteOrigin(requestHeaders);
  const suppliedOrigin = requestHeaders.get('origin')?.trim();
  if (!suppliedOrigin) return;

  let actualOrigin: string;
  try {
    const configuredUrl = process.env.BETTER_AUTH_URL?.trim();
    if (configuredUrl) {
      actualOrigin = new URL(configuredUrl).origin;
    } else {
      const host = requestHeaders.get('host')?.trim();
      if (!host) throw new Error('Host header is missing.');
      const protocol = requestHeaders.get('x-forwarded-proto')?.split(',')[0]?.trim() || 'http';
      actualOrigin = new URL(`${protocol}://${host}`).origin;
    }
    if (new URL(suppliedOrigin).origin !== actualOrigin) {
      throw new AppError('FORBIDDEN', 'İstek farklı bir siteden geldiği için reddedildi.');
    }
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError('FORBIDDEN', 'İstek kökeni doğrulanamadı.');
  }
}

export async function getAuthenticatedPrincipal(
  requestHeaders: Headers,
): Promise<AuthenticatedPrincipal | null> {
  try {
    rejectUntrustedOrigin(requestHeaders);
    const sessionData = await getBetterAuth().api.getSession({
      headers: requestHeaders,
    });

    if (!sessionData?.user || !sessionData.session) {
      return null;
    }

    const userId = sessionData.user.id;
    const profile = await findUserProfileByUserId(userId);

    if (!profile || profile.accountStatus !== 'active') {
      throw new AppError('ACCOUNT_INACTIVE', 'Hesap aktif olmadığı için oturum kabul edilmedi.');
    }

    const [globalRoles, eventMemberships] = await Promise.all([
      listUserGlobalRoles(userId),
      listActiveEventMembershipsForUser(userId),
    ]);

    return {
      userId,
      email: sessionData.user.email,
      name: sessionData.user.name,
      displayName: profile.displayName,
      accountStatus: profile.accountStatus,
      sessionId: sessionData.session.id,
      globalRoles,
      eventMemberships,
    };
  } catch (error) {
    if (error instanceof AppError) {
      throw error;
    }
    throw toAppError(error, 'AUTH_UNAVAILABLE', 'Oturum doğrulanamadı.');
  }
}

export async function requireAuthenticatedPrincipal(
  requestHeaders: Headers,
): Promise<AuthenticatedPrincipal> {
  const principal = await getAuthenticatedPrincipal(requestHeaders);
  if (!principal) {
    throw new AppError('UNAUTHENTICATED', 'Geçerli bir oturum gereklidir.');
  }
  return principal;
}

export async function recordSessionRevocationAudit(
  actorUserId: string,
  sessionId: string,
): Promise<void> {
  await insertAuditLog({
    actorUserId,
    action: 'session:revoke',
    resourceType: 'session',
    resourceId: sessionId,
    outcome: 'succeeded',
    metadata: { scope: 'current_session' },
  });
}
