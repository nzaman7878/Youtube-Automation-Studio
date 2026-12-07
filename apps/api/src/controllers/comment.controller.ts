import { type NextFunction, type Request, type Response } from 'express';
import {
  type CreateOrIngestCommentInput,
  type ListCommentsQueryInput,
  type ModerateCommentInput,
  type SaveCommentReplyInput,
} from '@yt-studio/shared';
import { BadRequestError, UnauthorizedError } from '../errors/app-error.js';
import { type AuthenticatedRequest } from '../middlewares/auth.middleware.js';
import { type ValidatedQueryRequest } from '../middlewares/validate.middleware.js';
import { commentService, type CommentService } from '../services/comment.service.js';
import { sendCreated, sendSuccess } from '../utils/response.js';

function getRequiredCommentId(req: Request): string {
  const raw = req.params['commentId'];
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    throw new BadRequestError('Comment ID is required');
  }
  return raw.trim();
}

export class CommentController {
  private readonly service: CommentService;

  constructor(service: CommentService = commentService) {
    this.service = service;
  }

  public list = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!authReq.workspaceContext) {
        throw new UnauthorizedError('Workspace context missing');
      }

      const query =
        (req as ValidatedQueryRequest<ListCommentsQueryInput>).validatedQuery ?? {
          page: 1,
          limit: 24,
        };
      const result = await this.service.listComments(
        authReq.workspaceContext.workspaceId,
        query,
      );
      sendSuccess(res, result);
    } catch (err) {
      next(err);
    }
  };

  public ingest = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!authReq.workspaceContext) {
        throw new UnauthorizedError('Workspace context missing');
      }

      const result = await this.service.ingestComment(
        authReq.workspaceContext.workspaceId,
        req.body as CreateOrIngestCommentInput,
        {
          actorUserId: authReq.authUser?.id,
          ipAddress: req.ip,
          userAgent: req.get('user-agent'),
        },
      );
      sendCreated(res, result);
    } catch (err) {
      next(err);
    }
  };

  public moderate = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!authReq.workspaceContext) {
        throw new UnauthorizedError('Workspace context missing');
      }

      const result = await this.service.moderateComment(
        authReq.workspaceContext.workspaceId,
        getRequiredCommentId(req),
        req.body as ModerateCommentInput,
        {
          actorUserId: authReq.authUser?.id,
          ipAddress: req.ip,
          userAgent: req.get('user-agent'),
        },
      );
      sendSuccess(res, result);
    } catch (err) {
      next(err);
    }
  };

  public reply = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!authReq.workspaceContext) {
        throw new UnauthorizedError('Workspace context missing');
      }

      const result = await this.service.saveOrPublishReply(
        authReq.workspaceContext.workspaceId,
        getRequiredCommentId(req),
        req.body as SaveCommentReplyInput,
        {
          actorUserId: authReq.authUser?.id,
          ipAddress: req.ip,
          userAgent: req.get('user-agent'),
        },
      );
      sendSuccess(res, result);
    } catch (err) {
      next(err);
    }
  };
}

export const commentController = new CommentController();
