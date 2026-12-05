import { beforeEach, describe, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import {
  PrivacyStatus,
  QueueName,
  SubscriptionTier,
  UserRole,
  type AiUsageSummaryQueryInput,
  type ListAgentRunsQueryInput,
  type ListN8nTriggerSubscriptionsQueryInput,
  type ListPromptTemplatesQueryInput,
  type ListScheduledTasksQueryInput,
  type ListWebhookDeliveriesQueryInput,
  type PromptVersion,
  type UpdateN8nTriggerSubscriptionInput,
  type WebhookDeliveryDirection,
  type WebhookEventType,
} from '@yt-studio/shared';
import {
  DeterministicMockLlmProvider,
  LlmClientRouter,
  WorkspaceScopedCheckpointer,
  defaultAgentRegistry,
} from '@yt-studio/agents';
import { AgentRunModel, type IAgentRunDocument } from '../models/agent-run.model.js';
import {
  AiGenerationAuditModel,
  type IAiGenerationAuditDocument,
} from '../models/ai-generation-audit.model.js';
import { AuditLogModel, type IAuditLogDocument } from '../models/audit-log.model.js';
import { ChannelModel, type IChannelDocument } from '../models/channel.model.js';
import { BackgroundJobModel, type IBackgroundJobDocument } from '../models/job.model.js';
import {
  N8nTriggerSubscriptionModel,
  type IN8nTriggerSubscriptionDocument,
} from '../models/n8n-trigger-subscription.model.js';
import {
  PromptTemplateModel,
  type IPromptTemplateDocument,
} from '../models/prompt-template.model.js';
import {
  ScheduledTaskModel,
  type IScheduledTaskDocument,
} from '../models/schedule.model.js';
import { VideoModel, type IVideoDocument } from '../models/video.model.js';
import {
  WebhookDeliveryModel,
  type IWebhookDeliveryDocument,
} from '../models/webhook-delivery.model.js';
import { WorkspaceModel, type IWorkspaceDocument } from '../models/workspace.model.js';
import {
  type CreateAgentRunRecord,
  type IAgentRunRepository,
  type UpdateAgentRunApprovalPatch,
} from '../repositories/agent-run.repository.js';
import {
  computeAiUsageSummaryFromDocs,
  type CreateAiGenerationAuditRecord,
  type IAiGenerationAuditRepository,
} from '../repositories/ai-generation-audit.repository.js';
import {
  type AuditLogPage,
  type CreateAuditLogRecord,
  type IAuditLogRepository,
} from '../repositories/audit-log.repository.js';
import { type PaginatedResult } from '../repositories/base.repository.js';
import {
  type ChannelSettingsPatch,
  type ChannelSyncStatePatch,
  type IChannelRepository,
  type UpsertConnectedChannelRecord,
} from '../repositories/channel.repository.js';
import {
  computeObservabilityDetailsFromDocs,
  createEmptyJobStatusCounts,
  type CreateBackgroundJobRecord,
  type IJobRepository,
} from '../repositories/job.repository.js';
import {
  type CreateN8nTriggerSubscriptionRecord,
  type IN8nTriggerSubscriptionRepository,
} from '../repositories/n8n-trigger-subscription.repository.js';
import {
  type CreatePromptTemplateRecord,
  type IPromptTemplateRepository,
} from '../repositories/prompt-template.repository.js';
import {
  type CreateScheduledTaskRecord,
  type IScheduledTaskRepository,
  type RecordScheduleExecutionInput,
  type UpdateScheduledTaskPatch,
} from '../repositories/schedule.repository.js';
import {
  type CreateDraftVideoRecord,
  type IVideoRepository,
  type ListVideosFilter,
  type UpdateUploadSessionPatch,
  type UpsertSyncedVideoRecord,
} from '../repositories/video.repository.js';
import {
  type CreateWebhookDeliveryRecord,
  type IWebhookDeliveryRepository,
} from '../repositories/webhook-delivery.repository.js';
import {
  type CreateWorkspaceRecord,
  type IWorkspaceRepository,
} from '../repositories/workspace.repository.js';
import { N8nController } from '../controllers/n8n.controller.js';
import { errorMiddleware } from '../middlewares/error.middleware.js';
import { requestIdMiddleware } from '../middlewares/request-id.middleware.js';
import { createRequireWorkspaceMember } from '../middlewares/workspace.middleware.js';
import { createN8nRouter } from '../routes/n8n.routes.js';
import { AgentOrchestratorService } from '../services/agent-orchestrator.service.js';
import { AuditService } from '../services/audit.service.js';
import { ChannelSyncService } from '../services/channel-sync.service.js';
import { type IChannelTokenService } from '../services/channel-token.service.js';
import { JobLifecycleService } from '../services/job-lifecycle.service.js';
import { LlmCostTrackingService } from '../services/llm-cost-tracking.service.js';
import { N8nClientService } from '../services/n8n-client.service.js';
import { N8nTriggerDispatcherService } from '../services/n8n-trigger-dispatcher.service.js';
import { N8nWebhookService } from '../services/n8n-webhook.service.js';
import { PromptRegistryService } from '../services/prompt-registry.service.js';
import { InMemoryQuotaStore } from '../services/quota-store.js';
import { QuotaTrackerService } from '../services/quota-tracker.service.js';
import { SchedulerService } from '../services/scheduler.service.js';
import {
  InMemoryVideoCacheStore,
  VideoCacheService,
} from '../services/video-cache.service.js';
import { VideoPublishService } from '../services/video-publish.service.js';
import { VideoSyncService } from '../services/video-sync.service.js';
import { YouTubeClientService } from '../services/youtube-client.service.js';
import { signAccessToken } from '../utils/jwt.js';

class InMemoryTriggerSubRepository implements IN8nTriggerSubscriptionRepository {
  public subs: IN8nTriggerSubscriptionDocument[] = [];
  public async createSubscription(data: CreateN8nTriggerSubscriptionRecord) {
    const doc = new N8nTriggerSubscriptionModel({
      ...data,
      triggerCount: 0,
      isDeleted: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    this.subs.push(doc);
    return doc;
  }
  public async findByIdInWorkspace(workspaceId: string, subscriptionId: string) {
    return (
      this.subs.find(
        (s) => String(s._id) === subscriptionId && s.workspaceId === workspaceId && !s.isDeleted,
      ) ?? null
    );
  }
  public async findByNameInWorkspace(workspaceId: string, name: string) {
    return (
      this.subs.find(
        (s) => s.workspaceId === workspaceId && s.name === name.trim() && !s.isDeleted,
      ) ?? null
    );
  }
  public async listByWorkspace(
    workspaceId: string,
    query: Partial<ListN8nTriggerSubscriptionsQueryInput> = {},
  ): Promise<PaginatedResult<IN8nTriggerSubscriptionDocument>> {
    const filtered = this.subs.filter((s) => {
      if (s.workspaceId !== workspaceId || s.isDeleted) return false;
      if (query.channelId && s.channelId !== query.channelId) return false;
      if (query.eventType && !s.eventTypes.includes(query.eventType)) return false;
      if (query.enabled !== undefined && s.enabled !== query.enabled) return false;
      return true;
    });
    return {
      data: filtered,
      total: filtered.length,
      page: query.page ?? 1,
      limit: query.limit ?? 20,
      totalPages: 1,
    };
  }
  public async updateInWorkspace(
    workspaceId: string,
    subscriptionId: string,
    patch: UpdateN8nTriggerSubscriptionInput,
  ) {
    const doc = await this.findByIdInWorkspace(workspaceId, subscriptionId);
    if (!doc) return null;
    if (patch.name !== undefined) doc.name = patch.name;
    if (patch.eventTypes !== undefined) doc.eventTypes = patch.eventTypes;
    if (patch.webhookPath !== undefined) doc.webhookPath = patch.webhookPath;
    if (patch.enabled !== undefined) doc.enabled = patch.enabled;
    if (patch.workflowId !== undefined) doc.workflowId = patch.workflowId;
    doc.updatedAt = new Date();
    return doc;
  }
  public async softDeleteInWorkspace(workspaceId: string, subscriptionId: string) {
    const doc = await this.findByIdInWorkspace(workspaceId, subscriptionId);
    if (!doc) return null;
    doc.isDeleted = true;
    doc.enabled = false;
    return doc;
  }
  public async findMatchingActive(
    workspaceId: string,
    eventType: WebhookEventType,
    channelId?: string,
  ) {
    return this.subs.filter(
      (s) =>
        s.workspaceId === workspaceId &&
        s.enabled &&
        !s.isDeleted &&
        s.eventTypes.includes(eventType) &&
        (!s.channelId || s.channelId === channelId),
    );
  }
  public async recordTriggered(subscriptionId: string, eventId: string, triggeredAt: Date) {
    const doc = this.subs.find((s) => String(s._id) === subscriptionId);
    if (doc) {
      doc.triggerCount += 1;
      doc.lastEventId = eventId;
      doc.lastTriggeredAt = triggeredAt;
    }
  }
}

class InMemoryWebhookDeliveryRepository implements IWebhookDeliveryRepository {
  public deliveries: IWebhookDeliveryDocument[] = [];
  public async createDelivery(data: CreateWebhookDeliveryRecord) {
    const doc = new WebhookDeliveryModel({
      ...data,
      attempts: data.attempts ?? 1,
      isDeleted: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    this.deliveries.push(doc);
    return doc;
  }
  public async findByEventId(
    workspaceId: string,
    direction: WebhookDeliveryDirection,
    eventId: string,
  ) {
    return (
      this.deliveries.find(
        (d) =>
          d.workspaceId === workspaceId &&
          d.direction === direction &&
          d.eventId === eventId &&
          !d.isDeleted,
      ) ?? null
    );
  }
  public async listByWorkspace(
    workspaceId: string,
    query: Partial<ListWebhookDeliveriesQueryInput> = {},
  ): Promise<PaginatedResult<IWebhookDeliveryDocument>> {
    const filtered = this.deliveries.filter(
      (d) => d.workspaceId === workspaceId && !d.isDeleted,
    );
    return {
      data: filtered,
      total: filtered.length,
      page: query.page ?? 1,
      limit: query.limit ?? 20,
      totalPages: 1,
    };
  }
}

class InMemoryAuditLogRepository implements IAuditLogRepository {
  public entries: IAuditLogDocument[] = [];
  public async createEntry(data: CreateAuditLogRecord): Promise<IAuditLogDocument> {
    const doc = new AuditLogModel({ ...data, createdAt: new Date() });
    this.entries.push(doc);
    return doc;
  }
  public async findById(): Promise<IAuditLogDocument | null> {
    return null;
  }
  public async findManyByWorkspace(): Promise<AuditLogPage> {
    return { data: [], total: 0, page: 1, limit: 20, totalPages: 0 };
  }
}

class InMemoryWorkspaceRepository implements IWorkspaceRepository {
  public workspaces: IWorkspaceDocument[] = [];
  public async findById(id: string) {
    return this.workspaces.find((w) => String(w._id) === id && !w.isDeleted) ?? null;
  }
  public async findBySlug() {
    return null;
  }
  public async existsBySlug() {
    return false;
  }
  public async findAllForUser() {
    return [];
  }
  public async createWorkspace(data: CreateWorkspaceRecord) {
    const doc = new WorkspaceModel(data);
    this.workspaces.push(doc);
    return doc;
  }
  public async updateWorkspace() {
    return null;
  }
  public async addMember() {
    return null;
  }
  public async updateMemberRole() {
    return null;
  }
  public async removeMember() {
    return null;
  }
  public async softDeleteWorkspace() {
    return false;
  }
}

class InMemoryChannelRepository implements IChannelRepository {
  public channels: IChannelDocument[] = [];
  public async findById(id: string) {
    return this.channels.find((c) => String(c._id) === id && !c.isDeleted) ?? null;
  }
  public async findByIdInWorkspace(workspaceId: string, channelId: string) {
    return (
      this.channels.find(
        (c) => String(c._id) === channelId && c.workspaceId === workspaceId && !c.isDeleted,
      ) ?? null
    );
  }
  public async findByIdInWorkspaceWithCredentials(w: string, c: string) {
    return this.findByIdInWorkspace(w, c);
  }
  public async findByIdWithCredentials(id: string) {
    return this.findById(id);
  }
  public async findByWorkspaceAndYoutubeId() {
    return null;
  }
  public async listByWorkspace() {
    return [];
  }
  public async upsertConnectedChannel(_d: UpsertConnectedChannelRecord): Promise<IChannelDocument> {
    throw new Error('not needed');
  }
  public async updateChannelSettings(_w: string, _c: string, _p: ChannelSettingsPatch) {
    return null;
  }
  public async updateChannelCredentials() {
    return null;
  }
  public async markChannelAuthError() {
    return null;
  }
  public async updateSyncState(_w: string, _c: string, _p: ChannelSyncStatePatch) {
    return null;
  }
  public async setDefaultChannel() {
    return null;
  }
  public async softDeleteChannel() {
    return null;
  }
}

class InMemoryVideoRepository implements IVideoRepository {
  public videos: IVideoDocument[] = [];
  public async findByIdInWorkspace(workspaceId: string, videoId: string) {
    return (
      this.videos.find(
        (v) => String(v._id) === videoId && v.workspaceId === workspaceId && !v.isDeleted,
      ) ?? null
    );
  }
  public async findByYouTubeIdInWorkspace(workspaceId: string, youtubeVideoId: string) {
    return (
      this.videos.find(
        (v) =>
          v.workspaceId === workspaceId &&
          v.youtubeVideoId === youtubeVideoId &&
          !v.isDeleted,
      ) ?? null
    );
  }
  public async listByWorkspace(
    _w: string,
    _f?: ListVideosFilter,
  ): Promise<PaginatedResult<IVideoDocument>> {
    return { data: [], total: 0, page: 1, limit: 20, totalPages: 1 };
  }
  public async listScheduledByWorkspace(): Promise<PaginatedResult<IVideoDocument>> {
    return { data: [], total: 0, page: 1, limit: 20, totalPages: 1 };
  }
  public async findDueScheduledVideos() {
    return [];
  }
  public async createDraftVideo(_d: CreateDraftVideoRecord): Promise<IVideoDocument> {
    throw new Error('not needed');
  }
  public async updateUploadSessionState(
    workspaceId: string,
    videoId: string,
    patch: UpdateUploadSessionPatch,
  ) {
    const doc = await this.findByIdInWorkspace(workspaceId, videoId);
    if (!doc) return null;
    if (patch.status) doc.status = patch.status;
    if (patch.metadata) doc.metadata = patch.metadata;
    if (patch.publishedAt) doc.publishedAt = patch.publishedAt;
    return doc;
  }
  public async upsertSyncedVideo(data: UpsertSyncedVideoRecord) {
    const existing = await this.findByYouTubeIdInWorkspace(
      data.workspaceId,
      data.youtubeVideoId,
    );
    if (existing) {
      existing.status = data.status;
      existing.metadata = data.metadata;
      return existing;
    }
    const created = new VideoModel({ ...data, isDeleted: false });
    this.videos.push(created);
    return created;
  }
}

class InMemoryAgentRunRepository implements IAgentRunRepository {
  public runs: IAgentRunDocument[] = [];
  public async createRun(data: CreateAgentRunRecord) {
    const doc = new AgentRunModel({
      ...data,
      isDeleted: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    this.runs.push(doc);
    return doc;
  }
  public async findByIdInWorkspace() {
    return null;
  }
  public async listByWorkspace(
    _w: string,
    _q?: Partial<ListAgentRunsQueryInput>,
  ): Promise<PaginatedResult<IAgentRunDocument>> {
    return { data: [], total: 0, page: 1, limit: 20, totalPages: 1 };
  }
  public async updateApprovalDecision(
    _w: string,
    _r: string,
    _p: UpdateAgentRunApprovalPatch,
  ) {
    return null;
  }
}

class InMemoryAiAuditRepository implements IAiGenerationAuditRepository {
  public audits: IAiGenerationAuditDocument[] = [];
  public async createAudit(data: CreateAiGenerationAuditRecord) {
    const doc = new AiGenerationAuditModel({ ...data, isDeleted: false });
    this.audits.push(doc);
    return doc;
  }
  public async findByIdInWorkspace() {
    return null;
  }
  public async listByWorkspace(): Promise<PaginatedResult<IAiGenerationAuditDocument>> {
    return { data: [], total: 0, page: 1, limit: 20, totalPages: 1 };
  }
  public async summarizeUsageInWorkspace(
    workspaceId: string,
    query: Partial<AiUsageSummaryQueryInput> = {},
  ) {
    return computeAiUsageSummaryFromDocs(this.audits, workspaceId, query);
  }
}

class InMemoryPromptRepository implements IPromptTemplateRepository {
  public async createTemplate(data: CreatePromptTemplateRecord) {
    return new PromptTemplateModel({ ...data, isDeleted: false });
  }
  public async findByIdInWorkspace() {
    return null;
  }
  public async findByKeyInWorkspace() {
    return null;
  }
  public async listByWorkspace(
    _w: string,
    _q?: Partial<ListPromptTemplatesQueryInput>,
  ): Promise<PaginatedResult<IPromptTemplateDocument>> {
    return { data: [], total: 0, page: 1, limit: 20, totalPages: 1 };
  }
  public async appendVersionInWorkspace(
    _w: string,
    _t: string,
    _v: PromptVersion,
    _a: boolean,
  ) {
    return null;
  }
  public async activateVersionInWorkspace() {
    return null;
  }
  public async softDeleteInWorkspace() {
    return null;
  }
}

class InMemoryScheduledTaskRepository implements IScheduledTaskRepository {
  public tasks: IScheduledTaskDocument[] = [];
  public async createTask(data: CreateScheduledTaskRecord) {
    const doc = new ScheduledTaskModel({ ...data, runCount: 0, isDeleted: false });
    this.tasks.push(doc);
    return doc;
  }
  public async findByIdInWorkspace(workspaceId: string, scheduleId: string) {
    return (
      this.tasks.find(
        (t) => String(t._id) === scheduleId && t.workspaceId === workspaceId && !t.isDeleted,
      ) ?? null
    );
  }
  public async findByNameInWorkspace() {
    return null;
  }
  public async listByWorkspace(
    _w: string,
    _q?: Partial<ListScheduledTasksQueryInput>,
  ): Promise<PaginatedResult<IScheduledTaskDocument>> {
    return { data: [], total: 0, page: 1, limit: 20, totalPages: 1 };
  }
  public async updateTaskInWorkspace(
    _w: string,
    _s: string,
    _p: UpdateScheduledTaskPatch,
  ) {
    return null;
  }
  public async findDueTasks() {
    return [];
  }
  public async recordExecution(scheduleId: string, exec: RecordScheduleExecutionInput) {
    const existing = this.tasks.find((t) => String(t._id) === scheduleId);
    if (existing) {
      existing.lastRunAt = exec.executedAt;
      existing.nextRunAt = exec.nextRunAt;
      existing.runCount += 1;
    }
    return existing ?? null;
  }
  public async softDeleteInWorkspace() {
    return null;
  }
  public async countEnabledSummaryInWorkspace() {
    return { enabled: 0, disabled: 0, total: 0 };
  }
}

class InMemoryJobRepository implements IJobRepository {
  public jobs: IBackgroundJobDocument[] = [];
  public async createJob(data: CreateBackgroundJobRecord) {
    const doc = new BackgroundJobModel({ ...data });
    this.jobs.push(doc);
    return doc;
  }
  public async findByIdInWorkspace() {
    return null;
  }
  public async findByIdempotencyKey() {
    return null;
  }
  public async listByWorkspace() {
    return { data: [], total: 0, page: 1, limit: 20, totalPages: 1 };
  }
  public async markActive() {
    return null;
  }
  public async updateProgress() {
    return null;
  }
  public async markCompleted() {
    return null;
  }
  public async recordAttemptFailure() {
    return null;
  }
  public async requeueForRetry() {
    return null;
  }
  public async markCancelledInWorkspace() {
    return null;
  }
  public async markDeadLettered() {
    return null;
  }
  public async findRetryDueJobs() {
    return [];
  }
  public async getWorkspaceJobMetrics() {
    return {
      total: 0,
      byStatus: createEmptyJobStatusCounts(),
      byQueue: Object.values(QueueName).reduce(
        (acc, q) => {
          acc[q] = { total: 0, byStatus: createEmptyJobStatusCounts() };
          return acc;
        },
        {} as Record<QueueName, { total: number; byStatus: ReturnType<typeof createEmptyJobStatusCounts> }>,
      ),
    };
  }
  public async getWorkspaceObservabilityDetails(w: string, sb: Date, now: Date = new Date()) {
    return computeObservabilityDetailsFromDocs(this.jobs, w, sb, now);
  }
}

describe('Phase 67: Workflow trigger events (new video, comment, schedule)', () => {
  let app: express.Express;
  let workspaceRepo: InMemoryWorkspaceRepository;
  let channelRepo: InMemoryChannelRepository;
  let videoRepo: InMemoryVideoRepository;
  let scheduleRepo: InMemoryScheduledTaskRepository;
  let subRepo: InMemoryTriggerSubRepository;
  let dispatcher: N8nTriggerDispatcherService;
  let workspaceId: string;
  let channelId: string;
  let ownerToken: string;
  let viewerToken: string;
  let firedEvents: Array<{ url: string; eventType: string; data: Record<string, unknown> }>;

  beforeEach(async () => {
    workspaceRepo = new InMemoryWorkspaceRepository();
    channelRepo = new InMemoryChannelRepository();
    videoRepo = new InMemoryVideoRepository();
    scheduleRepo = new InMemoryScheduledTaskRepository();
    subRepo = new InMemoryTriggerSubRepository();
    firedEvents = [];

    const ws = await workspaceRepo.createWorkspace({
      name: 'Trigger Events Studio',
      slug: 'trigger-events-studio',
      ownerId: 'owner-67',
      tier: SubscriptionTier.PRO,
      members: [
        { userId: 'owner-67', role: UserRole.OWNER, joinedAt: new Date() },
        { userId: 'viewer-67', role: UserRole.VIEWER, joinedAt: new Date() },
      ],
      quotaConfig: {
        dailyQuotaLimit: 10000,
        reservedUploadQuota: 1600,
        circuitBreakerPercent: 80,
      },
    });
    workspaceId = String(ws._id);

    const ch = new ChannelModel({
      workspaceId,
      youtubeChannelId: 'UCtrigger6700000000001',
      metadata: { title: 'Triggers Channel', description: 'Automation channel' },
      isDeleted: false,
    });
    channelRepo.channels.push(ch);
    channelId = String(ch._id);

    const auditService = new AuditService(new InMemoryAuditLogRepository());
    const client = new N8nClientService({
      apiBaseUrl: 'http://n8n.internal:5678',
      webhookUrl: 'http://n8n.internal:5678',
      apiKey: 'phase67_n8n_api_key_with_32_chars',
      webhookSecret: 'phase67_n8n_webhook_secret_with_32',
      fetchImpl: async (input, init) => {
        const parsed = JSON.parse(String(init?.body ?? '{}')) as {
          eventType: string;
          data: Record<string, unknown>;
        };
        firedEvents.push({
          url: String(input),
          eventType: parsed.eventType,
          data: parsed.data,
        });
        return new Response('{"ok":true}', { status: 200 });
      },
    });

    const webhooks = new N8nWebhookService({
      client,
      deliveryRepo: new InMemoryWebhookDeliveryRepository(),
      workspaceRepo,
      audit: auditService,
    });
    dispatcher = new N8nTriggerDispatcherService({
      subRepo,
      webhooks,
      audit: auditService,
    });

    const controller = new N8nController(client, auditService, webhooks, dispatcher);
    const appInstance = express();
    appInstance.use(express.json());
    appInstance.use(requestIdMiddleware);
    appInstance.use(
      '/api/v1/n8n',
      createN8nRouter(controller, createRequireWorkspaceMember(workspaceRepo)),
    );
    appInstance.use(errorMiddleware);
    app = appInstance;

    ownerToken = signAccessToken({
      sub: 'owner-67',
      email: 'owner@ytstudio.local',
      role: UserRole.OWNER,
    });
    viewerToken = signAccessToken({
      sub: 'viewer-67',
      email: 'viewer@ytstudio.local',
      role: UserRole.VIEWER,
    });
  });

  it('supports trigger subscription CRUD, RBAC enforcement, and manual trigger firing via REST', async () => {
    const created = await request(app)
      .post('/api/v1/n8n/triggers')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        name: 'All Pipeline Alerts',
        channelId,
        eventTypes: ['video.published', 'comment.flagged'],
        webhookPath: 'webhook/pipeline-alerts',
      });
    expect(created.status).toBe(201);
    const subId = created.body.data.subscription.id as string;

    const dup = await request(app)
      .post('/api/v1/n8n/triggers')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        name: 'All Pipeline Alerts',
        eventTypes: ['video.published'],
      });
    expect(dup.status).toBe(409);

    const viewerForbidden = await request(app)
      .post('/api/v1/n8n/triggers/emit')
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({ eventType: 'video.published', data: {} });
    expect(viewerForbidden.status).toBe(403);

    const emitted = await request(app)
      .post('/api/v1/n8n/triggers/emit')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        eventType: 'video.published',
        channelId,
        data: { title: 'Postgres Indexing Deep Dive' },
      });
    expect(emitted.status).toBe(200);
    expect(emitted.body.data.matchedSubscriptions).toBe(1);
    expect(firedEvents).toHaveLength(1);
    expect(firedEvents[0]?.url).toBe('http://n8n.internal:5678/webhook/pipeline-alerts');

    const disabled = await request(app)
      .patch(`/api/v1/n8n/triggers/${subId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({ enabled: false });
    expect(disabled.status).toBe(200);

    const emittedDisabled = await request(app)
      .post('/api/v1/n8n/triggers/emit')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({ eventType: 'video.published', channelId, data: {} });
    expect(emittedDisabled.body.data.matchedSubscriptions).toBe(0);
  });

  it('automatically fires new video, comment triage/reply, video schedule, and cron schedule triggers', async () => {
    await request(app)
      .post('/api/v1/n8n/triggers')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        name: 'Workspace Automation Router',
        eventTypes: [
          'video.drafted',
          'video.scheduled',
          'video.published',
          'comment.received',
          'comment.flagged',
          'comment.replied',
          'schedule.triggered',
        ],
        webhookPath: 'webhook/yt-automation',
      });

    // 1. New Video discovery via VideoSyncService (syncing twice only fires video.drafted once)
    const tokenService: IChannelTokenService = {
      getValidAccessToken: async () => ({
        accessToken: 'mock-yt-token',
        refreshed: false,
        expiresAt: new Date(Date.now() + 3600_000),
      }),
      handleUpstreamAuthFailure: async () => {
        throw new Error('Upstream auth failure');
      },
      revokeChannelTokens: async () => ({ upstreamRevoked: true }),
    };

    const ytClient = new YouTubeClientService(tokenService, {
      quotaHook: new QuotaTrackerService(new InMemoryQuotaStore()),
      fetchFn: async () =>
        new Response(
          JSON.stringify({
            items: [
              {
                id: 'vid12345678',
                snippet: { title: 'New Synced Video', description: 'Walkthrough' },
                status: { privacyStatus: 'private' },
                statistics: { viewCount: '50' },
              },
            ],
          }),
          { status: 200 },
        ),
    });

    const auditService = new AuditService(new InMemoryAuditLogRepository());
    const videoSync = new VideoSyncService({
      channelRepo,
      videoRepo,
      channelSync: {} as ChannelSyncService,
      ytClient,
      cache: new VideoCacheService(new InMemoryVideoCacheStore()),
      audit: auditService,
      triggers: dispatcher,
    });

    await videoSync.syncChannelVideos(workspaceId, { channelId, videoIds: ['vid12345678'] });
    await videoSync.syncChannelVideos(workspaceId, { channelId, videoIds: ['vid12345678'] });
    expect(firedEvents.filter((e) => e.eventType === 'video.drafted')).toHaveLength(1);

    // 2. Scheduled & Immediate Publish events via VideoPublishService
    const videoDocId = String(videoRepo.videos[0]!._id);
    const publishSvc = new VideoPublishService({
      videoRepo,
      ytClient,
      videoCache: new VideoCacheService(new InMemoryVideoCacheStore()),
      audit: auditService,
      triggers: dispatcher,
    });

    await publishSvc.schedulePublish(workspaceId, videoDocId, {
      scheduledPublishTime: new Date(Date.now() + 3600_000),
      syncToYouTube: false,
    });
    expect(firedEvents.filter((e) => e.eventType === 'video.scheduled')).toHaveLength(1);

    await publishSvc.publishNow(workspaceId, videoDocId, {
      privacyStatus: PrivacyStatus.PUBLIC,
    });
    expect(firedEvents.filter((e) => e.eventType === 'video.published')).toHaveLength(1);

    // 3. Comment triage (comment.received + comment.flagged) & Reply draft (comment.replied)
    const mockProvider = new DeterministicMockLlmProvider({
      provider: 'gemini',
      responder: async (req) => {
        const prompt = req.messages[0]?.content ?? '';
        if (prompt.includes('Draft')) {
          return {
            content: JSON.stringify({
              commentCategory: 'QUESTION',
              recommendedReply: 'Thanks for watching! Check the pinned docs.',
              draftVariants: [
                {
                  replyText: 'Thanks for watching! Check the pinned docs.',
                  tone: 'WARM',
                  includesCta: false,
                  recommended: true,
                },
              ],
            }),
          };
        }
        return {
          content: JSON.stringify({
            category: 'SPAM',
            confidence: 0.97,
            suggestedAction: 'REJECT_SPAM',
            riskFlags: ['external_url'],
          }),
        };
      },
    });
    const orchestrator = new AgentOrchestratorService({
      registry: defaultAgentRegistry,
      costTracking: new LlmCostTrackingService({
        router: new LlmClientRouter({
          defaultProvider: 'gemini',
          adapters: {
            gemini: mockProvider,
            anthropic: new DeterministicMockLlmProvider({
              provider: 'anthropic',
              responder: async () => ({
                content: JSON.stringify({
                  commentCategory: 'QUESTION',
                  recommendedReply: 'Thanks! Here is the doc link.',
                  draftVariants: [
                    {
                      replyText: 'Thanks! Here is the doc link.',
                      tone: 'WARM',
                      includesCta: false,
                      recommended: true,
                    },
                  ],
                }),
              }),
            }),
          },
        }),
        auditRepo: new InMemoryAiAuditRepository(),
      }),
      prompts: new PromptRegistryService({
        repo: new InMemoryPromptRepository(),
        audit: auditService,
      }),
      runRepo: new InMemoryAgentRunRepository(),
      checkpointer: new WorkspaceScopedCheckpointer(),
      audit: auditService,
      triggers: dispatcher,
    });

    await orchestrator.runModeration(workspaceId, {
      channelId,
      videoTitle: 'New Synced Video',
      commentText: 'Click my spam link https://bit.ly/spam123',
      autoRejectSpamThreshold: 0.85,
    });
    expect(firedEvents.some((e) => e.eventType === 'comment.received')).toBe(true);
    expect(firedEvents.some((e) => e.eventType === 'comment.flagged')).toBe(true);

    await orchestrator.runReplyDraft(workspaceId, {
      channelId,
      videoTitle: 'New Synced Video',
      commentText: 'Where are the migration benchmarks?',
      preferredTone: 'WARM',
    });
    expect(firedEvents.some((e) => e.eventType === 'comment.replied')).toBe(true);

    // 4. Cron Schedule Trigger via SchedulerService
    const scheduler = new SchedulerService({
      scheduleRepo,
      jobLifecycle: new JobLifecycleService({
        jobRepo: new InMemoryJobRepository(),
        audit: auditService,
      }),
      audit: auditService,
      triggers: dispatcher,
    });
    const createdSchedule = await scheduler.createSchedule(workspaceId, {
      name: 'nightly-sync',
      channelId,
      queueName: QueueName.CHANNEL_SYNC,
      jobName: 'channel.sync_all',
      cronExpression: '0 2 * * *',
      timezone: 'UTC',
      payload: {},
      enabled: true,
    });
    await scheduler.triggerScheduleNow(workspaceId, String(createdSchedule['id']));
    expect(firedEvents.some((e) => e.eventType === 'schedule.triggered')).toBe(true);
  });
});
