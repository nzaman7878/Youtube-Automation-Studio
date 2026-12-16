import { type NextFunction, type Request, type Response } from 'express';
import {
  type GetChannelAnalyticsOverviewQueryInput,
  type ListVideosQueryInput,
  type PatchVideoMetadataInput,
  type ScheduleVideoPublishInput,
} from '@yt-studio/shared';
import { BadRequestError, UnauthorizedError } from '../errors/app-error.js';
import { type ApiKeyAuthenticatedRequest } from '../middlewares/api-key.middleware.js';
import { type ValidatedQueryRequest } from '../middlewares/validate.middleware.js';
import { type IChannelDocument } from '../models/channel.model.js';
import {
  channelRepository,
  type IChannelRepository,
} from '../repositories/channel.repository.js';
import {
  videoRepository,
  type IVideoRepository,
} from '../repositories/video.repository.js';
import {
  workspaceRepository,
  type IWorkspaceRepository,
} from '../repositories/workspace.repository.js';
import {
  analyticsService,
  AnalyticsService,
} from '../services/analytics.service.js';
import {
  videoMetadataService,
  VideoMetadataService,
} from '../services/video-metadata.service.js';
import {
  videoPublishService,
  VideoPublishService,
} from '../services/video-publish.service.js';
import { buildPublicApiOpenApiSpec } from '../utils/public-openapi.js';
import { sendSuccess } from '../utils/response.js';

function sanitizeChannel(doc: IChannelDocument): Record<string, unknown> {
  return {
    id: String(doc._id),
    workspaceId: doc.workspaceId,
    youtubeChannelId: doc.youtubeChannelId,
    metadata: doc.metadata,
    quotaBudget: doc.quotaBudget,
    syncStatus: doc.syncStatus,
    lastSyncedAt: doc.lastSyncedAt,
    isActive: doc.isActive,
    isDefault: doc.isDefault,
  };
}

export class PublicApiController {
  private readonly workspaceRepo: IWorkspaceRepository;
  private readonly channelRepo: IChannelRepository;
  private readonly videoRepo: IVideoRepository;
  private readonly analyticsSvc: AnalyticsService;
  private readonly metadataSvc: VideoMetadataService;
  private readonly publishSvc: VideoPublishService;

  constructor(deps?: {
    workspaceRepo?: IWorkspaceRepository;
    channelRepo?: IChannelRepository;
    videoRepo?: IVideoRepository;
    analyticsSvc?: AnalyticsService;
    metadataSvc?: VideoMetadataService;
    publishSvc?: VideoPublishService;
  }) {
    this.workspaceRepo = deps?.workspaceRepo ?? workspaceRepository;
    this.channelRepo = deps?.channelRepo ?? channelRepository;
    this.videoRepo = deps?.videoRepo ?? videoRepository;
    this.analyticsSvc =
      deps?.analyticsSvc ??
      (deps?.workspaceRepo || deps?.channelRepo || deps?.videoRepo
        ? new AnalyticsService({
            workspaceRepo: this.workspaceRepo,
            channelRepo: this.channelRepo,
            videoRepo: this.videoRepo,
          })
        : analyticsService);
    this.metadataSvc =
      deps?.metadataSvc ??
      (deps?.channelRepo || deps?.videoRepo
        ? new VideoMetadataService({
            channelRepo: this.channelRepo,
            videoRepo: this.videoRepo,
          })
        : videoMetadataService);
    this.publishSvc =
      deps?.publishSvc ??
      (deps?.videoRepo
        ? new VideoPublishService({ videoRepo: this.videoRepo })
        : videoPublishService);
  }

  public getOpenApiSpec = (_req: Request, res: Response): void => {
    res.status(200).json(buildPublicApiOpenApiSpec('/api/v1'));
  };

  public getPublicDocs = (req: Request, res: Response): void => {
    const spec = buildPublicApiOpenApiSpec('/api/v1');
    const wantsJson =
      req.query['format'] === 'json' ||
      req.headers.accept?.includes('application/json');

    if (wantsJson) {
      sendSuccess(res, spec);
      return;
    }

    const html = `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>YT Automation Studio — Public REST API Docs</title>
    <style>
      body { font-family: system-ui, sans-serif; background: #07090e; color: #f8fafc; margin: 2rem; line-height: 1.6; }
      code { background: #131824; padding: 0.15rem 0.4rem; border-radius: 4px; color: #00f2fe; }
      a { color: #00f2fe; }
    </style>
  </head>
  <body>
    <h1>YT Automation Studio — Public REST API v1</h1>
    <p>Authenticate requests with <code>Authorization: Bearer ytk_live_...</code> or <code>x-api-key: ytk_live_...</code>.</p>
    <p>Machine-readable OpenAPI 3.0.3 schema: <a href="/api/v1/public/openapi.json">/api/v1/public/openapi.json</a></p>
    <ul>
      <li><code>GET /api/v1/public/me</code> — API key identity &amp; granted scopes</li>
      <li><code>GET /api/v1/public/channels</code> — Connected workspace channels</li>
      <li><code>GET /api/v1/public/videos</code> — Paginated workspace video pipeline</li>
      <li><code>PATCH /api/v1/public/videos/:videoId/metadata</code> — Update video metadata</li>
      <li><code>POST /api/v1/public/videos/:videoId/schedule</code> — Schedule publish timestamp</li>
      <li><code>GET /api/v1/public/analytics/channel</code> — Channel overview analytics</li>
      <li><code>POST /api/v1/mcp/auth/verify</code> — Verify key context for MCP sessions</li>
    </ul>
  </body>
</html>`;
    res.status(200).type('text/html; charset=utf-8').send(html);
  };

