import {
  AuditAction,
  AuditTarget,
  type AgentType,
  type CreateAgentMemoryRequestInput,
  type ListAgentMemoriesQueryInput,
  type UpsertChannelBrandVoiceInput,
} from '@yt-studio/shared';
import {
  extractMemoryDistillation,
  formatBrandVoiceSummary,
  formatRelevantMemoriesSummary,
} from '@yt-studio/agents';
import { config } from '../config.js';
import { NotFoundError } from '../errors/app-error.js';
import { type IAgentMemoryDocument } from '../models/agent-memory.model.js';
import { type IChannelBrandVoiceDocument } from '../models/channel-brand-voice.model.js';
import {
  agentMemoryRepository,
  type IAgentMemoryRepository,
} from '../repositories/agent-memory.repository.js';
import {
  channelBrandVoiceRepository,
  type IChannelBrandVoiceRepository,
} from '../repositories/channel-brand-voice.repository.js';
import {
  channelRepository,
  type IChannelRepository,
} from '../repositories/channel.repository.js';
import {
  videoRepository,
  type IVideoRepository,
} from '../repositories/video.repository.js';
import { auditService, type IAuditService } from './audit.service.js';
import { type WorkspaceAuditContext } from './workspace.service.js';

export type SerializedRecord = Record<string, unknown>;

function serializeDoc(
  doc: IChannelBrandVoiceDocument | IAgentMemoryDocument,
): SerializedRecord {
  return (typeof doc.toJSON === 'function' ? doc.toJSON() : doc) as SerializedRecord;
}

export interface ResolvedAgentMemoryContext {
  brandVoiceSummary?: string;
  targetAudience?: string;
  brandColors?: string[];
  corePillars?: string[];
  forbiddenPhrases?: string[];
  memoryContext?: string;
}

export class AgentMemoryService {
  private readonly brandVoiceRepo: IChannelBrandVoiceRepository;
  private readonly memoryRepo: IAgentMemoryRepository;
  private readonly channels?: IChannelRepository;
  private readonly videos?: IVideoRepository;
  private readonly audit: IAuditService;

  constructor(deps?: {
    brandVoiceRepo?: IChannelBrandVoiceRepository;
    memoryRepo?: IAgentMemoryRepository;
    channelRepo?: IChannelRepository;
    videoRepo?: IVideoRepository;
    audit?: IAuditService;
  }) {
    this.brandVoiceRepo = deps?.brandVoiceRepo ?? channelBrandVoiceRepository;
    this.memoryRepo = deps?.memoryRepo ?? agentMemoryRepository;
    this.channels =
      deps?.channelRepo ?? (config.NODE_ENV === 'test' ? undefined : channelRepository);
    this.videos =
      deps?.videoRepo ?? (config.NODE_ENV === 'test' ? undefined : videoRepository);
    this.audit = deps?.audit ?? auditService;
  }

  private async ensureChannelInWorkspace(
    workspaceId: string,
    channelId: string,
  ): Promise<void> {
    if (!this.channels) return;
    const channel = await this.channels.findByIdInWorkspace(workspaceId, channelId);
    if (!channel) {
      throw new NotFoundError('Channel not found in workspace');
    }
  }

  public async getChannelBrandVoice(
    workspaceId: string,
    channelId: string,
  ): Promise<SerializedRecord | null> {
    await this.ensureChannelInWorkspace(workspaceId, channelId);
    const profile = await this.brandVoiceRepo.findByChannelInWorkspace(
      workspaceId,
      channelId,
    );
    return profile ? serializeDoc(profile) : null;
  }

  public async upsertChannelBrandVoice(
    workspaceId: string,
    channelId: string,
    input: UpsertChannelBrandVoiceInput,
    auditContext?: WorkspaceAuditContext,
  ): Promise<SerializedRecord> {
    await this.ensureChannelInWorkspace(workspaceId, channelId);
    const saved = await this.brandVoiceRepo.upsertByChannelInWorkspace({
      ...input,
      workspaceId,
      channelId,
      updatedByUserId: auditContext?.actorUserId,
    });

    await this.audit.recordSafe({
      workspaceId,
      userId: auditContext?.actorUserId,
      action: AuditAction.UPDATE,
      targetType: AuditTarget.CHANNEL,
      targetId: channelId,
      ipAddress: auditContext?.ipAddress,
      userAgent: auditContext?.userAgent,
      newState: {
        voiceTone: saved.voiceTone,
        corePillars: saved.corePillars,
      },
      metadata: { event: 'CHANNEL_BRAND_VOICE_UPSERTED' },
    });

    return serializeDoc(saved);
  }

  public async deleteChannelBrandVoice(
    workspaceId: string,
    channelId: string,
    auditContext?: WorkspaceAuditContext,
  ): Promise<void> {
    const deleted = await this.brandVoiceRepo.softDeleteByChannelInWorkspace(
      workspaceId,
      channelId,
    );
    if (!deleted) {
      throw new NotFoundError('Channel brand voice profile not found');
    }

    await this.audit.recordSafe({
      workspaceId,
      userId: auditContext?.actorUserId,
      action: AuditAction.DELETE,
      targetType: AuditTarget.CHANNEL,
      targetId: channelId,
      ipAddress: auditContext?.ipAddress,
      userAgent: auditContext?.userAgent,
      metadata: { event: 'CHANNEL_BRAND_VOICE_DELETED' },
    });
  }

