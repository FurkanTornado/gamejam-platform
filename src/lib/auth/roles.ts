export const GLOBAL_ROLE_CODES = ['system_admin'] as const;
export type GlobalRoleCode = (typeof GLOBAL_ROLE_CODES)[number];

export const EVENT_ROLE_CODES = [
  'organizer',
  'instructor',
  'assistant',
  'jury',
  'participant',
  'applicant',
] as const;
export type EventRoleCode = (typeof EVENT_ROLE_CODES)[number];

export const PUBLIC_ROLE_CODES = ['visitor'] as const;
export type PublicRoleCode = (typeof PUBLIC_ROLE_CODES)[number];

export const ALL_ROLE_CODES = [
  ...GLOBAL_ROLE_CODES,
  ...EVENT_ROLE_CODES,
  ...PUBLIC_ROLE_CODES,
] as const;
export type RoleCode = (typeof ALL_ROLE_CODES)[number];

export type RoleScopeType = 'global' | 'event' | 'public';

export type RoleDefinition = {
  code: RoleCode;
  displayName: string;
  scopeType: RoleScopeType;
  /**
   * Verified against Game_Jam_Donem_Projesi.pdf p.1 §01 via coordinator verification
   * and user approval (Furkan, 2026-12-12 20:01 TRT; migration 0004).
   */
  pdfNameVerified: true;
};

export const APP_ROLES: readonly RoleDefinition[] = [
  { code: 'system_admin', displayName: 'Sistem Yöneticisi', scopeType: 'global', pdfNameVerified: true },
  { code: 'organizer', displayName: 'Organizatör', scopeType: 'event', pdfNameVerified: true },
  { code: 'instructor', displayName: 'Eğitmen', scopeType: 'event', pdfNameVerified: true },
  { code: 'assistant', displayName: 'Yardımcı Eğitmen', scopeType: 'event', pdfNameVerified: true },
  { code: 'jury', displayName: 'Jüri', scopeType: 'event', pdfNameVerified: true },
  { code: 'participant', displayName: 'Katılımcı', scopeType: 'event', pdfNameVerified: true },
  { code: 'applicant', displayName: 'Başvuru Sahibi', scopeType: 'event', pdfNameVerified: true },
  { code: 'visitor', displayName: 'Ziyaretçi', scopeType: 'public', pdfNameVerified: true },
] as const;

export function isEventRoleCode(value: string): value is EventRoleCode {
  return (EVENT_ROLE_CODES as readonly string[]).includes(value);
}

export function isGlobalRoleCode(value: string): value is GlobalRoleCode {
  return (GLOBAL_ROLE_CODES as readonly string[]).includes(value);
}

export type AccountStatus = 'active' | 'inactive' | 'pending_activation';

export type EventMembership = {
  id: string;
  eventId: string;
  eventSlug: string;
  eventName: string;
  roleCode: EventRoleCode;
  status: 'active' | 'revoked';
};

export type AuthenticatedPrincipal = {
  userId: string;
  email: string;
  name: string;
  displayName: string;
  accountStatus: AccountStatus;
  sessionId: string;
  globalRoles: GlobalRoleCode[];
  eventMemberships: EventMembership[];
};

export type EventResourceType = 'event_workspace_note' | 'member_private_note';

export type EventResourceRecord = {
  id: string;
  eventId: string;
  ownerUserId: string;
  resourceType: EventResourceType;
  title: string;
  createdAt: string;
};

export type AuditOutcome = 'allowed' | 'denied' | 'succeeded' | 'failed';

export type AuditLogRecord = {
  id: string;
  actorUserId: string | null;
  action: string;
  resourceType: string;
  resourceId: string;
  eventId: string | null;
  outcome: AuditOutcome;
  metadata: Record<string, unknown>;
  createdAt: string;
};

export type AuthorizationAction =
  | 'event:view_workspace'
  | 'event:manage_settings'
  | 'event:manage_members'
  | 'event:view_audit_logs'
  | 'event:read_workspace_resource'
  | 'event:read_private_resource'
  | 'event:manage_resource'
  | 'user:manage_account_status';

export type PermissionRule = {
  action: AuthorizationAction;
  allowedGlobalRoles: readonly GlobalRoleCode[];
  allowedEventRoles: readonly EventRoleCode[];
  allowResourceOwner: boolean;
  requiresActiveEventMembershipForOwner: boolean;
};

