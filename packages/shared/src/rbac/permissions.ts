import { UserRole } from '../schemas/user.schema.js';

export enum Permission {
  WORKSPACE_BILLING = 'workspace:billing',
  WORKSPACE_DELETE = 'workspace:delete',
  WORKSPACE_UPDATE = 'workspace:update',
  WORKSPACE_READ = 'workspace:read',
  MEMBER_MANAGE = 'member:manage',
  CHANNEL_CONNECT = 'channel:connect',
  CHANNEL_READ = 'channel:read',
  WORKFLOW_MANAGE = 'workflow:manage',
  WORKFLOW_READ = 'workflow:read',
  VIDEO_WRITE = 'video:write',
  VIDEO_PUBLISH = 'video:publish',
  VIDEO_READ = 'video:read',
  COMMENT_MODERATE = 'comment:moderate',
  COMMENT_READ = 'comment:read',
  ANALYTICS_READ = 'analytics:read',
  AUDIT_READ = 'audit:read',
}

export const ROLE_HIERARCHY: Readonly<Record<UserRole, number>> = {
  [UserRole.VIEWER]: 1,
  [UserRole.EDITOR]: 2,
  [UserRole.ADMIN]: 3,
  [UserRole.OWNER]: 4,
};

const VIEWER_PERMISSIONS: readonly Permission[] = [
  Permission.WORKSPACE_READ,
  Permission.CHANNEL_READ,
  Permission.WORKFLOW_READ,
  Permission.VIDEO_READ,
  Permission.COMMENT_READ,
  Permission.ANALYTICS_READ,
  Permission.AUDIT_READ,
];

const EDITOR_PERMISSIONS: readonly Permission[] = [
  ...VIEWER_PERMISSIONS,
  Permission.VIDEO_WRITE,
  Permission.VIDEO_PUBLISH,
  Permission.COMMENT_MODERATE,
];

const ADMIN_PERMISSIONS: readonly Permission[] = [
  ...EDITOR_PERMISSIONS,
  Permission.WORKSPACE_UPDATE,
  Permission.MEMBER_MANAGE,
  Permission.CHANNEL_CONNECT,
  Permission.WORKFLOW_MANAGE,
];

const OWNER_PERMISSIONS: readonly Permission[] = [
  ...ADMIN_PERMISSIONS,
  Permission.WORKSPACE_BILLING,
  Permission.WORKSPACE_DELETE,
];

export const ROLE_PERMISSIONS: Readonly<Record<UserRole, readonly Permission[]>> = {
  [UserRole.VIEWER]: VIEWER_PERMISSIONS,
  [UserRole.EDITOR]: EDITOR_PERMISSIONS,
  [UserRole.ADMIN]: ADMIN_PERMISSIONS,
  [UserRole.OWNER]: OWNER_PERMISSIONS,
};

export function hasPermission(role: UserRole, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].includes(permission);
}

export function hasAnyPermission(role: UserRole, permissions: readonly Permission[]): boolean {
  const granted = ROLE_PERMISSIONS[role];
  return permissions.some((permission) => granted.includes(permission));
}

export function hasAllPermissions(role: UserRole, permissions: readonly Permission[]): boolean {
  const granted = ROLE_PERMISSIONS[role];
  return permissions.every((permission) => granted.includes(permission));
}

export function hasMinimumRole(role: UserRole, minimumRole: UserRole): boolean {
  return ROLE_HIERARCHY[role] >= ROLE_HIERARCHY[minimumRole];
}

/**
 * Only an OWNER can assign or modify OWNER privileges.
 * An ADMIN can assign ADMIN, EDITOR, or VIEWER roles, but never elevate to OWNER.
 */
export function canAssignRole(actorRole: UserRole, targetRole: UserRole): boolean {
  if (actorRole === UserRole.OWNER) {
    return true;
  }
  if (actorRole === UserRole.ADMIN) {
    return targetRole !== UserRole.OWNER;
  }
  return false;
}