  public async createMemory(
    workspaceId: string,
    input: CreateAgentMemoryRequestInput,
    auditContext?: WorkspaceAuditContext,
  ): Promise<SerializedRecord> {
    if (input.channelId) {
      await this.ensureChannelInWorkspace(workspaceId, input.channelId);
    }
    if (input.videoId && this.videos) {
      const video = await this.videos.findByIdInWorkspace(workspaceId, input.videoId);
      if (!video) {
        throw new NotFoundError('Referenced video not found in workspace');
      }
    }

    const expiresAt = input.ttlDays
      ? new Date(Date.now() + input.ttlDays * 24 * 60 * 60 * 1000)
      : undefined;

    const saved = await this.memoryRepo.upsertMemory({
      workspaceId,
      channelId: input.channelId,
      videoId: input.videoId,
      agentType: input.agentType,
      scope: input.scope,
      kind: input.kind,
      key: input.key,
      content: input.content,
      importance: input.importance,
      tags: input.tags,
      expiresAt,
      createdByUserId: auditContext?.actorUserId,
    });

    await this.audit.recordSafe({
      workspaceId,
      userId: auditContext?.actorUserId,
      action: AuditAction.CREATE,
      targetType: AuditTarget.WORKFLOW,
      targetId: String(saved._id),
      ipAddress: auditContext?.ipAddress,
      userAgent: auditContext?.userAgent,
      newState: {
        scope: saved.scope,
        kind: saved.kind,
        key: saved.key,
      },
      metadata: { event: 'AGENT_MEMORY_UPSERTED' },
    });

    return serializeDoc(saved);
  }

  public async listMemories(
    workspaceId: string,
    query: Partial<ListAgentMemoriesQueryInput> = {},
  ): Promise<{
    memories: SerializedRecord[];
    pagination: { total: number; page: number; limit: number; totalPages: number };
  }> {
    const page = await this.memoryRepo.listByWorkspace(workspaceId, query);
    return {
      memories: page.data.map(serializeDoc),
      pagination: {
        total: page.total,
        page: page.page,
        limit: page.limit,
        totalPages: page.totalPages,
      },
    };
  }

  public async deleteMemory(
    workspaceId: string,
    memoryId: string,
    auditContext?: WorkspaceAuditContext,
  ): Promise<void> {
    const deleted = await this.memoryRepo.softDeleteInWorkspace(workspaceId, memoryId);
    if (!deleted) {
      throw new NotFoundError('Agent memory entry not found in workspace');
    }

    await this.audit.recordSafe({
      workspaceId,
      userId: auditContext?.actorUserId,
      action: AuditAction.DELETE,
      targetType: AuditTarget.WORKFLOW,
      targetId: memoryId,
      ipAddress: auditContext?.ipAddress,
      userAgent: auditContext?.userAgent,
      metadata: { event: 'AGENT_MEMORY_DELETED' },
    });
  }

  /**
   * Resolves channel brand voice defaults + relevant workspace/channel/video memories
   * to inject into prompt variables during LangGraph execution.
   */
  public async resolvePromptMemoryContext(params: {
    workspaceId: string;
    channelId?: string;
    videoId?: string;
  }): Promise<ResolvedAgentMemoryContext> {
    const profile = params.channelId
      ? await this.brandVoiceRepo.findByChannelInWorkspace(
          params.workspaceId,
          params.channelId,
        )
      : null;

    const memories = await this.memoryRepo.findRelevantForRun({
      workspaceId: params.workspaceId,
      channelId: params.channelId,
      videoId: params.videoId,
      limit: 6,
    });

    if (memories.length > 0) {
      await this.memoryRepo.recordAccess(
        params.workspaceId,
        memories.map((m) => String(m._id)),
      );
    }

    const brandVoiceSummary = profile ? formatBrandVoiceSummary(profile) : undefined;
    const memoryContext =
      memories.length > 0 ? formatRelevantMemoriesSummary(memories) : undefined;

    return {
      brandVoiceSummary: brandVoiceSummary || undefined,
      targetAudience: profile?.targetAudience || undefined,
      brandColors:
        profile?.brandColors && profile.brandColors.length > 0
          ? profile.brandColors
          : undefined,
      corePillars:
        profile?.corePillars && profile.corePillars.length > 0
          ? profile.corePillars
          : undefined,
      forbiddenPhrases:
        profile?.forbiddenPhrases && profile.forbiddenPhrases.length > 0
          ? profile.forbiddenPhrases
          : undefined,
      memoryContext: memoryContext || undefined,
    };
  }

  /**
   * Returns normalized channel Brand Voice forbidden phrases for guardrail screening.
   */
  public async getChannelForbiddenPhrases(
    workspaceId: string,
    channelId?: string,
  ): Promise<string[]> {
    if (!channelId) {
      return [];
    }
    const profile = await this.brandVoiceRepo.findByChannelInWorkspace(
      workspaceId,
      channelId,
    );
    return profile?.forbiddenPhrases ? [...profile.forbiddenPhrases] : [];
  }

  /**
   * Distills completed Research/Idea/Analytics runs into persistent channel/workspace memory
   * defensively without ever interrupting primary workflow responses.
   */
  public async distillRunMemorySafe(params: {
    workspaceId: string;
    channelId?: string;
    videoId?: string;
    agentType: AgentType;
    runId: string;
    output?: Record<string, unknown>;
  }): Promise<void> {
    try {
      const distilled = extractMemoryDistillation(params.agentType, params.output);
      if (!distilled) return;

      await this.memoryRepo.upsertMemory({
        workspaceId: params.workspaceId,
        channelId: params.channelId,
        videoId: params.videoId,
        agentType: params.agentType,
        scope: params.channelId ? 'CHANNEL' : 'WORKSPACE',
        kind: distilled.kind,
        key: distilled.key,
        content: distilled.content,
        importance: 0.7,
        tags: distilled.tags,
        sourceRunId: params.runId,
      });
    } catch {
      // Never abort agent execution due to auxiliary memory distillation
    }
  }
}

export const agentMemoryService = new AgentMemoryService();
