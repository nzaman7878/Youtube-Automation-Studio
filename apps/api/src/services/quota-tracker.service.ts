import mongoose from 'mongoose';
import {
  AuditAction,
  AuditTarget,
  QuotaConstants,
  type WorkspaceQuotaConfig,
} from '@yt-studio/shared';
import { BadRequestError, NotFoundError, QuotaExceededError } from '../errors/app-error.js';
import { logger } from '../logger/index.js';
import {
  WorkspaceRepository,
  workspaceRepository,
  type IWorkspaceRepository,
} from '../repositories/workspace.repository.js';
import {
  ChannelRepository,
  channelRepository,
  type IChannelRepository,
} from '../repositories/channel.repository.js';
import { auditService, type IAuditService } from './audit.service.js';
import { getDefaultQuotaStore, type IQuotaStore } from './quota-store.js';
import { getCurrentPacificDateString } from './youtube-oauth.service.js';
import {
  type IYouTubeQuotaHook,
  type YouTubeQuotaHookContext,
} from './youtube-client.service.js';
import { type WorkspaceAuditContext } from './workspace.service.js';

export type QuotaOperationPriority = 'STANDARD' | 'CRITICAL_UPLOAD';

export interface ConsumeQuotaInput {
  workspaceId: string;
  channelId?: string;
  cost: number;
  priority?: QuotaOperationPriority;
  operation?: string;
  actorUserId?: string;
  now?: Date;
}

export interface WorkspaceQuotaStatus {
  workspaceId: string;
  datePst: string;
  nextResetAt: string;
  usedUnits: number;
  dailyQuotaLimit: number;
  reservedUploadQuota: number;
  generalAvailableLimit: number;
  remainingTotalUnits: number;
  remainingGeneralUnits: number;
  remainingUploadUnits: number;
  circuitBreakerPercent: number;
  circuitBreakerThresholdUnits: number;
  percentUsed: number;
  circuitBreakerOpen: boolean;
  channels: Array<{
    channelId: string;
    youtubeChannelId: string;
    title: string;
    allocatedDailyUnits: number;
    usedTodayUnits: number;
  }>;
}

const DEFAULT_WORKSPACE_QUOTA: WorkspaceQuotaConfig = {
  dailyQuotaLimit: QuotaConstants.DEFAULT_DAILY_QUOTA_LIMIT,
  reservedUploadQuota: 6000,
  circuitBreakerPercent: QuotaConstants.CIRCUIT_BREAKER_THRESHOLD_PERCENT,
};

/**
 * Computes the next midnight timestamp in `America/Los_Angeles` (PST/PDT) formatted as ISO 8601 UTC.
 */
export function getNextPacificMidnightIso(now: Date = new Date()): string {
  const todayPst = getCurrentPacificDateString(now);
  const parts = todayPst.split('-').map(Number);
  const year = parts[0] ?? now.getUTCFullYear();
  const month = parts[1] ?? now.getUTCMonth() + 1;
  const day = parts[2] ?? now.getUTCDate();

  // Compute target calendar day + 1 at midnight PT by scanning UTC hour offset (7h PDT / 8h PST)
  const targetDayUtcNoon = new Date(Date.UTC(year, month - 1, day + 1, 12, 0, 0));
  const nextDateStr = getCurrentPacificDateString(targetDayUtcNoon);

  // Midnight PT falls between 07:00Z and 08:00Z
  for (const offsetHours of [7, 8]) {
    const candidate = new Date(Date.UTC(year, month - 1, day + 1, offsetHours, 0, 0));
    const laDate = getCurrentPacificDateString(candidate);
    const laHour = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Los_Angeles',
      hour12: false,
      hour: '2-digit',
    }).format(candidate);
    if (laDate === nextDateStr && (laHour === '00' || laHour === '24')) {
      return candidate.toISOString();
    }
  }

  return new Date(Date.UTC(year, month - 1, day + 1, 8, 0, 0)).toISOString();
}

/**
 * Workspace-scoped YouTube API quota tracker implementing upload reservation priority and
 * an automatic circuit breaker at `circuitBreakerPercent` (default 85%).
 */
export class QuotaTrackerService implements IYouTubeQuotaHook {
  private readonly storeProvider: () => IQuotaStore;
  private readonly workspaceRepo: IWorkspaceRepository;
  private readonly channelRepo: IChannelRepository;
  private readonly audit: IAuditService;

  constructor(
    storeOrProvider: IQuotaStore | (() => IQuotaStore) = getDefaultQuotaStore,
    workspaceRepo: IWorkspaceRepository = workspaceRepository,
    channelRepo: IChannelRepository = channelRepository,
    audit: IAuditService = auditService,
  ) {
    this.storeProvider =
      typeof storeOrProvider === 'function' ? storeOrProvider : () => storeOrProvider;
    this.workspaceRepo = workspaceRepo;
    this.channelRepo = channelRepo;
    this.audit = audit;
  }

