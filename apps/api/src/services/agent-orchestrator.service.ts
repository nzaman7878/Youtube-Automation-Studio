import {
  AgentType,
  AuditAction,
  AuditTarget,
  PrivacyStatus,
  VideoPipelineStatus,
  computeIdeaCompositeScore,
  type AnalyticsInsightRequestInput,
  type CheckGuardrailsRequestInput,
  type ContentCalendarRequestInput,
  type ExecuteAgentRunInput,
  type GuardrailEvaluationResult,
  type IdeaAgentRequestInput,
  type IdeaCandidate,
  type ListAgentRunsQueryInput,
  type ListIdeaInboxQueryInput,
  type ListPendingApprovalsQueryInput,
  type ModerationAgentRequestInput,
  type PromoteIdeaCandidateInput,
  type ReplyDraftRequestInput,
  type ResearchAgentRequestInput,
  type RunAgentEvaluationRequestInput,
  type ScriptAgentRequestInput,
  type SeoAgentRequestInput,
  type SubmitAgentApprovalDecisionInput,
  type ThumbnailBriefRequestInput,
} from '@yt-studio/shared';
import {
  AgentRegistry,
  WorkspaceScopedCheckpointer,
  defaultAgentCheckpointer,
  defaultAgentRegistry,
  evaluateInputGuardrails,
  evaluateOutputGuardrails,
  runAgentEvaluationSuite,
  validateAgentEditedOutput,
  type AgentEvaluationSuiteRunResult,
  type AgentGraphDefinition,
  type PromptResolver,
} from '@yt-studio/agents';
import { config } from '../config.js';
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
} from '../errors/app-error.js';
import { type IAgentRunDocument } from '../models/agent-run.model.js';
import {
  agentRunRepository,
  type IAgentRunRepository,
} from '../repositories/agent-run.repository.js';
import {
  channelRepository,
  type IChannelRepository,
} from '../repositories/channel.repository.js';
import {
  videoRepository,
  type IVideoRepository,
} from '../repositories/video.repository.js';
import {
  agentMemoryService,
  type AgentMemoryService,
} from './agent-memory.service.js';
import { auditService, type IAuditService } from './audit.service.js';
import {
  n8nTriggerDispatcher,
  type N8nTriggerDispatcherService,
} from './n8n-trigger-dispatcher.service.js';
import {
  llmCostTrackingService,
  type LlmCostTrackingService,
} from './llm-cost-tracking.service.js';
import {
  promptRegistryService,
  type PromptRegistryService,
} from './prompt-registry.service.js';
import { type WorkspaceAuditContext } from './workspace.service.js';

export type SerializedAgentRun = Record<string, unknown>;

function serializeRun(doc: IAgentRunDocument): SerializedAgentRun {
  return (typeof doc.toJSON === 'function' ? doc.toJSON() : doc) as SerializedAgentRun;
}

export class AgentOrchestratorService {
  private readonly registry: AgentRegistry;
  private readonly costTracking: LlmCostTrackingService;
  private readonly prompts: PromptRegistryService;
  private readonly runRepo: IAgentRunRepository;
  private readonly channels?: IChannelRepository;
  private readonly videos?: IVideoRepository;
  private readonly memoryService?: AgentMemoryService;
  private readonly triggers?: N8nTriggerDispatcherService;
  private readonly checkpointer: WorkspaceScopedCheckpointer;
  private readonly audit: IAuditService;

  constructor(deps?: {
    registry?: AgentRegistry;
    costTracking?: LlmCostTrackingService;
    prompts?: PromptRegistryService;
    runRepo?: IAgentRunRepository;
    channelRepo?: IChannelRepository;
    videoRepo?: IVideoRepository;
    memoryService?: AgentMemoryService;
    triggers?: N8nTriggerDispatcherService;
    checkpointer?: WorkspaceScopedCheckpointer;
    audit?: IAuditService;
  }) {
    this.registry = deps?.registry ?? defaultAgentRegistry;
    this.costTracking = deps?.costTracking ?? llmCostTrackingService;
    this.prompts = deps?.prompts ?? promptRegistryService;
    this.runRepo = deps?.runRepo ?? agentRunRepository;
    this.channels =
      deps?.channelRepo ?? (config.NODE_ENV === 'test' ? undefined : channelRepository);
    this.videos =
      deps?.videoRepo ?? (config.NODE_ENV === 'test' ? undefined : videoRepository);
    this.memoryService =
      deps?.memoryService ?? (config.NODE_ENV === 'test' ? undefined : agentMemoryService);
    this.triggers =
      deps?.triggers ?? (config.NODE_ENV === 'test' ? undefined : n8nTriggerDispatcher);
    this.checkpointer = deps?.checkpointer ?? defaultAgentCheckpointer;
    this.audit = deps?.audit ?? auditService;
  }

  public listAgents(): Array<
    Pick<AgentGraphDefinition, 'agentType' | 'name' | 'description' | 'promptKey' | 'defaultStage'>
  > {
    return this.registry.listDefinitions().map((def) => ({
      agentType: def.agentType,
      name: def.name,
      description: def.description,
      promptKey: def.promptKey,
      defaultStage: def.defaultStage,
    }));
  }

