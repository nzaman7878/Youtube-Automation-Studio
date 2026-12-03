import { type NextFunction, type Request, type Response } from 'express';
import {
  type CreatePromptTemplateInput,
  type CreatePromptVersionInput,
  type ListPromptTemplatesQueryInput,
  type RenderPromptInput,
} from '@yt-studio/shared';
import { BadRequestError, UnauthorizedError } from '../errors/app-error.js';
import { type AuthenticatedRequest } from '../middlewares/auth.middleware.js';
import { type ValidatedQueryRequest } from '../middlewares/validate.middleware.js';
import {
  promptRegistryService,
  type PromptRegistryService,
} from '../services/prompt-registry.service.js';
import { sendCreated, sendSuccess } from '../utils/response.js';

function getWorkspaceContextId(req: Request): string {
  const authReq = req as AuthenticatedRequest;
  if (!authReq.workspaceContext) {
    throw new UnauthorizedError('Workspace context missing');
  }
  return authReq.workspaceContext.workspaceId;
}

function getRequiredParam(req: Request, key: string, label: string): string {
  const raw = req.params[key];
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    throw new BadRequestError(`${label} is required`);
  }
  return raw.trim();
}

function getAuditContext(req: Request) {
  const authReq = req as AuthenticatedRequest;
  return {
    actorUserId: authReq.authUser?.id,
    ipAddress: req.ip,
    userAgent: req.get('user-agent'),
  };
}

export class PromptController {
  private readonly service: PromptRegistryService;

  constructor(service: PromptRegistryService = promptRegistryService) {
    this.service = service;
  }

  public list = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const query =
        (req as ValidatedQueryRequest<ListPromptTemplatesQueryInput>).validatedQuery ?? {
          page: 1,
          limit: 20,
        };
      const result = await this.service.listPrompts(getWorkspaceContextId(req), query);
      sendSuccess(res, result.prompts, 200, { pagination: result.pagination });
    } catch (err) {
      next(err);
    }
  };

  public getOne = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const prompt = await this.service.getPrompt(
        getWorkspaceContextId(req),
        getRequiredParam(req, 'keyOrId', 'Prompt key or ID'),
      );
      sendSuccess(res, { prompt });
    } catch (err) {
      next(err);
    }
  };

  public create = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const prompt = await this.service.createPrompt(
        getWorkspaceContextId(req),
        req.body as CreatePromptTemplateInput,
        getAuditContext(req),
      );
      sendCreated(res, { prompt });
    } catch (err) {
      next(err);
    }
  };

  public seedDefaults = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const prompts = await this.service.seedDefaultPrompts(
        getWorkspaceContextId(req),
        getAuditContext(req),
      );
      sendCreated(res, { prompts });
    } catch (err) {
      next(err);
    }
  };

  public addVersion = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const prompt = await this.service.addVersion(
        getWorkspaceContextId(req),
        getRequiredParam(req, 'keyOrId', 'Prompt key or ID'),
        req.body as CreatePromptVersionInput,
        getAuditContext(req),
      );
      sendCreated(res, { prompt });
    } catch (err) {
      next(err);
    }
  };

  public activateVersion = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const rawVersion = getRequiredParam(req, 'version', 'Version');
      const version = Number.parseInt(rawVersion, 10);
      if (!Number.isInteger(version) || version <= 0 || String(version) !== rawVersion) {
        throw new BadRequestError('Version parameter must be a positive integer');
      }
      const prompt = await this.service.activateVersion(
        getWorkspaceContextId(req),
        getRequiredParam(req, 'keyOrId', 'Prompt key or ID'),
        version,
        getAuditContext(req),
      );
      sendSuccess(res, { prompt });
    } catch (err) {
      next(err);
    }
  };

  public render = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const rendered = await this.service.renderPrompt(
        getWorkspaceContextId(req),
        getRequiredParam(req, 'keyOrId', 'Prompt key or ID'),
        (req.body ?? {}) as RenderPromptInput,
      );
      sendSuccess(res, { rendered });
    } catch (err) {
      next(err);
    }
  };

  public remove = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const result = await this.service.deletePrompt(
        getWorkspaceContextId(req),
        getRequiredParam(req, 'keyOrId', 'Prompt key or ID'),
        getAuditContext(req),
      );
      sendSuccess(res, result);
    } catch (err) {
      next(err);
    }
  };
}

export const promptController = new PromptController();