  private async resolveQuotaConfig(workspaceId: string): Promise<WorkspaceQuotaConfig> {
    const isDefaultOfflineMongo =
      this.workspaceRepo instanceof WorkspaceRepository && mongoose.connection.readyState !== 1;
    if (isDefaultOfflineMongo) {
      return DEFAULT_WORKSPACE_QUOTA;
    }

    const workspace = await this.workspaceRepo.findById(workspaceId);
    if (!workspace) {
      throw new NotFoundError('Workspace not found');
    }

    return workspace.quotaConfig ?? DEFAULT_WORKSPACE_QUOTA;
  }

  private computeThresholds(cfg: WorkspaceQuotaConfig) {
    const circuitBreakerThresholdUnits = Math.floor(
      (cfg.dailyQuotaLimit * cfg.circuitBreakerPercent) / 100,
    );
    const generalAvailableLimit = Math.min(
      circuitBreakerThresholdUnits,
      Math.max(0, cfg.dailyQuotaLimit - cfg.reservedUploadQuota),
    );
    return { circuitBreakerThresholdUnits, generalAvailableLimit };
  }

  public async beforeRequest(context: YouTubeQuotaHookContext): Promise<void> {
    const priority: QuotaOperationPriority =
      context.surface === 'upload' || context.quotaCost >= QuotaConstants.COST_VIDEO_UPLOAD
        ? 'CRITICAL_UPLOAD'
        : 'STANDARD';

    await this.consume({
      workspaceId: context.workspaceId,
      channelId: context.channelId,
      cost: context.quotaCost,
      priority,
      operation: `${context.surface}:${context.path}`,
    });
  }

  public async consume(input: ConsumeQuotaInput): Promise<{
    usedUnits: number;
    remainingUnits: number;
    circuitBreakerOpen: boolean;
    datePst: string;
  }> {
    if (input.cost <= 0) {
      const datePst = getCurrentPacificDateString(input.now);
      const usage = await this.storeProvider().getUsage(input.workspaceId, datePst, input.channelId);
      const cfg = await this.resolveQuotaConfig(input.workspaceId);
      return {
        usedUnits: usage.usedUnits,
        remainingUnits: Math.max(0, cfg.dailyQuotaLimit - usage.usedUnits),
        circuitBreakerOpen:
          usage.usedUnits >= Math.floor((cfg.dailyQuotaLimit * cfg.circuitBreakerPercent) / 100),
        datePst,
      };
    }

    const now = input.now ?? new Date();
    const datePst = getCurrentPacificDateString(now);
    const cfg = await this.resolveQuotaConfig(input.workspaceId);
    const priority: QuotaOperationPriority = input.priority ?? 'STANDARD';
    const { circuitBreakerThresholdUnits, generalAvailableLimit } = this.computeThresholds(cfg);

    const maxAllowedUnits =
      priority === 'CRITICAL_UPLOAD' ? cfg.dailyQuotaLimit : generalAvailableLimit;

    const outcome = await this.storeProvider().tryConsume({
      workspaceId: input.workspaceId,
      datePst,
      cost: input.cost,
      maxAllowedUnits,
      channelId: input.channelId,
    });

    const crossedBreaker = outcome.usedUnits >= circuitBreakerThresholdUnits;
    if (crossedBreaker || !outcome.allowed) {
      const shouldLog = await this.storeProvider().markCircuitBreakerLogged(
        input.workspaceId,
        datePst,
      );
      if (shouldLog) {
        logger.warn(
          {
            workspaceId: input.workspaceId,
            datePst,
            usedUnits: outcome.usedUnits,
            dailyQuotaLimit: cfg.dailyQuotaLimit,
            circuitBreakerThresholdUnits,
            priority,
          },
          'Workspace YouTube quota circuit breaker threshold reached',
        );
        await this.audit.recordSafe({
          workspaceId: input.workspaceId,
          userId: input.actorUserId,
          action: AuditAction.CIRCUIT_BREAKER_TRIGGERED,
          targetType: AuditTarget.QUOTA,
          targetId: `${input.workspaceId}:${datePst}`,
          metadata: {
            usedUnits: outcome.usedUnits,
            dailyQuotaLimit: cfg.dailyQuotaLimit,
            circuitBreakerThresholdUnits,
            reservedUploadQuota: cfg.reservedUploadQuota,
            priority,
            operation: input.operation,
          },
        });
      }
    }

    if (!outcome.allowed) {
      throw new QuotaExceededError(
        priority === 'CRITICAL_UPLOAD'
          ? 'Workspace daily YouTube API quota limit exhausted until midnight PT reset.'
          : 'Workspace non-critical YouTube quota paused to protect daily budget and upload reservation.',
        {
          workspaceId: input.workspaceId,
          datePst,
          nextResetAt: getNextPacificMidnightIso(now),
          usedUnits: outcome.usedUnits,
          maxAllowedUnits,
          dailyQuotaLimit: cfg.dailyQuotaLimit,
          requestedCost: input.cost,
          priority,
          circuitBreakerOpen: crossedBreaker,
        },
      );
    }

    if (input.channelId) {
      await this.syncChannelQuotaSnapshot(
        input.workspaceId,
        input.channelId,
        outcome.channelUsedUnits,
        datePst,
      );
    }

    return {
      usedUnits: outcome.usedUnits,
      remainingUnits: Math.max(0, cfg.dailyQuotaLimit - outcome.usedUnits),
      circuitBreakerOpen: crossedBreaker,
      datePst,
    };
  }

