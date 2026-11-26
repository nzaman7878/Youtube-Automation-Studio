import { type Request, type Response, type NextFunction } from 'express';
import {
  type AcceptInvitationInput,
  type CreateWorkspaceInput,
  type InviteMemberInput,
  type UpdateMemberRoleInput,
  type UpdateWorkspaceInput,
} from '@yt-studio/shared';
import { BadRequestError, UnauthorizedError } from '../errors/app-error.js';
import { type AuthenticatedRequest } from '../middlewares/auth.middleware.js';
import { workspaceService, type WorkspaceService } from '../services/workspace.service.js';
import { sendCreated, sendSuccess } from '../utils/response.js';

function getRequiredParam(req: Request, key: string, message: string): string {
  const raw = req.params[key];
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    throw new BadRequestError(message);
  }
  return raw;
}

export class WorkspaceController {
  private readonly service: WorkspaceService;

  constructor(service: WorkspaceService = workspaceService) {
    this.service = service;
  }

  public create = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!authReq.authUser) throw new UnauthorizedError();

      const workspace = await this.service.createWorkspace(
        authReq.authUser.id,
        req.body as CreateWorkspaceInput,
        {
          actorUserId: authReq.authUser.id,
          ipAddress: req.ip,
          userAgent: req.get('user-agent'),
        },
      );
      sendCreated(res, { workspace });
    } catch (err) {
      next(err);
    }
  };

  public listMine = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!authReq.authUser) throw new UnauthorizedError();

      const workspaces = await this.service.listUserWorkspaces(authReq.authUser.id);
      sendSuccess(res, { workspaces });
    } catch (err) {
      next(err);
    }
  };

  public getOne = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const workspaceId = getRequiredParam(req, 'workspaceId', 'Workspace ID is required');

      const workspace = await this.service.getWorkspace(workspaceId);
      sendSuccess(res, { workspace });
    } catch (err) {
      next(err);
    }
  };

  public update = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const authReq = req as AuthenticatedRequest;
      const workspaceId = getRequiredParam(req, 'workspaceId', 'Workspace ID is required');

      const workspace = await this.service.updateWorkspace(
        workspaceId,
        req.body as UpdateWorkspaceInput,
        {
          actorUserId: authReq.authUser?.id,
          ipAddress: req.ip,
          userAgent: req.get('user-agent'),
        },
      );
      sendSuccess(res, { workspace });
    } catch (err) {
      next(err);
    }
  };

  public remove = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const authReq = req as AuthenticatedRequest;
      const workspaceId = getRequiredParam(req, 'workspaceId', 'Workspace ID is required');

      await this.service.deleteWorkspace(workspaceId, {
        actorUserId: authReq.authUser?.id,
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
      });
      sendSuccess(res, { deleted: true });
    } catch (err) {
      next(err);
    }
  };

  public inviteMember = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!authReq.authUser || !authReq.workspaceContext) throw new UnauthorizedError();

      const invitation = await this.service.inviteMember(
        authReq.workspaceContext.workspaceId,
        authReq.authUser.id,
        authReq.workspaceContext.role,
        req.body as InviteMemberInput,
      );
      sendCreated(res, { invitation });
    } catch (err) {
      next(err);
    }
  };

  public listInvitations = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!authReq.workspaceContext) throw new UnauthorizedError();

      const invitations = await this.service.listPendingInvitations(
        authReq.workspaceContext.workspaceId,
      );
      sendSuccess(res, { invitations });
    } catch (err) {
      next(err);
    }
  };

  public revokeInvitation = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!authReq.workspaceContext) throw new UnauthorizedError();
      const invitationId = getRequiredParam(req, 'invitationId', 'Invitation ID is required');

      await this.service.revokeInvitation(authReq.workspaceContext.workspaceId, invitationId);
      sendSuccess(res, { revoked: true });
    } catch (err) {
      next(err);
    }
  };

  public acceptInvitation = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!authReq.authUser) throw new UnauthorizedError();

      const { token } = req.body as AcceptInvitationInput;
      const workspace = await this.service.acceptInvitation(
        authReq.authUser.id,
        authReq.authUser.email,
        token,
      );
      sendSuccess(res, { workspace });
    } catch (err) {
      next(err);
    }
  };

  public updateMemberRole = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!authReq.workspaceContext) throw new UnauthorizedError();
      const memberUserId = getRequiredParam(req, 'memberUserId', 'Member user ID is required');

      const { role } = req.body as UpdateMemberRoleInput;
      const workspace = await this.service.updateMemberRole(
        authReq.workspaceContext.workspaceId,
        authReq.workspaceContext.role,
        memberUserId,
        role,
      );
      sendSuccess(res, { workspace });
    } catch (err) {
      next(err);
    }
  };

  public removeMember = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!authReq.workspaceContext) throw new UnauthorizedError();
      const memberUserId = getRequiredParam(req, 'memberUserId', 'Member user ID is required');

      const workspace = await this.service.removeMember(
        authReq.workspaceContext.workspaceId,
        authReq.workspaceContext.role,
        memberUserId,
      );
      sendSuccess(res, { workspace });
    } catch (err) {
      next(err);
    }
  };
}

export const workspaceController = new WorkspaceController();
