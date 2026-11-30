import { type NextFunction, type Request, type Response } from 'express';
import {
  type InitiateYouTubeOAuthInput,
  type YouTubeOAuthCallbackQuery,
  type YouTubeOAuthExchangeInput,
} from '@yt-studio/shared';
import { UnauthorizedError } from '../errors/app-error.js';
import { type AuthenticatedRequest } from '../middlewares/auth.middleware.js';
import { type ValidatedQueryRequest } from '../middlewares/validate.middleware.js';
import {
  youTubeOAuthService,
  type YouTubeOAuthService,
} from '../services/youtube-oauth.service.js';
import { sendCreated, sendSuccess } from '../utils/response.js';

export class YouTubeOAuthController {
  private readonly service: YouTubeOAuthService;

  constructor(service: YouTubeOAuthService = youTubeOAuthService) {
    this.service = service;
  }

  public initiateConnect = (req: Request, res: Response, next: NextFunction): void => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!authReq.authUser || !authReq.workspaceContext) {
        throw new UnauthorizedError('Authenticated workspace context required');
      }

      const body = (req.body ?? {}) as InitiateYouTubeOAuthInput;
      const result = this.service.initiateConnect(
        authReq.workspaceContext.workspaceId,
        authReq.authUser.id,
        body.redirectUri,
      );

      sendSuccess(res, result);
    } catch (err) {
      next(err);
    }
  };

  public callbackGet = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const query = (
        req as ValidatedQueryRequest<YouTubeOAuthCallbackQuery>
      ).validatedQuery ?? (req.query as YouTubeOAuthCallbackQuery);

      const result = await this.service.handleCallback({
        code: query.code,
        state: query.state,
        error: query.error,
        errorDescription: query.error_description,
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
      });

      sendCreated(res, result);
    } catch (err) {
      next(err);
    }
  };

  public callbackExchange = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!authReq.authUser || !authReq.workspaceContext) {
        throw new UnauthorizedError('Authenticated workspace context required');
      }

      const { code, state } = req.body as YouTubeOAuthExchangeInput;
      const result = await this.service.handleCallback({
        code,
        state,
        expectedWorkspaceId: authReq.workspaceContext.workspaceId,
        expectedUserId: authReq.authUser.id,
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
      });

      sendCreated(res, result);
    } catch (err) {
      next(err);
    }
  };
}

export const youTubeOAuthController = new YouTubeOAuthController();