export const PERMISSION_MATRIX: Record<AuthorizationAction, PermissionRule> = {
  'event:view_workspace': {
    action: 'event:view_workspace',
    allowedGlobalRoles: ['system_admin'],
    allowedEventRoles: ['organizer', 'instructor', 'assistant', 'jury', 'participant', 'applicant'],
    allowResourceOwner: false,
    requiresActiveEventMembershipForOwner: false,
  },
  'event:manage_settings': {
    action: 'event:manage_settings',
    allowedGlobalRoles: ['system_admin'],
    allowedEventRoles: ['organizer'],
    allowResourceOwner: false,
    requiresActiveEventMembershipForOwner: false,
  },
  'event:manage_members': {
    action: 'event:manage_members',
    allowedGlobalRoles: ['system_admin'],
    allowedEventRoles: ['organizer'],
    allowResourceOwner: false,
    requiresActiveEventMembershipForOwner: false,
  },
  'event:view_audit_logs': {
    action: 'event:view_audit_logs',
    allowedGlobalRoles: ['system_admin'],
    allowedEventRoles: ['organizer'],
    allowResourceOwner: false,
    requiresActiveEventMembershipForOwner: false,
  },
  'event:read_workspace_resource': {
    action: 'event:read_workspace_resource',
    allowedGlobalRoles: ['system_admin'],
    allowedEventRoles: ['organizer', 'instructor', 'assistant', 'jury', 'participant'],
    allowResourceOwner: true,
    requiresActiveEventMembershipForOwner: true,
  },
  'event:read_private_resource': {
    action: 'event:read_private_resource',
    allowedGlobalRoles: ['system_admin'],
    allowedEventRoles: ['organizer'],
    allowResourceOwner: true,
    requiresActiveEventMembershipForOwner: true,
  },
  'event:manage_resource': {
    action: 'event:manage_resource',
    allowedGlobalRoles: ['system_admin'],
    allowedEventRoles: ['organizer'],
    allowResourceOwner: true,
    requiresActiveEventMembershipForOwner: true,
  },
  'user:manage_account_status': {
    action: 'user:manage_account_status',
    allowedGlobalRoles: ['system_admin'],
    allowedEventRoles: [],
    allowResourceOwner: false,
    requiresActiveEventMembershipForOwner: false,
  },
};

export type AuthorizationDecision = {
  allowed: boolean;
  reason: string;
  matchedRoles: RoleCode[];
};

export function evaluateAuthorizationDecision(input: {
  principal: AuthenticatedPrincipal;
  action: AuthorizationAction;
  eventId?: string;
  resourceOwnerUserId?: string;
}): AuthorizationDecision {
  const { principal, action, eventId, resourceOwnerUserId } = input;
  if (principal.accountStatus !== 'active') {
    return {
      allowed: false,
      reason: 'account_inactive',
      matchedRoles: [],
    };
  }

  const rule = PERMISSION_MATRIX[action];

  const matchedGlobalRoles = principal.globalRoles.filter((role) =>
    rule.allowedGlobalRoles.includes(role),
  );
  if (matchedGlobalRoles.length > 0) {
    return {
      allowed: true,
      reason: 'global_role_match',
      matchedRoles: matchedGlobalRoles,
    };
  }

  if (eventId !== undefined) {
    const activeRolesForEvent = principal.eventMemberships
      .filter((membership) => membership.status === 'active' && membership.eventId === eventId)
      .map((membership) => membership.roleCode);

    const matchedEventRoles = activeRolesForEvent.filter((role) =>
      rule.allowedEventRoles.includes(role),
    );
    if (matchedEventRoles.length > 0) {
      return {
        allowed: true,
        reason: 'event_role_match',
        matchedRoles: matchedEventRoles,
      };
    }

    if (
      rule.allowResourceOwner &&
      resourceOwnerUserId !== undefined &&
      resourceOwnerUserId === principal.userId
    ) {
      const hasMembership = activeRolesForEvent.length > 0;
      if (!rule.requiresActiveEventMembershipForOwner || hasMembership) {
        return {
          allowed: true,
          reason: 'resource_owner_match',
          matchedRoles: activeRolesForEvent,
        };
      }
    }

    return {
      allowed: false,
      reason: activeRolesForEvent.length === 0 ? 'not_event_member' : 'insufficient_event_role',
      matchedRoles: [],
    };
  }

  return {
    allowed: false,
    reason: 'insufficient_global_role',
    matchedRoles: [],
  };
}