  public verifyMcpKey = (
    req: Request,
    res: Response,
    next: NextFunction,
  ): void => {
    try {
      const apiReq = req as ApiKeyAuthenticatedRequest;
      if (!apiReq.apiKeyContext) {
        throw new UnauthorizedError('API key authentication required');
      }
      sendSuccess(res, apiReq.apiKeyContext);
    } catch (err) {
      next(err);
    }
  };

  public getKeyIdentity = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const apiReq = req as ApiKeyAuthenticatedRequest;
      if (!apiReq.apiKeyContext) {
        throw new UnauthorizedError('API key authentication required');
      }
      const workspace = await this.workspaceRepo.findById(
        apiReq.apiKeyContext.workspaceId,
      );
      sendSuccess(res, {
        ...apiReq.apiKeyContext,
        workspaceName: workspace?.name,
        tier: workspace?.tier,
      });
    } catch (err) {
      next(err);
    }
  };

  public listChannels = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const apiReq = req as ApiKeyAuthenticatedRequest;
      if (!apiReq.apiKeyContext) {
        throw new UnauthorizedError('API key authentication required');
      }
      const channels = await this.channelRepo.listByWorkspace(
        apiReq.apiKeyContext.workspaceId,
      );
      const active = channels.filter((c) => !c.isDeleted && c.isActive);
      sendSuccess(res, {
        channels: active.map(sanitizeChannel),
        total: active.length,
      });
    } catch (err) {
      next(err);
    }
  };

  public listVideos = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const apiReq = req as ApiKeyAuthenticatedRequest;
      if (!apiReq.apiKeyContext) {
        throw new UnauthorizedError('API key authentication required');
      }
      const query =
        (req as ValidatedQueryRequest<ListVideosQueryInput>).validatedQuery ?? {
          page: 1,
          limit: 20,
        };
      const result = await this.videoRepo.listByWorkspace(
        apiReq.apiKeyContext.workspaceId,
        query,
      );
      sendSuccess(
        res,
        {
          videos: result.data.map((v) =>
            (typeof v.toJSON === 'function' ? v.toJSON() : v) as Record<
              string,
              unknown
            >,
          ),
        },
        200,
        {
          page: result.page,
          limit: result.limit,
          total: result.total,
          totalPages: result.totalPages,
        },
      );
    } catch (err) {
      next(err);
    }
  };

  public updateVideoMetadata = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const apiReq = req as ApiKeyAuthenticatedRequest;
      if (!apiReq.apiKeyContext) {
        throw new UnauthorizedError('API key authentication required');
      }
      const videoId = req.params['videoId'];
      if (typeof videoId !== 'string' || !videoId.trim()) {
        throw new BadRequestError('Video ID is required');
      }

      const result = await this.metadataSvc.updateMetadata(
        apiReq.apiKeyContext.workspaceId,
        videoId.trim(),
        req.body as PatchVideoMetadataInput,
        {
          actorUserId: apiReq.apiKeyContext.actorUserId,
          ipAddress: req.ip,
          userAgent: req.get('user-agent'),
        },
      );
      sendSuccess(res, result);
    } catch (err) {
      next(err);
    }
  };

  public schedulePublish = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const apiReq = req as ApiKeyAuthenticatedRequest;
      if (!apiReq.apiKeyContext) {
        throw new UnauthorizedError('API key authentication required');
      }
      const videoId = req.params['videoId'];
      if (typeof videoId !== 'string' || !videoId.trim()) {
        throw new BadRequestError('Video ID is required');
      }

      const result = await this.publishSvc.schedulePublish(
        apiReq.apiKeyContext.workspaceId,
        videoId.trim(),
        req.body as ScheduleVideoPublishInput,
        {
          actorUserId: apiReq.apiKeyContext.actorUserId,
          ipAddress: req.ip,
          userAgent: req.get('user-agent'),
        },
      );
      sendSuccess(res, result);
    } catch (err) {
      next(err);
    }
  };

  public getChannelAnalytics = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const apiReq = req as ApiKeyAuthenticatedRequest;
      if (!apiReq.apiKeyContext) {
        throw new UnauthorizedError('API key authentication required');
      }
      const query =
        (req as ValidatedQueryRequest<GetChannelAnalyticsOverviewQueryInput>)
          .validatedQuery ?? { window: '28D' };

      const result = await this.analyticsSvc.getChannelOverview(
        apiReq.apiKeyContext.workspaceId,
        query,
      );
      sendSuccess(res, result);
    } catch (err) {
      next(err);
    }
  };
}

export const publicApiController = new PublicApiController();