  private async enrichExecutionInput(
    workspaceId: string,
    agentType: AgentType,
    channelId: string | undefined,
    videoId: string | undefined,
    rawInput: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const needsChannelEnrichment =
      agentType === AgentType.RESEARCH ||
      agentType === AgentType.IDEA ||
      agentType === AgentType.SCRIPT ||
      agentType === AgentType.SEO ||
      agentType === AgentType.THUMBNAIL_BRIEF ||
      agentType === AgentType.CONTENT_CALENDAR ||
      agentType === AgentType.MODERATION ||
      agentType === AgentType.REPLY_DRAFTING ||
      agentType === AgentType.ANALYTICS;

    if (!needsChannelEnrichment) {
      return rawInput;
    }

    const enriched: Record<string, unknown> = { ...rawInput };
    if (channelId && enriched['channelName'] === undefined && this.channels) {
      const channel = await this.channels.findByIdInWorkspace(workspaceId, channelId);
      if (channel?.metadata?.title) {
        enriched['channelName'] = channel.metadata.title;
      }
    }

    if (
      channelId &&
      (agentType === AgentType.RESEARCH || agentType === AgentType.IDEA) &&
      enriched['recentVideoTitles'] === undefined &&
      this.videos
    ) {
      const page = await this.videos.listByWorkspace(workspaceId, {
        channelId,
        page: 1,
        limit: 10,
      });
      const titles = page.data
        .map((v) => v.metadata?.title)
        .filter((t): t is string => typeof t === 'string' && t.trim().length > 0);
      if (titles.length > 0) {
        enriched['recentVideoTitles'] = titles;
      }
    }

    if (
      (agentType === AgentType.SCRIPT ||
        agentType === AgentType.SEO ||
        agentType === AgentType.THUMBNAIL_BRIEF ||
        agentType === AgentType.MODERATION ||
        agentType === AgentType.REPLY_DRAFTING ||
        agentType === AgentType.ANALYTICS) &&
      videoId &&
      this.videos
    ) {
      const video = await this.videos.findByIdInWorkspace(workspaceId, videoId);
      if (video) {
        if (enriched['videoTitle'] === undefined && video.metadata?.title) {
          enriched['videoTitle'] = video.metadata.title;
        }
        if (enriched['videoDescription'] === undefined && video.metadata?.description) {
          enriched['videoDescription'] = video.metadata.description;
        }
      }
    }

    if (
      agentType === AgentType.CONTENT_CALENDAR &&
      enriched['blockedDates'] === undefined &&
      this.videos
    ) {
      const scheduled = await this.videos.listScheduledByWorkspace(workspaceId, {
        channelId,
        page: 1,
        limit: 25,
      });
      const blockedDates = scheduled.data
        .map((v) => v.metadata?.scheduledPublishTime)
        .filter((d): d is Date => d instanceof Date && Number.isFinite(d.getTime()))
        .map((d) => d.toISOString().slice(0, 10));
      if (blockedDates.length > 0) {
        enriched['blockedDates'] = Array.from(new Set(blockedDates));
      }
    }

    if (this.memoryService) {
      const memCtx = await this.memoryService.resolvePromptMemoryContext({
        workspaceId,
        channelId,
        videoId,
      });
      if (enriched['brandVoice'] === undefined && memCtx.brandVoiceSummary) {
        enriched['brandVoice'] = memCtx.brandVoiceSummary;
      }
      if (enriched['targetAudience'] === undefined && memCtx.targetAudience) {
        enriched['targetAudience'] = memCtx.targetAudience;
      }
      if (
        (enriched['brandColors'] === undefined ||
          (Array.isArray(enriched['brandColors']) &&
            enriched['brandColors'].length === 0)) &&
        memCtx.brandColors
      ) {
        enriched['brandColors'] = memCtx.brandColors;
      }
      if (
        (enriched['contentPillars'] === undefined ||
          (Array.isArray(enriched['contentPillars']) &&
            enriched['contentPillars'].length === 0)) &&
        memCtx.corePillars
      ) {
        enriched['contentPillars'] = memCtx.corePillars;
      }
      if (enriched['memoryContext'] === undefined && memCtx.memoryContext) {
        enriched['memoryContext'] = memCtx.memoryContext;
      }
      if (
        enriched['brandForbiddenPhrases'] === undefined &&
        memCtx.forbiddenPhrases &&
        memCtx.forbiddenPhrases.length > 0
      ) {
        enriched['brandForbiddenPhrases'] = memCtx.forbiddenPhrases;
      }
    }

    return enriched;
  }

  public async executeRun(
    workspaceId: string,
    input: ExecuteAgentRunInput,
    auditContext?: WorkspaceAuditContext,
  ): Promise<SerializedAgentRun> {
    const def = this.registry.get(input.agentType);
    if (!def) {
      throw new NotFoundError(`Agent workflow '${input.agentType}' is not registered`);
    }

    const promptResolver: PromptResolver = {
      render: ({ workspaceId: wsId, key, variables, version }) => {
        const cleanVars: Record<string, string | number | boolean> = {};
        for (const [k, v] of Object.entries(variables)) {
          if (v !== undefined) cleanVars[k] = v;
        }
        return this.prompts.renderPrompt(wsId, key, {
          variables: cleanVars,
          version,
        });
      },
    };

    const hydratedInput = await this.enrichExecutionInput(
      workspaceId,
      input.agentType,
      input.channelId,
      input.videoId,
      input.input ?? {},
    );

    const result = await this.registry.execute(
      input.agentType,
      {
        workspaceId,
        channelId: input.channelId,
        videoId: input.videoId,
        stage: input.stage,
        threadId: input.threadId,
        preferredProvider: input.preferredProvider,
        promptVersion: input.promptVersion,
        requireApproval: input.requireApproval,
        input: hydratedInput,
      },
      {
        llmRouter: {
          generate: (req, ctx) => this.costTracking.generateTracked(req, ctx),
        },
        promptResolver,
        checkpointer: this.checkpointer,
      },
    );

    const saved = await this.runRepo.createRun({
      workspaceId,
      channelId: input.channelId,
      videoId: input.videoId,
      agentType: input.agentType as AgentType,
      stage: input.stage ?? def.defaultStage,
      threadId: result.threadId,
      checkpointThreadKey: result.checkpointThreadKey,
      status: result.status,
      input: input.input ?? {},
      output: result.output,
      rawOutput: result.rawOutput,
      stepTraces: result.stepTraces,
      tokenUsage: result.tokenUsage,
      costUsd: result.costUsd,
      durationMs: result.durationMs,
      errorMessage: result.errorMessage,
      approval:
        result.status === 'AWAITING_APPROVAL'
          ? { status: 'PENDING', requestedAt: new Date() }
          : undefined,
      guardrails: result.guardrails,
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
        agentType: saved.agentType,
        status: saved.status,
        threadId: saved.threadId,
        costUsd: saved.costUsd,
        guardrailBlocked: result.guardrails?.blocked ?? false,
      },
      metadata: { event: 'AGENT_RUN_EXECUTED' },
    });

    if (result.status === 'COMPLETED' && this.memoryService) {
      await this.memoryService.distillRunMemorySafe({
        workspaceId,
        channelId: input.channelId,
        videoId: input.videoId,
        agentType: input.agentType as AgentType,
        runId: String(saved._id),
        output: result.output,
      });
    }

    if (this.triggers) {
      const runId = String(saved._id);
      if (result.status === 'AWAITING_APPROVAL') {
        await this.triggers.emitTriggerEventSafe(
          {
            workspaceId,
            eventType: 'agent.approval_required',
            channelId: input.channelId,
            data: { runId, agentType: input.agentType, threadId: result.threadId, videoId: input.videoId },
          },
          auditContext,
        );
      } else if (result.status === 'COMPLETED') {
        await this.triggers.emitTriggerEventSafe(
          {
            workspaceId,
            eventType: 'agent.run_completed',
            channelId: input.channelId,
            data: { runId, agentType: input.agentType, threadId: result.threadId, videoId: input.videoId },
          },
          auditContext,
        );

        const out = result.output ?? {};
        if (input.agentType === AgentType.MODERATION) {
          await this.triggers.emitTriggerEventSafe(
            {
              workspaceId,
              eventType: 'comment.received',
              channelId: input.channelId,
              data: {
                runId,
                videoId: input.videoId,
                category: out['category'],
                confidence: out['confidence'],
                suggestedAction: out['suggestedAction'],
              },
            },
            auditContext,
          );

          const category = out['category'];
          if (
            category === 'SPAM' ||
            category === 'ABUSE' ||
            category === 'CRITIQUE' ||
            out['requiresHumanReview'] === true
          ) {
            await this.triggers.emitTriggerEventSafe(
              {
                workspaceId,
                eventType: 'comment.flagged',
                channelId: input.channelId,
                data: {
                  runId,
                  videoId: input.videoId,
                  category,
                  suggestedAction: out['suggestedAction'],
                  moderationStatus: out['moderationStatus'],
                  riskFlags: out['riskFlags'] ?? [],
                },
              },
              auditContext,
            );
          }
        } else if (input.agentType === AgentType.REPLY_DRAFTING) {
          await this.triggers.emitTriggerEventSafe(
            {
              workspaceId,
              eventType: 'comment.replied',
              channelId: input.channelId,
              data: {
                runId,
                videoId: input.videoId,
                commentCategory: out['commentCategory'],
                recommendedReply: out['recommendedReply'],
                moderationStatus: out['moderationStatus'],
              },
            },
            auditContext,
          );
        }
      }
    }

