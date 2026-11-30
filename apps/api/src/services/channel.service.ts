import {
  AuditAction,
  AuditTarget,
  SubscriptionTier,
  getWorkspaceChannelLimit,
  type UpdateChannelSettingsInput,
} from '@yt-studio/shared';
import { BadRequestError, NotFoundError } from '../errors/app-error.js';
import {
  channelRepository,
  type IChannelRepository,
} from '../repositories/channel.repository.js';
import {
  workspaceRepository,
  type IWorkspaceRepository,
} from '../repositories/workspace.repository.js';
import { auditService, type IAuditService } from './audit.service.js';
import {
  channelTokenService,
  type IChannelTokenService,
} from './channel-token.service.js';
import { type WorkspaceAuditContext } from './workspace.service.js';

export interface ChannelListResult {
  channels: Array<Record<string, unknown>>;
  summary: {
    total: number;
    activeCount: number;
    defaultChannelId: string | null;
    limit: number;
    tier: SubscriptionTier;
  };
}

/**
 * Workspace-scoped multi-channel management service supporting listing, configuration updates,
 * primary/default channel switching, tier limit reporting, and safe disconnect promotion.
 */
export class ChannelService {
  private readonly channelRepo: IChannelRepository;
  private readonly workspaceRepo: IWorkspaceRepository;
  private readonly audit: IAuditService;
  private readonly tokenService: IChannelTokenService;

  constructor(
    channelRepo: IChannelRepository = channelRepository,
    workspaceRepo: IWorkspaceRepository = workspaceRepository,
    audit: IAuditService = auditService,
    tokenService: IChannelTokenService = channelTokenService,
  ) {
    this.channelRepo = channelRepo;
    this.workspaceRepo = workspaceRepo;
    this.audit = audit;
    this.tokenService = tokenService;
  }

  public async listChannels(
    workspaceId: string,
    includeInactive = true,
  ): Promise<ChannelListResult> {
    const [workspace, allChannels] = await Promise.all([
      this.workspaceRepo.findById(workspaceId),
      this.channelRepo.listByWorkspace(workspaceId, true),
    ]);

    if (!workspace) {
      throw new NotFoundError('Workspace not found');
    }

    const filtered = includeInactive
      ? allChannels
      : allChannels.filter((channel) => channel.isActive);

    const defaultChannel = allChannels.find((channel) => channel.isDefault && channel.isActive);
    const activeCount = allChannels.filter((channel) => channel.isActive).length;

    return {
      channels: filtered.map((ch) => ch.toJSON() as Record<string, unknown>),
      summary: {
        total: allChannels.length,
        activeCount,
        defaultChannelId: defaultChannel ? String(defaultChannel._id) : null,
        limit: getWorkspaceChannelLimit(workspace.tier),
        tier: workspace.tier,
      },
    };
  }

  public async getChannel(
    workspaceId: string,
    channelId: string,
  ): Promise<Record<string, unknown>> {
    const channel = await this.channelRepo.findByIdInWorkspace(workspaceId, channelId);
    if (!channel) {
      throw new NotFoundError('Channel not found in this workspace');
    }
    return channel.toJSON() as Record<string, unknown>;
  }

  public async updateChannel(
    workspaceId: string,
    channelId: string,
    input: UpdateChannelSettingsInput,
    auditMeta: WorkspaceAuditContext = {},
  ): Promise<Record<string, unknown>> {
    const existing = await this.channelRepo.findByIdInWorkspace(workspaceId, channelId);
    if (!existing) {
      throw new NotFoundError('Channel not found in this workspace');
    }

    if (input.isActive === false && existing.isDefault) {
      throw new BadRequestError(
        'Cannot pause the default channel; switch default channel first',
      );
    }

    const previousState = {
      isActive: existing.isActive,
      defaultLanguage: existing.metadata.defaultLanguage,
      allocatedDailyUnits: existing.quotaBudget.allocatedDailyUnits,
    };

    const updated = await this.channelRepo.updateChannelSettings(workspaceId, channelId, input);
    if (!updated) {
      throw new NotFoundError('Channel not found in this workspace');
    }

    await this.audit.recordSafe({
      workspaceId,
      userId: auditMeta.actorUserId,
      action: AuditAction.UPDATE,
      targetType: AuditTarget.CHANNEL,
      targetId: updated.youtubeChannelId,
      ipAddress: auditMeta.ipAddress,
      userAgent: auditMeta.userAgent,
      previousState,
      newState: {
        isActive: updated.isActive,
        defaultLanguage: updated.metadata.defaultLanguage,
        allocatedDailyUnits: updated.quotaBudget.allocatedDailyUnits,
      },
    });

    return updated.toJSON() as Record<string, unknown>;
  }

