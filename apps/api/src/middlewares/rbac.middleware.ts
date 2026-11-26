import { type Request, type Response, type NextFunction } from 'express';
import {
  type Permission,
  type UserRole,
  hasAllPermissions,
  hasMinimumRole,
} from '@yt-studio/shared';
import { ForbiddenError, UnauthorizedError } from '../errors/app-error.js';
import { type AuthenticatedRequest } from './auth.middleware.js';

/**
 * Resolves the effective RBAC role for the request.
 * Workspace-scoped membership role takes precedence when a workspace context is attached.
 */
export function resolveEffectiveRole(req: Request): UserRole | null {
  const authReq = req as AuthenticatedRequest;
  if (!authReq.authUser) {
    return null;
  }
  return authReq.workspaceContext?.role ?? authReq.authUser.role;
}

/**
 * Restricts route access to users matching one of the explicitly allowed roles.
 */
export function requireRole(...allowedRoles: UserRole[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const role = resolveEffectiveRole(req);
    if (!role) {
      next(new UnauthorizedError('Authentication required'));
      return;
    }

    if (!allowedRoles.includes(role)) {
      next(new ForbiddenError(`Role '${role}' is not permitted to perform this action`));
      return;
    }

    next();
  };
}

/**
 * Restricts route access to users meeting or exceeding the minimum hierarchical role.
 */
export function requireMinimumRole(minimumRole: UserRole) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const role = resolveEffectiveRole(req);
    if (!role) {
      next(new UnauthorizedError('Authentication required'));
      return;
    }

    if (!hasMinimumRole(role, minimumRole)) {
      next(new ForbiddenError(`Requires at least '${minimumRole}' role`));
      return;
    }

    next();
  };
}

/**
 * Restricts route access to users whose effective role grants all specified permissions.
 */
export function requirePermission(...requiredPermissions: Permission[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const role = resolveEffectiveRole(req);
    if (!role) {
      next(new UnauthorizedError('Authentication required'));
      return;
    }

    if (!hasAllPermissions(role, requiredPermissions)) {
      next(
        new ForbiddenError(
          `Missing required permission(s): ${requiredPermissions.join(', ')}`,
        ),
      );
      return;
    }

    next();
  };
}