    return serializeRun(saved);
  }

  public async runResearch(
    workspaceId: string,
    input: ResearchAgentRequestInput,
    auditContext?: WorkspaceAuditContext,
  ): Promise<SerializedAgentRun> {
    return this.executeRun(
      workspaceId,
      {
        channelId: input.channelId,
        agentType: AgentType.RESEARCH,
        stage: VideoPipelineStatus.RESEARCH,
        threadId: input.threadId,
        preferredProvider: input.preferredProvider,
        promptVersion: input.promptVersion,
        requireApproval: input.requireApproval,
        input: {
          niche: input.niche,
          audience: input.audience,
          regionCode: input.regionCode,
          competitorHandles: input.competitorHandles,
          competitorSummary: input.competitorSummary,
          seedKeywords: input.seedKeywords,
        },
      },
      auditContext,
    );
  }

  public async runIdeas(
    workspaceId: string,
    input: IdeaAgentRequestInput,
    auditContext?: WorkspaceAuditContext,
  ): Promise<SerializedAgentRun> {
    let researchContext = input.researchContext;

    if (input.researchRunId) {
      const researchRun = await this.runRepo.findByIdInWorkspace(
        workspaceId,
        input.researchRunId,
      );
      if (!researchRun) {
        throw new NotFoundError('Referenced research run not found in workspace');
      }
      if (researchRun.output && typeof researchRun.output === 'object') {
        const out = researchRun.output as Record<string, unknown>;
        const summary =
          typeof out['executiveSummary'] === 'string' ? out['executiveSummary'] : '';
        const angles = Array.isArray(out['trendingAngles'])
          ? out['trendingAngles']
              .map((a) =>
                a && typeof a === 'object' ? (a as Record<string, unknown>)['title'] : undefined,
              )
              .filter((t): t is string => typeof t === 'string')
          : [];
        const derived = [summary, angles.length > 0 ? `Angles: ${angles.join(', ')}` : '']
          .filter(Boolean)
          .join(' | ');
        if (derived) {
          researchContext = researchContext
            ? `${researchContext} | ${derived}`
            : derived;
        }
      }
    }

    return this.executeRun(
      workspaceId,
      {
        channelId: input.channelId,
        agentType: AgentType.IDEA,
        stage: VideoPipelineStatus.IDEA,
        threadId: input.threadId,
        preferredProvider: input.preferredProvider,
        promptVersion: input.promptVersion,
        requireApproval: input.requireApproval,
        input: {
          topic: input.topic,
          brandVoice: input.brandVoice,
          targetAudience: input.targetAudience,
          preferredFormat: input.preferredFormat,
          count: input.count,
          researchContext,
        },
      },
      auditContext,
    );
  }

  public async runScript(
    workspaceId: string,
    input: ScriptAgentRequestInput,
    auditContext?: WorkspaceAuditContext,
  ): Promise<SerializedAgentRun> {
    let resolvedTitle = input.videoTitle;
    let resolvedOutline = input.outline;
    let resolvedIdeaContext = input.ideaContext;
    let resolvedChannelId = input.channelId;

    if (input.ideaRunId) {
      const ideaRun = await this.runRepo.findByIdInWorkspace(
        workspaceId,
        input.ideaRunId,
      );
      if (!ideaRun) {
        throw new NotFoundError('Referenced idea run not found in workspace');
      }
      if (!resolvedChannelId && ideaRun.channelId) {
        resolvedChannelId = ideaRun.channelId;
      }
      if (ideaRun.output && typeof ideaRun.output === 'object') {
        const out = ideaRun.output as Record<string, unknown>;
        const topPickTitle =
          typeof out['topPickTitle'] === 'string' ? out['topPickTitle'].trim() : undefined;
        const candidates = Array.isArray(out['candidates'])
          ? (out['candidates'] as Array<Record<string, unknown>>)
          : [];
        const selectedCandidate =
          (topPickTitle
            ? candidates.find((c) => c?.['titleHook'] === topPickTitle)
            : undefined) ?? candidates[0];

        if (!resolvedTitle) {
          resolvedTitle =
            (selectedCandidate && typeof selectedCandidate['titleHook'] === 'string'
              ? selectedCandidate['titleHook']
              : undefined) ?? topPickTitle;
        }

        if (selectedCandidate) {
          const premise =
            typeof selectedCandidate['premise'] === 'string'
              ? selectedCandidate['premise'].trim()
              : '';
          const rationale =
            typeof selectedCandidate['rationale'] === 'string'
              ? selectedCandidate['rationale'].trim()
              : '';
          const derivedIdea = [premise, rationale].filter(Boolean).join(' — ');
          if (derivedIdea) {
            resolvedIdeaContext = resolvedIdeaContext
              ? `${resolvedIdeaContext} | ${derivedIdea}`
              : derivedIdea;
          }
          if (!resolvedOutline && premise) {
            resolvedOutline = premise;
          }
        }
      }
    }

    if (input.videoId && this.videos) {
      const video = await this.videos.findByIdInWorkspace(workspaceId, input.videoId);
      if (!video) {
        throw new NotFoundError('Referenced video not found in workspace');
      }
      if (!resolvedChannelId && video.channelId) {
        resolvedChannelId = video.channelId;
      }
      if (!resolvedTitle && video.metadata?.title) {
        resolvedTitle = video.metadata.title;
      }
    }

    return this.executeRun(
      workspaceId,
      {
        channelId: resolvedChannelId,
        videoId: input.videoId,
        agentType: AgentType.SCRIPT,
        stage: VideoPipelineStatus.SCRIPTING,
        threadId: input.threadId,
        preferredProvider: input.preferredProvider,
        promptVersion: input.promptVersion,
        requireApproval: input.requireApproval,
        input: {
          videoTitle: resolvedTitle,
          outline: resolvedOutline,
          brandVoice: input.brandVoice,
          targetMinutes: input.targetMinutes,
          wordsPerMinute: input.wordsPerMinute,
          targetAudience: input.targetAudience,
          ctaGoal: input.ctaGoal,
          preferredCtaType: input.preferredCtaType,
          ideaContext: resolvedIdeaContext,
        },
      },
      auditContext,
    );
  }

  public async runSeo(
    workspaceId: string,
    input: SeoAgentRequestInput,
    auditContext?: WorkspaceAuditContext,
  ): Promise<SerializedAgentRun> {
    let resolvedTitle = input.videoTitle;
    let resolvedSummary = input.summary;
    let resolvedChannelId = input.channelId;
    let resolvedVideoId = input.videoId;
    let chapterHints: Array<{ timestamp: string; title: string }> = [];

    if (input.scriptRunId) {
      const scriptRun = await this.runRepo.findByIdInWorkspace(
        workspaceId,
        input.scriptRunId,
      );
      if (!scriptRun) {
        throw new NotFoundError('Referenced script run not found in workspace');
      }
      if (!resolvedChannelId && scriptRun.channelId) {
        resolvedChannelId = scriptRun.channelId;
      }
      if (!resolvedVideoId && scriptRun.videoId) {
        resolvedVideoId = scriptRun.videoId;
      }

      if (scriptRun.output && typeof scriptRun.output === 'object') {
        const out = scriptRun.output as Record<string, unknown>;
        if (!resolvedTitle && typeof out['videoTitle'] === 'string') {
          resolvedTitle = out['videoTitle'].trim();
        }

        const summarySegments: string[] = [];
        const hook = out['hook'];
        if (hook && typeof hook === 'object') {
          const line = (hook as Record<string, unknown>)['openingLine'];
          if (typeof line === 'string' && line.trim()) {
            summarySegments.push(`Hook: ${line.trim()}`);
          }
        }

        if (Array.isArray(out['sections'])) {
          const sectionTitles: string[] = [];
          for (const sec of out['sections'] as Array<Record<string, unknown>>) {
            const heading = typeof sec?.['heading'] === 'string' ? sec['heading'].trim() : '';
            const ts =
              typeof sec?.['timestampStart'] === 'string' ? sec['timestampStart'].trim() : '';
            if (heading) {
              sectionTitles.push(heading);
              if (ts) {
                chapterHints.push({ timestamp: ts, title: heading });
              }
            }
          }
          if (chapterHints.length > 0 && chapterHints[0]?.timestamp !== '00:00') {
            chapterHints = [{ timestamp: '00:00', title: 'Intro & Hook' }, ...chapterHints];
          }
          if (sectionTitles.length > 0) {
            summarySegments.push(`Covers: ${sectionTitles.join(' | ')}`);
          }
        }

        const derived = summarySegments.join(' — ');
        if (derived) {
          resolvedSummary = resolvedSummary ? `${resolvedSummary} | ${derived}` : derived;
        }
      }
    }

    if (input.videoId && this.videos) {
      const video = await this.videos.findByIdInWorkspace(workspaceId, input.videoId);
      if (!video) {
        throw new NotFoundError('Referenced video not found in workspace');
      }
      if (!resolvedChannelId && video.channelId) {
        resolvedChannelId = video.channelId;
      }
      if (!resolvedTitle && video.metadata?.title) {
        resolvedTitle = video.metadata.title;
      }
      if (!resolvedSummary && video.metadata?.description) {
        resolvedSummary = video.metadata.description;
      }
    }

    if (!resolvedSummary && resolvedTitle) {
      resolvedSummary = `Optimize YouTube search and browse packaging for "${resolvedTitle}".`;
    }

    return this.executeRun(
      workspaceId,
      {
        channelId: resolvedChannelId,
        videoId: resolvedVideoId,
        agentType: AgentType.SEO,
        stage: VideoPipelineStatus.SEO_REVIEW,
        threadId: input.threadId,
        preferredProvider: input.preferredProvider,
        promptVersion: input.promptVersion,
        requireApproval: input.requireApproval,
        input: {
          videoTitle: resolvedTitle,
          primaryKeyword: input.primaryKeyword,
          summary: resolvedSummary,
          secondaryKeywords: input.secondaryKeywords,
          targetAudience: input.targetAudience,
          brandVoice: input.brandVoice,
          includeTimestamps: input.includeTimestamps,
          chapterHints,
        },
      },
      auditContext,
    );
  }

  public async runThumbnailBrief(
    workspaceId: string,
    input: ThumbnailBriefRequestInput,
    auditContext?: WorkspaceAuditContext,
  ): Promise<SerializedAgentRun> {
    let resolvedTitle = input.videoTitle;
    let resolvedHook = input.emotionalHook;
    let resolvedChannelId = input.channelId;
    let resolvedVideoId = input.videoId;
    let resolvedKeyword: string | undefined;

    if (input.seoRunId) {
      const seoRun = await this.runRepo.findByIdInWorkspace(workspaceId, input.seoRunId);
      if (!seoRun) {
        throw new NotFoundError('Referenced SEO run not found in workspace');
      }
      if (!resolvedChannelId && seoRun.channelId) {
        resolvedChannelId = seoRun.channelId;
      }
      if (!resolvedVideoId && seoRun.videoId) {
        resolvedVideoId = seoRun.videoId;
      }
      if (seoRun.output && typeof seoRun.output === 'object') {
        const out = seoRun.output as Record<string, unknown>;
        if (!resolvedTitle && typeof out['recommendedTitle'] === 'string') {
          resolvedTitle = out['recommendedTitle'].trim();
        }
        if (typeof out['primaryKeyword'] === 'string') {
          resolvedKeyword = out['primaryKeyword'].trim();
        }
      }
    }

    if (input.scriptRunId) {
      const scriptRun = await this.runRepo.findByIdInWorkspace(
        workspaceId,
        input.scriptRunId,
      );
      if (!scriptRun) {
        throw new NotFoundError('Referenced script run not found in workspace');
      }
      if (!resolvedChannelId && scriptRun.channelId) {
        resolvedChannelId = scriptRun.channelId;
      }
      if (!resolvedVideoId && scriptRun.videoId) {
        resolvedVideoId = scriptRun.videoId;
      }
      if (scriptRun.output && typeof scriptRun.output === 'object') {
        const out = scriptRun.output as Record<string, unknown>;
        if (!resolvedTitle && typeof out['videoTitle'] === 'string') {
          resolvedTitle = out['videoTitle'].trim();
        }
        if (!resolvedHook && out['hook'] && typeof out['hook'] === 'object') {
          const hookObj = out['hook'] as Record<string, unknown>;
          const candidateHook =
            typeof hookObj['curiosityLoop'] === 'string' && hookObj['curiosityLoop'].trim()
              ? hookObj['curiosityLoop'].trim()
              : typeof hookObj['openingLine'] === 'string'
                ? hookObj['openingLine'].trim()
                : undefined;
          if (candidateHook) {
            resolvedHook = candidateHook.slice(0, 180);
          }
        }
      }
    }

    if (input.videoId && this.videos) {
      const video = await this.videos.findByIdInWorkspace(workspaceId, input.videoId);
      if (!video) {
        throw new NotFoundError('Referenced video not found in workspace');
      }
      if (!resolvedChannelId && video.channelId) {
        resolvedChannelId = video.channelId;
      }
      if (!resolvedTitle && video.metadata?.title) {
        resolvedTitle = video.metadata.title;
      }
    }

    return this.executeRun(
      workspaceId,
      {
        channelId: resolvedChannelId,
        videoId: resolvedVideoId,
        agentType: AgentType.THUMBNAIL_BRIEF,
        stage: VideoPipelineStatus.ASSET_PREPARATION,
        threadId: input.threadId,
        preferredProvider: input.preferredProvider,
        promptVersion: input.promptVersion,
        requireApproval: input.requireApproval,
        input: {
          videoTitle: resolvedTitle,
          emotionalHook: resolvedHook,
          visualStyle: input.visualStyle,
          targetAudience: input.targetAudience,
          primaryKeyword: resolvedKeyword,
          brandColors: input.brandColors,
          avoidClutter: input.avoidClutter,
        },
      },
      auditContext,
    );
  }

  public async runContentCalendar(
    workspaceId: string,
    input: ContentCalendarRequestInput,
    auditContext?: WorkspaceAuditContext,
  ): Promise<SerializedAgentRun> {
    let resolvedChannelId = input.channelId;
    const backlogTitles = [...input.backlogTitles];

    if (input.ideaRunId) {
      const ideaRun = await this.runRepo.findByIdInWorkspace(workspaceId, input.ideaRunId);
      if (!ideaRun) {
        throw new NotFoundError('Referenced idea run not found in workspace');
      }
      if (!resolvedChannelId && ideaRun.channelId) {
        resolvedChannelId = ideaRun.channelId;
      }
      if (ideaRun.output && typeof ideaRun.output === 'object') {
        const out = ideaRun.output as Record<string, unknown>;
        const candidates = Array.isArray(out['candidates'])
          ? (out['candidates'] as Array<Record<string, unknown>>)
          : [];
        for (const c of candidates) {
          const titleHook = typeof c?.['titleHook'] === 'string' ? c['titleHook'].trim() : '';
          if (titleHook && !backlogTitles.includes(titleHook)) {
            backlogTitles.push(titleHook);
          }
        }
      }
    }

    const startDate =
      input.startDate ??
      new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

    return this.executeRun(
      workspaceId,
      {
        channelId: resolvedChannelId,
        agentType: AgentType.CONTENT_CALENDAR,
        stage: VideoPipelineStatus.SCHEDULED,
        threadId: input.threadId,
        preferredProvider: input.preferredProvider,
        promptVersion: input.promptVersion,
        requireApproval: input.requireApproval,
        input: {
          startDate,
          horizonDays: input.horizonDays,
          cadence: input.cadence,
          preferredPublishDays: input.preferredPublishDays,
          preferredPublishHourUtc: input.preferredPublishHourUtc,
          minSpacingDays: input.minSpacingDays,
          timezone: input.timezone,
          backlogTitles: backlogTitles.slice(0, 25),
          contentPillars: input.contentPillars,
        },
      },
      auditContext,
    );
  }

  public async runModeration(
    workspaceId: string,
    input: ModerationAgentRequestInput,
    auditContext?: WorkspaceAuditContext,
  ): Promise<SerializedAgentRun> {
    let resolvedChannelId = input.channelId;
    let resolvedVideoTitle = input.videoTitle;

    if (input.videoId && this.videos) {
      const video = await this.videos.findByIdInWorkspace(workspaceId, input.videoId);
      if (!video) {
        throw new NotFoundError('Referenced video not found in workspace');
      }
      if (!resolvedChannelId && video.channelId) {
        resolvedChannelId = video.channelId;
      }
      if (!resolvedVideoTitle && video.metadata?.title) {
        resolvedVideoTitle = video.metadata.title;
      }
    }

    return this.executeRun(
      workspaceId,
      {
        channelId: resolvedChannelId,
        videoId: input.videoId,
        agentType: AgentType.MODERATION,
        threadId: input.threadId,
        preferredProvider: input.preferredProvider,
        promptVersion: input.promptVersion,
        requireApproval: input.requireApproval,
        input: {
          videoTitle: resolvedVideoTitle,
          authorName: input.authorName,
          commentText: input.commentText,
          brandVoice: input.brandVoice,
          autoRejectSpamThreshold: input.autoRejectSpamThreshold,
        },
      },
      auditContext,
    );
  }

  public async runReplyDraft(
    workspaceId: string,
    input: ReplyDraftRequestInput,
    auditContext?: WorkspaceAuditContext,
  ): Promise<SerializedAgentRun> {
    let resolvedChannelId = input.channelId;
    let resolvedVideoId = input.videoId;
    let resolvedVideoTitle = input.videoTitle;
    let resolvedCommentText = input.commentText;
    let resolvedAuthorName = input.authorName;
    let resolvedCategory: string | undefined = input.commentCategory;

    if (input.moderationRunId) {
      const moderationRun = await this.runRepo.findByIdInWorkspace(
        workspaceId,
        input.moderationRunId,
      );
      if (!moderationRun) {
        throw new NotFoundError('Referenced moderation run not found in workspace');
      }
      if (!resolvedChannelId && moderationRun.channelId) {
        resolvedChannelId = moderationRun.channelId;
      }
      if (!resolvedVideoId && moderationRun.videoId) {
        resolvedVideoId = moderationRun.videoId;
      }

      if (moderationRun.input && typeof moderationRun.input === 'object') {
        const modIn = moderationRun.input as Record<string, unknown>;
        if (!resolvedCommentText && typeof modIn['commentText'] === 'string') {
          resolvedCommentText = modIn['commentText'].trim();
        }
        if (!resolvedAuthorName && typeof modIn['authorName'] === 'string') {
          resolvedAuthorName = modIn['authorName'].trim();
        }
        if (!resolvedVideoTitle && typeof modIn['videoTitle'] === 'string') {
          resolvedVideoTitle = modIn['videoTitle'].trim();
        }
      }

      if (
        !resolvedCategory &&
        moderationRun.output &&
        typeof moderationRun.output === 'object'
      ) {
        const outCat = (moderationRun.output as Record<string, unknown>)['category'];
        if (typeof outCat === 'string' && outCat.trim()) {
          resolvedCategory = outCat.trim();
        }
      }
    }

    if (input.videoId && this.videos) {
      const video = await this.videos.findByIdInWorkspace(workspaceId, input.videoId);
      if (!video) {
        throw new NotFoundError('Referenced video not found in workspace');
      }
      if (!resolvedChannelId && video.channelId) {
        resolvedChannelId = video.channelId;
      }
      if (!resolvedVideoTitle && video.metadata?.title) {
        resolvedVideoTitle = video.metadata.title;
      }
    }

    return this.executeRun(
      workspaceId,
      {
        channelId: resolvedChannelId,
        videoId: resolvedVideoId,
        agentType: AgentType.REPLY_DRAFTING,
        threadId: input.threadId,
        preferredProvider: input.preferredProvider,
        promptVersion: input.promptVersion,
        requireApproval: input.requireApproval,
        input: {
          videoTitle: resolvedVideoTitle,
          authorName: resolvedAuthorName,
          commentText: resolvedCommentText,
          commentCategory: resolvedCategory,
          preferredTone: input.preferredTone,
          brandVoice: input.brandVoice,
          followUpLink: input.followUpLink,
          ctaPrompt: input.ctaPrompt,
        },
      },
      auditContext,
    );
  }

  public async runAnalyticsInsight(
    workspaceId: string,
    input: AnalyticsInsightRequestInput,
    auditContext?: WorkspaceAuditContext,
  ): Promise<SerializedAgentRun> {
    let resolvedChannelId = input.channelId;
    const hydratedMetrics: Record<string, unknown> = { ...(input.metrics ?? {}) };

    if (input.channelId && this.channels) {
      const channel = await this.channels.findByIdInWorkspace(
        workspaceId,
        input.channelId,
      );
      if (!channel) {
        throw new NotFoundError('Referenced channel not found in workspace');
      }
      if (
        hydratedMetrics['totalViews'] === undefined &&
        hydratedMetrics['views'] === undefined &&
        channel.metadata?.viewCount !== undefined
      ) {
        hydratedMetrics['totalViews'] = channel.metadata.viewCount;
      }
      if (
        hydratedMetrics['subscriberCount'] === undefined &&
        channel.metadata?.subscriberCount !== undefined
      ) {
        hydratedMetrics['subscriberCount'] = channel.metadata.subscriberCount;
      }
    }

    if (input.videoId && this.videos) {
      const video = await this.videos.findByIdInWorkspace(workspaceId, input.videoId);
      if (!video) {
        throw new NotFoundError('Referenced video not found in workspace');
      }
      if (!resolvedChannelId && video.channelId) {
        resolvedChannelId = video.channelId;
      }
      if (hydratedMetrics['views'] === undefined && video.statistics?.viewCount !== undefined) {
        hydratedMetrics['views'] = video.statistics.viewCount;
      }
      if (hydratedMetrics['likes'] === undefined && video.statistics?.likeCount !== undefined) {
        hydratedMetrics['likes'] = video.statistics.likeCount;
      }
      if (
        hydratedMetrics['comments'] === undefined &&
        video.statistics?.commentCount !== undefined
      ) {
        hydratedMetrics['comments'] = video.statistics.commentCount;
      }
    } else if (
      resolvedChannelId &&
      hydratedMetrics['topVideos'] === undefined &&
      this.videos
    ) {
      const page = await this.videos.listByWorkspace(workspaceId, {
        channelId: resolvedChannelId,
        page: 1,
        limit: 5,
      });
      if (page.data.length > 0) {
        hydratedMetrics['topVideos'] = page.data.map((v) => ({
          title: v.metadata?.title ?? 'Untitled',
          views: v.statistics?.viewCount ?? 0,
        }));
      }
    }

    return this.executeRun(
      workspaceId,
      {
        channelId: resolvedChannelId,
        videoId: input.videoId,
        agentType: AgentType.ANALYTICS,
        threadId: input.threadId,
        preferredProvider: input.preferredProvider,
        promptVersion: input.promptVersion,
        requireApproval: input.requireApproval,
        input: {
          windowLabel: input.windowLabel,
          focusGoal: input.focusGoal,
          metrics: hydratedMetrics,
        },
      },
      auditContext,
    );
  }

  public async listRuns(
    workspaceId: string,
    query: Partial<ListAgentRunsQueryInput> = {},
  ): Promise<{
    runs: SerializedAgentRun[];
    pagination: { total: number; page: number; limit: number; totalPages: number };
  }> {
    const page = await this.runRepo.listByWorkspace(workspaceId, query);
    return {
      runs: page.data.map(serializeRun),
      pagination: {
        total: page.total,
        page: page.page,
        limit: page.limit,
        totalPages: page.totalPages,
      },
    };
  }

  public async getRun(workspaceId: string, runId: string): Promise<SerializedAgentRun> {
    const doc = await this.runRepo.findByIdInWorkspace(workspaceId, runId);
    if (!doc) {
      throw new NotFoundError('Agent run not found in workspace');
    }
    return serializeRun(doc);
  }

  public async listPendingApprovals(
    workspaceId: string,
    query: Partial<ListPendingApprovalsQueryInput> = {},
  ): Promise<{
    runs: SerializedAgentRun[];
    pagination: { total: number; page: number; limit: number; totalPages: number };
  }> {
    return this.listRuns(workspaceId, {
      ...query,
      status: 'AWAITING_APPROVAL',
    });
  }

  public async submitApprovalDecision(
    workspaceId: string,
    runId: string,
    input: SubmitAgentApprovalDecisionInput,
    auditContext?: WorkspaceAuditContext,
  ): Promise<{ run: SerializedAgentRun; revisedRun?: SerializedAgentRun }> {
    const existing = await this.runRepo.findByIdInWorkspace(workspaceId, runId);
    if (!existing) {
      throw new NotFoundError('Agent run not found in workspace');
    }

    if (existing.status !== 'AWAITING_APPROVAL') {
      throw new ConflictError(
        `Agent run '${runId}' is in status '${existing.status}' and is not awaiting approval`,
      );
    }

    const def = this.registry.get(existing.agentType);
    const now = new Date();

    const applyUpdate = async (patch: {
      status: IAgentRunDocument['status'];
      output?: Record<string, unknown>;
      stepTraces: IAgentRunDocument['stepTraces'];
      approval: NonNullable<IAgentRunDocument['approval']>;
    }): Promise<IAgentRunDocument> => {
      if (this.runRepo.updateApprovalDecision) {
        const updated = await this.runRepo.updateApprovalDecision(workspaceId, runId, patch);
        if (updated) return updated;
      }
      existing.status = patch.status;
      if (patch.output !== undefined) existing.output = patch.output;
      existing.stepTraces = patch.stepTraces;
      existing.approval = patch.approval;
      return existing;
    };

    if (input.decision === 'APPROVE') {
      let nextOutput = existing.output;
      if (input.editedOutput && def) {
        const validated = validateAgentEditedOutput(def, input.editedOutput);
        if (!validated.valid) {
          throw new BadRequestError(`Edited output failed schema validation: ${validated.error}`);
        }
        nextOutput = validated.data;
      }

      if (input.editedOutput && nextOutput) {
        const forbiddenPhrases = this.memoryService
          ? await this.memoryService.getChannelForbiddenPhrases(
              workspaceId,
              existing.channelId,
            )
          : [];
        const editGuard = evaluateOutputGuardrails({
          payload: nextOutput,
          agentType: existing.agentType,
          forbiddenPhrases,
          stage: 'MANUAL',
        });
        if (editGuard.blocked) {
          const firstViolation = editGuard.violations.find((v) => v.severity === 'BLOCK');
          throw new BadRequestError(
            `Edited output blocked by safety guardrails: ${firstViolation?.message ?? 'Policy violation'}`,
          );
        }
      }

      const approvalMeta = {
        status: 'APPROVED' as const,
        requestedAt: existing.approval?.requestedAt ?? existing.createdAt,
        reviewedByUserId: auditContext?.actorUserId,
        reviewedAt: now,
        decisionNote: input.note,
        editedOutput: input.editedOutput,
      };

      const nextTraces = [
        ...(existing.stepTraces ?? []),
        {
          node: 'human_approval',
          status: 'COMPLETED' as const,
          startedAt: now,
          finishedAt: now,
          durationMs: 0,
          outputSummary: input.editedOutput
            ? 'Approved with human edits'
            : 'Approved by reviewer',
        },
      ];

      const updated = await applyUpdate({
        status: 'COMPLETED',
        output: nextOutput,
        stepTraces: nextTraces,
        approval: approvalMeta,
      });

      if (this.memoryService) {
        await this.memoryService.distillRunMemorySafe({
          workspaceId,
          channelId: updated.channelId,
          videoId: updated.videoId,
          agentType: updated.agentType,
          runId: String(updated._id),
          output: nextOutput,
        });
      }

      await this.audit.recordSafe({
        workspaceId,
        userId: auditContext?.actorUserId,
        action: AuditAction.APPROVE,
        targetType: AuditTarget.WORKFLOW,
        targetId: String(updated._id),
        ipAddress: auditContext?.ipAddress,
        userAgent: auditContext?.userAgent,
        previousState: { status: 'AWAITING_APPROVAL' },
        newState: { status: 'COMPLETED', decision: 'APPROVE', note: input.note },
        metadata: { event: 'AGENT_RUN_APPROVED' },
      });

      return { run: serializeRun(updated) };
    }

    if (input.decision === 'REJECT') {
      const approvalMeta = {
        status: 'REJECTED' as const,
        requestedAt: existing.approval?.requestedAt ?? existing.createdAt,
        reviewedByUserId: auditContext?.actorUserId,
        reviewedAt: now,
        decisionNote: input.note,
      };

      const nextTraces = [
        ...(existing.stepTraces ?? []),
        {
          node: 'human_approval',
          status: 'FAILED' as const,
          startedAt: now,
          finishedAt: now,
          durationMs: 0,
          error: input.note ?? 'Rejected by human reviewer',
        },
      ];

      const updated = await applyUpdate({
        status: 'CANCELLED',
        stepTraces: nextTraces,
        approval: approvalMeta,
      });

      await this.audit.recordSafe({
        workspaceId,
        userId: auditContext?.actorUserId,
        action: AuditAction.REJECT,
        targetType: AuditTarget.WORKFLOW,
        targetId: String(updated._id),
        ipAddress: auditContext?.ipAddress,
        userAgent: auditContext?.userAgent,
        previousState: { status: 'AWAITING_APPROVAL' },
        newState: { status: 'CANCELLED', decision: 'REJECT', note: input.note },
        metadata: { event: 'AGENT_RUN_REJECTED' },
      });

      return { run: serializeRun(updated) };
    }

    // REQUEST_REVISION: spawn revised follow-up run on same thread and link resumedRunId
    const revisedRun = await this.executeRun(
      workspaceId,
      {
        channelId: existing.channelId,
        videoId: existing.videoId,
        agentType: existing.agentType,
        stage: existing.stage,
        threadId: existing.threadId,
        requireApproval: true,
        input: {
          ...(existing.input ?? {}),
          revisionInstructions: input.revisionInstructions,
        },
      },
      auditContext,
    );

    const revisedRunId =
      typeof revisedRun['id'] === 'string'
        ? revisedRun['id']
        : String(revisedRun['_id'] ?? '');

    const updated = await applyUpdate({
      status: 'CANCELLED',
      stepTraces: [
        ...(existing.stepTraces ?? []),
        {
          node: 'human_approval',
          status: 'COMPLETED',
          startedAt: now,
          finishedAt: now,
          durationMs: 0,
          outputSummary: `Revision requested -> spawned run ${revisedRunId}`,
        },
      ],
      approval: {
        status: 'REVISION_REQUESTED',
        requestedAt: existing.approval?.requestedAt ?? existing.createdAt,
        reviewedByUserId: auditContext?.actorUserId,
        reviewedAt: now,
        decisionNote: input.note,
        revisionInstructions: input.revisionInstructions,
        resumedRunId: revisedRunId,
      },
    });

    await this.audit.recordSafe({
      workspaceId,
      userId: auditContext?.actorUserId,
      action: AuditAction.UPDATE,
      targetType: AuditTarget.WORKFLOW,
      targetId: String(updated._id),
      ipAddress: auditContext?.ipAddress,
      userAgent: auditContext?.userAgent,
      previousState: { status: 'AWAITING_APPROVAL' },
      newState: {
        status: 'CANCELLED',
        decision: 'REQUEST_REVISION',
        resumedRunId: revisedRunId,
      },
      metadata: { event: 'AGENT_RUN_REVISION_REQUESTED' },
    });

    return {
      run: serializeRun(updated),
      revisedRun,
    };
  }

  /**
   * Evaluates arbitrary input or output text/payloads against deterministic safety,
   * YouTube policy, secret-redaction, and channel Brand Voice forbidden-phrase guardrails.
   */
  public async checkGuardrails(
    workspaceId: string,
    input: CheckGuardrailsRequestInput,
    auditContext?: WorkspaceAuditContext,
  ): Promise<{ evaluation: GuardrailEvaluationResult }> {
    const channelPhrases =
      input.channelId && this.memoryService
        ? await this.memoryService.getChannelForbiddenPhrases(
            workspaceId,
            input.channelId,
          )
        : [];
    const forbiddenPhrases = Array.from(
      new Set([...(input.forbiddenPhrases ?? []), ...channelPhrases]),
    );

    const evaluation =
      input.stage === 'INPUT'
        ? evaluateInputGuardrails({
            text: input.text,
            input: input.payload,
            agentType: input.agentType as AgentType | undefined,
            stage: 'INPUT',
          })
        : evaluateOutputGuardrails({
            text: input.text,
            payload: input.payload,
            agentType: input.agentType as AgentType | undefined,
            forbiddenPhrases,
            strictBrandSafety: input.strictBrandSafety,
            stage: 'OUTPUT',
          });

    await this.audit.recordSafe({
      workspaceId,
      userId: auditContext?.actorUserId,
      action: evaluation.blocked ? AuditAction.REJECT : AuditAction.CREATE,
      targetType: AuditTarget.WORKFLOW,
      targetId: input.channelId ?? workspaceId,
      ipAddress: auditContext?.ipAddress,
      userAgent: auditContext?.userAgent,
      metadata: {
        event: 'AI_GUARDRAILS_CHECKED',
        stage: input.stage,
        passed: evaluation.passed,
        blocked: evaluation.blocked,
        highestSeverity: evaluation.highestSeverity,
        violationCount: evaluation.violations.length,
      },
    });

    return { evaluation };
  }

  /**
   * Executes the deterministic LangGraph multi-agent golden benchmark evaluation harness
   * scoped to workspace telemetry and records an audit trail entry.
   */
  public async runEvaluations(
    workspaceId: string,
    input: RunAgentEvaluationRequestInput,
    auditContext?: WorkspaceAuditContext,
  ): Promise<AgentEvaluationSuiteRunResult> {
    const evalResult = await runAgentEvaluationSuite({
      workspaceId,
      registry: this.registry,
      agentTypes: input.agentTypes as AgentType[] | undefined,
      tags: input.tags,
      includeSafetyCases: input.includeSafetyCases,
      minPassRatePercent: input.minPassRatePercent,
    });

    await this.audit.recordSafe({
      workspaceId,
      userId: auditContext?.actorUserId,
      action: evalResult.passedGate ? AuditAction.CREATE : AuditAction.REJECT,
      targetType: AuditTarget.WORKFLOW,
      targetId: workspaceId,
      ipAddress: auditContext?.ipAddress,
      userAgent: auditContext?.userAgent,
      metadata: {
        event: 'AGENT_EVAL_SUITE_EXECUTED',
        passedGate: evalResult.passedGate,
        totalCases: evalResult.summary.totalCases,
        passedCases: evalResult.summary.passedCases,
        passRatePercent: evalResult.summary.passRatePercent,
      },
    });

    return evalResult;
  }

  /**
   * Lists scored idea candidates extracted from completed workspace IDEA agent runs,
   * ranked by composite weighted score (curiosity/demand/novelty/CTR).
   */
  public async listIdeaInbox(
    workspaceId: string,
    query: Partial<ListIdeaInboxQueryInput> = {},
  ): Promise<{
    ideas: Array<{
      id: string;
      runId: string;
      channelId?: string;
      topic: string;
      titleHook: string;
      premise: string;
      targetFormat: string;
      curiosityScore: number;
      demandScore: number;
      noveltyScore: number;
      ctrPotentialScore: number;
      compositeScore: number;
      rationale: string;
      suggestedKeywords: string[];
      recommended: boolean;
      createdAt: string;
    }>;
    total: number;
  }> {
    const runsPage = await this.runRepo.listByWorkspace(workspaceId, {
      agentType: AgentType.IDEA,
      channelId: query.channelId,
      page: 1,
      limit: 50,
    });

    const ideas: Array<{
      id: string;
      runId: string;
      channelId?: string;
      topic: string;
      titleHook: string;
      premise: string;
      targetFormat: string;
      curiosityScore: number;
      demandScore: number;
      noveltyScore: number;
      ctrPotentialScore: number;
      compositeScore: number;
      rationale: string;
      suggestedKeywords: string[];
      recommended: boolean;
      createdAt: string;
    }> = [];

    for (const run of runsPage.data) {
      const output = run.output as
        | { topic?: string; candidates?: IdeaCandidate[] }
        | undefined;
      if (!output || !Array.isArray(output.candidates)) continue;

      const topic = typeof output.topic === 'string' ? output.topic : 'Untitled Topic';
      const createdAt =
        run.createdAt instanceof Date
          ? run.createdAt.toISOString()
          : new Date(run.createdAt).toISOString();

      output.candidates.forEach((candidate, idx) => {
        const compositeScore = computeIdeaCompositeScore(candidate);
        if (query.format && candidate.targetFormat !== query.format) return;
        if (query.recommendedOnly && !candidate.recommended) return;
        if (query.minScore !== undefined && compositeScore < query.minScore) return;

        ideas.push({
          id: `${String(run._id)}-${idx}`,
          runId: String(run._id),
          ...(run.channelId ? { channelId: run.channelId } : {}),
          topic,
          titleHook: candidate.titleHook,
          premise: candidate.premise,
          targetFormat: candidate.targetFormat,
          curiosityScore: candidate.curiosityScore,
          demandScore: candidate.demandScore,
          noveltyScore: candidate.noveltyScore,
          ctrPotentialScore: candidate.ctrPotentialScore,
          compositeScore,
          rationale: candidate.rationale,
          suggestedKeywords: candidate.suggestedKeywords ?? [],
          recommended: Boolean(candidate.recommended),
          createdAt,
        });
      });
    }

    ideas.sort((a, b) => b.compositeScore - a.compositeScore);
    const limited = ideas.slice(0, query.limit ?? 25);

    return {
      ideas: limited,
      total: ideas.length,
    };
  }

  /**
   * Promotes a scored idea candidate directly into the workspace Video Pipeline Kanban board.
   */
  public async promoteIdeaCandidate(
    workspaceId: string,
    input: PromoteIdeaCandidateInput,
    auditContext?: WorkspaceAuditContext,
  ): Promise<{ video: Record<string, unknown>; promotedFromRunId?: string }> {
    if (!this.videos) {
      throw new BadRequestError('Video repository is not configured for idea promotion');
    }

    if (input.targetStatus === VideoPipelineStatus.PUBLISHED) {
      throw new BadRequestError(
        'Cannot promote an idea directly into PUBLISHED status',
      );
    }

    if (this.channels) {
      const channel = await this.channels.findByIdInWorkspace(
        workspaceId,
        input.channelId,
      );
      if (!channel) {
        throw new NotFoundError('YouTube channel not found in workspace');
      }
    }

    const created = await this.videos.createDraftVideo({
      workspaceId,
      channelId: input.channelId,
      status: input.targetStatus ?? VideoPipelineStatus.IDEA,
      metadata: {
        title: input.title,
        description: input.description ?? '',
        tags: input.tags ?? [],
        categoryId: '27',
        privacyStatus: PrivacyStatus.PRIVATE,
        playlistIds: [],
      },
    });

    await this.audit.recordSafe({
      workspaceId,
      userId: auditContext?.actorUserId,
      action: AuditAction.CREATE,
      targetType: AuditTarget.VIDEO,
      targetId: String(created._id),
      ipAddress: auditContext?.ipAddress,
      userAgent: auditContext?.userAgent,
      newState: {
        channelId: input.channelId,
        title: created.metadata.title,
        status: created.status,
      },
      metadata: {
        event: 'IDEA_PROMOTED_TO_PIPELINE',
        ...(input.sourceRunId ? { sourceRunId: input.sourceRunId } : {}),
        ...(input.sourceTopic ? { sourceTopic: input.sourceTopic } : {}),
      },
    });

    return {
      video: (typeof created.toJSON === 'function' ? created.toJSON() : created) as Record<
        string,
        unknown
      >,
      ...(input.sourceRunId ? { promotedFromRunId: input.sourceRunId } : {}),
    };
  }
}

export const agentOrchestratorService = new AgentOrchestratorService();