  public async setDefaultChannel(
    workspaceId: string,
    channelId: string,
    auditMeta: WorkspaceAuditContext = {},
  ): Promise<Record<string, unknown>> {
    const target = await this.channelRepo.findByIdInWorkspace(workspaceId, channelId);
    if (!target) {
      throw new NotFoundError('Channel not found in this workspace');
    }
    if (!target.isActive) {
      throw new BadRequestError('Cannot set an inactive channel as workspace default');
    }

    const updated = await this.channelRepo.setDefaultChannel(workspaceId, channelId);
    if (!updated) {
      throw new NotFoundError('Channel not found in this workspace');
    }

    await this.audit.recordSafe({
      workspaceId,
      userId: auditMeta.actorUserId,
      action: AuditAction.UPDATE,
      targetType: AuditTarget.CHANNEL,
      targetId: updated.youtubeChannelId,
      ipAddress: auditMeta.ipAddress,
      userAgent: auditMeta.userAgent,
      metadata: {
        event: 'DEFAULT_CHANNEL_SWITCHED',
        channelId,
      },
    });

    return updated.toJSON() as Record<string, unknown>;
  }

  public async refreshChannelToken(
    workspaceId: string,
    channelId: string,
    auditMeta: WorkspaceAuditContext = {},
  ): Promise<{ refreshed: boolean; expiresAt: string }> {
    const res = await this.tokenService.getValidAccessToken(workspaceId, channelId, {
      forceRefresh: true,
      auditMeta,
    });
    return {
      refreshed: res.refreshed,
      expiresAt: res.expiresAt.toISOString(),
    };
  }

  public async disconnectChannel(
    workspaceId: string,
    channelId: string,
    auditMeta: WorkspaceAuditContext = {},
  ): Promise<{
    disconnected: boolean;
    newDefaultChannelId: string | null;
    upstreamRevoked: boolean;
  }> {
    const target = await this.channelRepo.findByIdInWorkspace(workspaceId, channelId);
    if (!target) {
      throw new NotFoundError('Channel not found in this workspace');
    }

    const wasDefault = target.isDefault;
    const youtubeChannelId = target.youtubeChannelId;
    const title = target.metadata.title;

    const { upstreamRevoked } = await this.tokenService.revokeChannelTokens(workspaceId, channelId);
    await this.channelRepo.softDeleteChannel(workspaceId, channelId);

    let newDefaultChannelId: string | null = null;
    if (wasDefault) {
      const remainingActive = await this.channelRepo.listByWorkspace(workspaceId, false);
      const nextCandidate = remainingActive[0];
      if (nextCandidate) {
        const promoted = await this.channelRepo.setDefaultChannel(
          workspaceId,
          String(nextCandidate._id),
        );
        newDefaultChannelId = promoted ? String(promoted._id) : null;
      }
    }

    await this.audit.recordSafe({
      workspaceId,
      userId: auditMeta.actorUserId,
      action: AuditAction.DISCONNECT,
      targetType: AuditTarget.CHANNEL,
      targetId: youtubeChannelId,
      ipAddress: auditMeta.ipAddress,
      userAgent: auditMeta.userAgent,
      previousState: {
        title,
        wasDefault,
      },
      metadata: {
        newDefaultChannelId,
        upstreamRevoked,
      },
    });

    return {
      disconnected: true,
      newDefaultChannelId,
      upstreamRevoked,
    };
  }
}

export const channelService = new ChannelService();
