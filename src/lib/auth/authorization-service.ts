import {
  findEventBySlugForAuth,
  findEventResourceById,
  insertAuditLog,
} from '@/lib/auth/auth-repository';
import {
  evaluateAuthorizationDecision,
  type AuthenticatedPrincipal,
  type AuthorizationAction,
  type AuthorizationDecision,
  type EventResourceRecord,
} from '@/lib/auth/roles';
import { AppError, toAppError } from '@/lib/errors/app-error';

export type AuthorizedEventContext = {
  event: {
    id: string;
    slug: string;
    name: string;
    status: string;
  };
  decision: AuthorizationDecision;
};

export async function authorizeEventAction(
  principal: AuthenticatedPrincipal,
  eventSlug: string,
  action: Exclude<AuthorizationAction, 'user:manage_account_status'>,
): Promise<AuthorizedEventContext> {
  try {
    const normalizedSlug = eventSlug.trim();
    if (!normalizedSlug) {
      throw new AppError('VALIDATION_ERROR', 'Geçerli bir etkinlik slug değeri gereklidir.');
    }

    const event = await findEventBySlugForAuth(normalizedSlug);
    if (!event) {
      await insertAuditLog({
        actorUserId: principal.userId,
        action,
        resourceType: 'event',
        resourceId: normalizedSlug,
        eventId: null,
        outcome: 'denied',
        metadata: { reason: 'event_not_found' },
      });
      throw new AppError('NOT_FOUND', 'Etkinlik bulunamadı.');
    }

    const decision = evaluateAuthorizationDecision({
      principal,
      action,
      eventId: event.id,
    });

    await insertAuditLog({
      actorUserId: principal.userId,
      action,
      resourceType: 'event',
      resourceId: event.id,
      eventId: event.id,
      outcome: decision.allowed ? 'allowed' : 'denied',
      metadata: {
        eventSlug: event.slug,
        reason: decision.reason,
        matchedRoles: decision.matchedRoles,
      },
    });

    if (!decision.allowed) {
      throw new AppError('FORBIDDEN', 'Bu etkinlik işlemi için yetkiniz bulunmuyor.');
    }

    return { event, decision };
  } catch (error) {
    if (error instanceof AppError) {
      throw error;
    }
    throw toAppError(error, 'AUTH_UNAVAILABLE', 'Etkinlik yetkisi doğrulanamadı.');
  }
}

export async function authorizeEventResourceRead(
  principal: AuthenticatedPrincipal,
  eventSlug: string,
  resourceId: string,
): Promise<{
  event: { id: string; slug: string; name: string; status: string };
  resource: EventResourceRecord;
  decision: AuthorizationDecision;
}> {
  try {
    if (!/^\d+$/.test(resourceId)) {
      throw new AppError('VALIDATION_ERROR', 'Geçerli bir kaynak kimliği gereklidir.');
    }

    const event = await findEventBySlugForAuth(eventSlug.trim());
    if (!event) {
      throw new AppError('NOT_FOUND', 'Etkinlik bulunamadı.');
    }

    const resource = await findEventResourceById(event.id, resourceId);
    if (!resource) {
      await insertAuditLog({
        actorUserId: principal.userId,
        action: 'event:read_resource',
        resourceType: 'event_resource_record',
        resourceId,
        eventId: event.id,
        outcome: 'denied',
        metadata: { reason: 'resource_not_found_in_event', eventSlug: event.slug },
      });
      throw new AppError('NOT_FOUND', 'Kaynak bulunamadı.');
    }

    const action: AuthorizationAction =
      resource.resourceType === 'member_private_note'
        ? 'event:read_private_resource'
        : 'event:read_workspace_resource';

    const decision = evaluateAuthorizationDecision({
      principal,
      action,
      eventId: event.id,
      resourceOwnerUserId: resource.ownerUserId,
    });

    await insertAuditLog({
      actorUserId: principal.userId,
      action,
      resourceType: resource.resourceType,
      resourceId: resource.id,
      eventId: event.id,
      outcome: decision.allowed ? 'allowed' : 'denied',
      metadata: {
        eventSlug: event.slug,
        reason: decision.reason,
        matchedRoles: decision.matchedRoles,
      },
    });

    if (!decision.allowed) {
      throw new AppError('FORBIDDEN', 'Bu kaynağa erişim yetkiniz bulunmuyor.');
    }

    return { event, resource, decision };
  } catch (error) {
    if (error instanceof AppError) {
      throw error;
    }
    throw toAppError(error, 'AUTH_UNAVAILABLE', 'Kaynak erişim yetkisi doğrulanamadı.');
  }
}

export async function authorizeGlobalAction(
  principal: AuthenticatedPrincipal,
  action: 'user:manage_account_status',
  targetResourceId: string,
): Promise<AuthorizationDecision> {
  try {
    const decision = evaluateAuthorizationDecision({
      principal,
      action,
    });

    await insertAuditLog({
      actorUserId: principal.userId,
      action,
      resourceType: 'user_account',
      resourceId: targetResourceId,
      eventId: null,
      outcome: decision.allowed ? 'allowed' : 'denied',
      metadata: {
        reason: decision.reason,
        matchedRoles: decision.matchedRoles,
      },
    });

    if (!decision.allowed) {
      throw new AppError('FORBIDDEN', 'Bu işlem için sistem yöneticisi yetkisi gereklidir.');
    }

    return decision;
  } catch (error) {
    if (error instanceof AppError) {
      throw error;
    }
    throw toAppError(error, 'AUTH_UNAVAILABLE', 'Global yetki doğrulanamadı.');
  }
}
