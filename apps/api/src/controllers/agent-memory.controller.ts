import { type NextFunction, type Request, type Response } from 'express';
import {
  type CreateAgentMemoryRequestInput,
  type ListAgentMemoriesQueryInput,
  type UpsertChannelBrandVoiceInput,
} from '@yt-studio/shared';
import { BadRequestError, UnauthorizedError } from '../errors/app-error.js';
import { type AuthenticatedRequest } from '../middlewares/auth.middleware.js';
import { type ValidatedQueryRequest } from '../middlewares/validate.middleware.js';
import {
  agentMemoryService,
  type AgentMemoryService,
} from '../services/agent-memory.service.js';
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

export class AgentMemoryController {
  private readonly service: AgentMemoryService;

  constructor(service: AgentMemoryService = agentMemoryService) {
    this.service = service;
  }

  public getBrandVoice = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const profile = await this.service.getChannelBrandVoice(
        getWorkspaceContextId(req),
        getRequiredParam(req, 'channelId', 'Channel ID'),
      );
      sendSuccess(res, { profile });
    } catch (err) {
      next(err);
    }
  };

  public upsertBrandVoice = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const profile = await this.service.upsertChannelBrandVoice(
        getWorkspaceContextId(req),
        getRequiredParam(req, 'channelId', 'Channel ID'),
        req.body as UpsertChannelBrandVoiceInput,
        getAuditContext(req),
      );
      sendSuccess(res, { profile });
    } catch (err) {
      next(err);
    }
  };

  public deleteBrandVoice = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      await this.service.deleteChannelBrandVoice(
        getWorkspaceContextId(req),
        getRequiredParam(req, 'channelId', 'Channel ID'),
        getAuditContext(req),
      );
      sendSuccess(res, { deleted: true });
    } catch (err) {
      next(err);
    }
  };

  public listMemories = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const query =
        (req as ValidatedQueryRequest<ListAgentMemoriesQueryInput>).validatedQuery ?? {
          page: 1,
          limit: 20,
        };
      const result = await this.service.listMemories(
        getWorkspaceContextId(req),
        query,
      );
      sendSuccess(res, result.memories, 200, {
        pagination: result.pagination,
      });
    } catch (err) {
      next(err);
    }
  };

  public createMemory = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const memory = await this.service.createMemory(
        getWorkspaceContextId(req),
        req.body as CreateAgentMemoryRequestInput,
        getAuditContext(req),
      );
      sendCreated(res, { memory });
    } catch (err) {
      next(err);
    }
  };

  public deleteMemory = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      await this.service.deleteMemory(
        getWorkspaceContextId(req),
        getRequiredParam(req, 'memoryId', 'Memory ID'),
        getAuditContext(req),
      );
      sendSuccess(res, { deleted: true });
    } catch (err) {
      next(err);
    }
  };
}

export const agentMemoryController = new AgentMemoryController();
