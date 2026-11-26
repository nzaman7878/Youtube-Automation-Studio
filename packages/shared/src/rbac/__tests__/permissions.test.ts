import { describe, it, expect } from 'vitest';
import { UserRole } from '../../schemas/user.schema.js';
import {
  Permission,
  ROLE_PERMISSIONS,
  canAssignRole,
  hasAllPermissions,
  hasAnyPermission,
  hasMinimumRole,
  hasPermission,
} from '../permissions.js';

describe('Phase 20: Shared RBAC Role & Permission Matrix', () => {
  it('enforces exact hierarchical permissions for VIEWER, EDITOR, ADMIN, and OWNER', () => {
    // VIEWER: strictly read-only
    expect(hasPermission(UserRole.VIEWER, Permission.ANALYTICS_READ)).toBe(true);
    expect(hasPermission(UserRole.VIEWER, Permission.AUDIT_READ)).toBe(true);
    expect(hasPermission(UserRole.VIEWER, Permission.VIDEO_WRITE)).toBe(false);
    expect(hasPermission(UserRole.VIEWER, Permission.COMMENT_MODERATE)).toBe(false);
    expect(hasPermission(UserRole.VIEWER, Permission.CHANNEL_CONNECT)).toBe(false);

    // EDITOR: content creation, publishing, comment moderation; no infra/member/billing
    expect(hasPermission(UserRole.EDITOR, Permission.VIDEO_WRITE)).toBe(true);
    expect(hasPermission(UserRole.EDITOR, Permission.VIDEO_PUBLISH)).toBe(true);
    expect(hasPermission(UserRole.EDITOR, Permission.COMMENT_MODERATE)).toBe(true);
    expect(hasPermission(UserRole.EDITOR, Permission.CHANNEL_CONNECT)).toBe(false);
    expect(hasPermission(UserRole.EDITOR, Permission.MEMBER_MANAGE)).toBe(false);
    expect(hasPermission(UserRole.EDITOR, Permission.WORKFLOW_MANAGE)).toBe(false);

    // ADMIN: channels, workflows, members; no billing or workspace deletion
    expect(hasPermission(UserRole.ADMIN, Permission.CHANNEL_CONNECT)).toBe(true);
    expect(hasPermission(UserRole.ADMIN, Permission.MEMBER_MANAGE)).toBe(true);
    expect(hasPermission(UserRole.ADMIN, Permission.WORKFLOW_MANAGE)).toBe(true);
    expect(hasPermission(UserRole.ADMIN, Permission.WORKSPACE_BILLING)).toBe(false);
    expect(hasPermission(UserRole.ADMIN, Permission.WORKSPACE_DELETE)).toBe(false);

    // OWNER: all permissions
    for (const perm of Object.values(Permission)) {
      expect(hasPermission(UserRole.OWNER, perm)).toBe(true);
    }
    expect(ROLE_PERMISSIONS[UserRole.OWNER]).toHaveLength(Object.values(Permission).length);
  });

  it('evaluates hasAnyPermission, hasAllPermissions, and hasMinimumRole accurately', () => {
    expect(
      hasAllPermissions(UserRole.EDITOR, [Permission.VIDEO_READ, Permission.VIDEO_WRITE]),
    ).toBe(true);
    expect(
      hasAllPermissions(UserRole.EDITOR, [Permission.VIDEO_WRITE, Permission.CHANNEL_CONNECT]),
    ).toBe(false);
    expect(
      hasAnyPermission(UserRole.VIEWER, [Permission.VIDEO_WRITE, Permission.ANALYTICS_READ]),
    ).toBe(true);

    expect(hasMinimumRole(UserRole.OWNER, UserRole.ADMIN)).toBe(true);
    expect(hasMinimumRole(UserRole.ADMIN, UserRole.EDITOR)).toBe(true);
    expect(hasMinimumRole(UserRole.EDITOR, UserRole.ADMIN)).toBe(false);
    expect(hasMinimumRole(UserRole.VIEWER, UserRole.EDITOR)).toBe(false);
  });

  it('prevents privilege escalation in role assignment checks', () => {
    expect(canAssignRole(UserRole.OWNER, UserRole.OWNER)).toBe(true);
    expect(canAssignRole(UserRole.OWNER, UserRole.ADMIN)).toBe(true);
    expect(canAssignRole(UserRole.ADMIN, UserRole.EDITOR)).toBe(true);
    expect(canAssignRole(UserRole.ADMIN, UserRole.ADMIN)).toBe(true);
    expect(canAssignRole(UserRole.ADMIN, UserRole.OWNER)).toBe(false);
    expect(canAssignRole(UserRole.EDITOR, UserRole.VIEWER)).toBe(false);
    expect(canAssignRole(UserRole.VIEWER, UserRole.VIEWER)).toBe(false);
  });
});