  private async syncChannelQuotaSnapshot(
    workspaceId: string,
    channelId: string,
    usedTodayUnits: number,
    datePst: string,
  ): Promise<void> {
    const isDefaultOfflineMongo =
      this.channelRepo instanceof ChannelRepository && mongoose.connection.readyState !== 1;
    if (isDefaultOfflineMongo) return;

    try {
      const ch = await this.channelRepo.findByIdInWorkspace(workspaceId, channelId);
      if (!ch) return;
      ch.quotaBudget.usedTodayUnits = usedTodayUnits;
      ch.quotaBudget.lastResetDatePst = datePst;
      if (typeof ch.save === 'function' && mongoose.connection.readyState === 1) {
        await ch.save();
      }
    } catch (err) {
      logger.warn({ err, workspaceId, channelId }, 'Non-fatal channel quota snapshot sync error');
    }
  }

  public async getWorkspaceQuotaStatus(
    workspaceId: string,
    now: Date = new Date(),
  ): Promise<WorkspaceQuotaStatus> {
    const datePst = getCurrentPacificDateString(now);
    const cfg = await this.resolveQuotaConfig(workspaceId);
    const store = this.storeProvider();
    const { usedUnits } = await store.getUsage(workspaceId, datePst);
    const { circuitBreakerThresholdUnits, generalAvailableLimit } = this.computeThresholds(cfg);

    const canQueryChannels =
      !(this.channelRepo instanceof ChannelRepository) || mongoose.connection.readyState === 1;
    const channels = canQueryChannels ? await this.channelRepo.listByWorkspace(workspaceId, true) : [];

    const channelBreakdown = await Promise.all(
      channels.map(async (ch) => {
        const channelId = String(ch._id);
        const chUsage = await store.getUsage(workspaceId, datePst, channelId);
        return {
          channelId,
          youtubeChannelId: ch.youtubeChannelId,
          title: ch.metadata.title,
          allocatedDailyUnits: ch.quotaBudget.allocatedDailyUnits,
          usedTodayUnits: chUsage.channelUsedUnits,
        };
      }),
    );

    const remainingTotalUnits = Math.max(0, cfg.dailyQuotaLimit - usedUnits);
    const remainingGeneralUnits = Math.max(0, generalAvailableLimit - usedUnits);
    const percentUsed =
      cfg.dailyQuotaLimit > 0 ? Math.min(100, Math.round((usedUnits / cfg.dailyQuotaLimit) * 1000) / 10) : 100;

    return {
      workspaceId,
      datePst,
      nextResetAt: getNextPacificMidnightIso(now),
      usedUnits,
      dailyQuotaLimit: cfg.dailyQuotaLimit,
      reservedUploadQuota: cfg.reservedUploadQuota,
      generalAvailableLimit,
      remainingTotalUnits,
      remainingGeneralUnits,
      remainingUploadUnits: remainingTotalUnits,
      circuitBreakerPercent: cfg.circuitBreakerPercent,
      circuitBreakerThresholdUnits,
      percentUsed,
      circuitBreakerOpen: usedUnits >= circuitBreakerThresholdUnits,
      channels: channelBreakdown,
    };
  }

  public async updateWorkspaceQuotaBudget(
    workspaceId: string,
    quotaConfig: WorkspaceQuotaConfig,
    auditMeta: WorkspaceAuditContext = {},
  ): Promise<WorkspaceQuotaStatus> {
    if (quotaConfig.reservedUploadQuota > quotaConfig.dailyQuotaLimit) {
      throw new BadRequestError(
        'reservedUploadQuota cannot exceed dailyQuotaLimit',
        {
          dailyQuotaLimit: quotaConfig.dailyQuotaLimit,
          reservedUploadQuota: quotaConfig.reservedUploadQuota,
        },
      );
    }

    const existing = await this.workspaceRepo.findById(workspaceId);
    if (!existing) {
      throw new NotFoundError('Workspace not found');
    }

    const previousState = { ...existing.quotaConfig };
    const updated = await this.workspaceRepo.updateWorkspace(workspaceId, { quotaConfig });
    if (!updated) {
      throw new NotFoundError('Workspace not found');
    }

    await this.audit.recordSafe({
      workspaceId,
      userId: auditMeta.actorUserId,
      action: AuditAction.UPDATE,
      targetType: AuditTarget.QUOTA,
      targetId: workspaceId,
      ipAddress: auditMeta.ipAddress,
      userAgent: auditMeta.userAgent,
      previousState: previousState as unknown as Record<string, unknown>,
      newState: quotaConfig as unknown as Record<string, unknown>,
    });

    return this.getWorkspaceQuotaStatus(workspaceId);
  }
}

export const quotaTrackerService = new QuotaTrackerService();
