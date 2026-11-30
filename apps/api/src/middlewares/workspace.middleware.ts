import { type Request, type Response, type NextFunction } from 'express';
import { BadRequestError, ForbiddenError, NotFoundError, UnauthorizedError } from '../errors/app-error.js';
import { type AuthenticatedRequest } from './auth.middleware.js';
import { workspaceRepository, type IWorkspaceRepository } from '../repositories/workspace.repository.js';

/**
 * Resolves workspace membership for `:workspaceId` (or `x-workspace-id` header)
 * and populates `req.workspaceContext` so downstream RBAC middlewares enforce the
 * user's exact workspace role.
 */
export function createRequireWorkspaceMember(
  workspaceRepo: IWorkspaceRepository = workspaceRepository,
) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!authReq.authUser) {
        throw new UnauthorizedError('Authentication required');
      }

      const paramId = req.params['workspaceId'];
      const headerId = req.headers['x-workspace-id'];
      const bodyId =
        req.body && typeof req.body === 'object'
          ? (req.body as Record<string, unknown>)['workspaceId']
          : undefined;
      const workspaceId =
        typeof paramId === 'string' && paramId.trim()
          ? paramId.trim()
          : typeof headerId === 'string' && headerId.trim()
            ? headerId.trim()
            : typeof bodyId === 'string' && bodyId.trim()
              ? bodyId.trim()
              : '';

      if (!workspaceId) {
        throw new BadRequestError('Workspace ID is required');
      }

      const workspace = await workspaceRepo.findById(workspaceId);
      if (!workspace) {
        throw new NotFoundError('Workspace not found');
      }

      const member = workspace.members.find((m) => m.userId === authReq.authUser?.id);
      if (!member) {
        throw new ForbiddenError('You do not have access to this workspace');
      }

      authReq.workspaceContext = {
        workspaceId,
        role: member.role,
      };

      next();
    } catch (err) {
      next(err);
    }
  };
}

export const requireWorkspaceMember = createRequireWorkspaceMember();
