import { beforeEach, describe, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import {
  AgentType,
  SubscriptionTier,
  UserRole,
  type ListPromptTemplatesQueryInput,
  type PromptVersion,
} from '@yt-studio/shared';
import { AuditLogModel, type IAuditLogDocument } from '../models/audit-log.model.js';
import {
  PromptTemplateModel,
  type IPromptTemplateDocument,
} from '../models/prompt-template.model.js';
import { WorkspaceModel, type IWorkspaceDocument } from '../models/workspace.model.js';
import {
  type AuditLogPage,
  type CreateAuditLogRecord,
  type IAuditLogRepository,
} from '../repositories/audit-log.repository.js';
import { type PaginatedResult } from '../repositories/base.repository.js';
import {
  type CreatePromptTemplateRecord,
  type IPromptTemplateRepository,
} from '../repositories/prompt-template.repository.js';
import {
  type CreateWorkspaceRecord,
  type IWorkspaceRepository,
} from '../repositories/workspace.repository.js';
import { AiController } from '../controllers/ai.controller.js';
import { PromptController } from '../controllers/prompt.controller.js';
import { errorMiddleware } from '../middlewares/error.middleware.js';
import { requestIdMiddleware } from '../middlewares/request-id.middleware.js';
import { createRequireWorkspaceMember } from '../middlewares/workspace.middleware.js';
import { createAiRouter } from '../routes/ai.routes.js';
import { AuditService } from '../services/audit.service.js';
import { LlmCostTrackingService } from '../services/llm-cost-tracking.service.js';
import { PromptRegistryService } from '../services/prompt-registry.service.js';
import { signAccessToken } from '../utils/jwt.js';

class InMemoryPromptTemplateRepository implements IPromptTemplateRepository {
  public templates: IPromptTemplateDocument[] = [];

  public async createTemplate(
    data: CreatePromptTemplateRecord,
  ): Promise<IPromptTemplateDocument> {
    const now = new Date();
    const doc = new PromptTemplateModel({
      ...data,
      isDeleted: false,
      createdAt: now,
      updatedAt: now,
    });
    this.templates.push(doc);
    return doc;
  }

  public async findByIdInWorkspace(workspaceId: string, templateId: string) {
    return (
      this.templates.find(
        (t) =>
          String(t._id) === templateId &&
          t.workspaceId === workspaceId &&
          !t.isDeleted,
      ) ?? null
    );
  }

  public async findByKeyInWorkspace(workspaceId: string, key: string) {
    return (
      this.templates.find(
        (t) => t.workspaceId === workspaceId && t.key === key && !t.isDeleted,
      ) ?? null
    );
  }

  public async listByWorkspace(
    workspaceId: string,
    query: Partial<ListPromptTemplatesQueryInput> = {},
  ): Promise<PaginatedResult<IPromptTemplateDocument>> {
    const needle = query.search?.toLowerCase();
    const filtered = this.templates.filter((t) => {
      if (t.workspaceId !== workspaceId || t.isDeleted) return false;
      if (query.agentType && t.agentType !== query.agentType) return false;
      if (query.status && !t.versions.some((v) => v.status === query.status)) return false;
      if (needle) {
        const hay = `${t.key} ${t.name} ${t.description ?? ''}`.toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      return true;
    });

    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const start = (page - 1) * limit;
    return {
      data: filtered.slice(start, start + limit),
      total: filtered.length,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(filtered.length / limit)),
    };
  }

  public async appendVersionInWorkspace(
    workspaceId: string,
    templateId: string,
    versionEntry: PromptVersion,
    activate: boolean,
  ) {
    const existing = await this.findByIdInWorkspace(workspaceId, templateId);
    if (!existing) return null;
    if (activate) {
      for (const v of existing.versions) {
        if (v.status === 'ACTIVE') v.status = 'ARCHIVED';
      }
      existing.activeVersion = versionEntry.version;
    }
    existing.latestVersion = versionEntry.version;
    existing.versions.push(versionEntry);
    existing.updatedAt = new Date();
    return existing;
  }

  public async activateVersionInWorkspace(
    workspaceId: string,
    templateId: string,
    targetVersion: number,
  ) {
    const existing = await this.findByIdInWorkspace(workspaceId, templateId);
    if (!existing) return null;
    const target = existing.versions.find((v) => v.version === targetVersion);
    if (!target) return null;
    for (const v of existing.versions) {
      if (v.status === 'ACTIVE') v.status = 'ARCHIVED';
    }
    target.status = 'ACTIVE';
    existing.activeVersion = targetVersion;
    existing.updatedAt = new Date();
    return existing;
  }

  public async softDeleteInWorkspace(workspaceId: string, templateId: string) {
    const existing = await this.findByIdInWorkspace(workspaceId, templateId);
    if (!existing) return null;
    existing.isDeleted = true;
    existing.deletedAt = new Date();
    return existing;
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

describe('Phase 50: Prompt registry + versioning API (/api/v1/ai/prompts)', () => {
  let app: express.Express;
  let promptRepo: InMemoryPromptTemplateRepository;
  let workspaceRepo: InMemoryWorkspaceRepository;
  let auditRepo: InMemoryAuditLogRepository;
  let workspaceId: string;
  let adminToken: string;
  let editorToken: string;
  let viewerToken: string;
  let outsiderToken: string;

  beforeEach(async () => {
    promptRepo = new InMemoryPromptTemplateRepository();
    workspaceRepo = new InMemoryWorkspaceRepository();
    auditRepo = new InMemoryAuditLogRepository();

    const audit = new AuditService(auditRepo);
    const promptService = new PromptRegistryService({ repo: promptRepo, audit });

    const defaultQuotaConfig = {
      dailyQuotaLimit: 10000,
      reservedUploadQuota: 6000,
      circuitBreakerPercent: 85,
    };
    const ws = await workspaceRepo.createWorkspace({
      name: 'Prompt Lab',
      slug: 'prompt-lab',
      ownerId: 'user-admin',
      tier: SubscriptionTier.PRO,
      members: [
        { userId: 'user-admin', role: UserRole.ADMIN, joinedAt: new Date() },
        { userId: 'user-editor', role: UserRole.EDITOR, joinedAt: new Date() },
        { userId: 'user-viewer', role: UserRole.VIEWER, joinedAt: new Date() },
      ],
      quotaConfig: defaultQuotaConfig,
    });
    workspaceId = String(ws._id);

    adminToken = signAccessToken({
      sub: 'user-admin',
      email: 'admin@studio.dev',
      role: UserRole.ADMIN,
    });
    editorToken = signAccessToken({
      sub: 'user-editor',
      email: 'editor@studio.dev',
      role: UserRole.EDITOR,
    });
    viewerToken = signAccessToken({
      sub: 'user-viewer',
      email: 'viewer@studio.dev',
      role: UserRole.VIEWER,
    });
    outsiderToken = signAccessToken({
      sub: 'user-outsider',
      email: 'outsider@studio.dev',
      role: UserRole.OWNER,
    });

    app = express();
    app.use(requestIdMiddleware);
    app.use(express.json());
    app.use(
      '/api/v1/ai',
      createAiRouter(
        new AiController(new LlmCostTrackingService()),
        createRequireWorkspaceMember(workspaceRepo),
        new PromptController(promptService),
      ),
    );
    app.use(errorMiddleware);
  });

  it('creates prompts, appends draft versions, promotes, rolls back, and renders with variable validation', async () => {
    // EDITOR cannot create prompt templates -> 403
    const forbiddenCreate = await request(app)
      .post('/api/v1/ai/prompts')
      .set('Authorization', `Bearer ${editorToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        key: 'custom.script_hook',
        name: 'Custom Script Hook',
        agentType: AgentType.SCRIPT,
        systemPrompt: 'Write hooks for {{channelName}}',
        userPromptTemplate: 'Draft 3 hooks for {{topic}}',
      });
    expect(forbiddenCreate.status).toBe(403);

    // ADMIN creates v1 active
    const createRes = await request(app)
      .post('/api/v1/ai/prompts')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        key: 'custom.script_hook',
        name: 'Custom Script Hook',
        agentType: AgentType.SCRIPT,
        systemPrompt: 'Write hooks for {{channelName}}',
        userPromptTemplate: 'Draft 3 hooks for {{topic}}',
        preferredProvider: 'anthropic',
      });
    expect(createRes.status).toBe(201);
    expect(createRes.body.data.prompt.activeVersion).toBe(1);
    expect(createRes.body.data.prompt.versions[0].variables).toHaveLength(2);

    // Duplicate key returns 409
    const dupRes = await request(app)
      .post('/api/v1/ai/prompts')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        key: 'custom.script_hook',
        name: 'Duplicate',
        agentType: AgentType.SCRIPT,
        systemPrompt: 'sys',
        userPromptTemplate: 'usr',
      });
    expect(dupRes.status).toBe(409);

    // Add v2 as DRAFT
    const v2Res = await request(app)
      .post('/api/v1/ai/prompts/custom.script_hook/versions')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        userPromptTemplate: 'V2: Draft 5 viral hooks for {{topic}} in style {{tone}}',
        variables: [
          { name: 'topic', required: true },
          { name: 'channelName', required: false, defaultValue: 'Tech Studio' },
          { name: 'tone', required: false, defaultValue: 'curious' },
        ],
        changelog: 'Increase hook count to 5',
        activateImmediately: false,
      });
    expect(v2Res.status).toBe(201);
    expect(v2Res.body.data.prompt.latestVersion).toBe(2);
    expect(v2Res.body.data.prompt.activeVersion).toBe(1);

    // Promote v2 to ACTIVE (archives v1)
    const activateRes = await request(app)
      .post('/api/v1/ai/prompts/custom.script_hook/versions/2/activate')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('x-workspace-id', workspaceId);
    expect(activateRes.status).toBe(200);
    expect(activateRes.body.data.prompt.activeVersion).toBe(2);
    expect(activateRes.body.data.prompt.versions[0].status).toBe('ARCHIVED');
    expect(activateRes.body.data.prompt.versions[1].status).toBe('ACTIVE');

    // Render active v2 cleanly via VIEWER permission
    const renderRes = await request(app)
      .post('/api/v1/ai/prompts/custom.script_hook/render')
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        variables: { topic: 'BullMQ Architecture' },
      });
    expect(renderRes.status).toBe(200);
    expect(renderRes.body.data.rendered.version).toBe(2);
    expect(renderRes.body.data.rendered.source).toBe('workspace');
    expect(renderRes.body.data.rendered.userPrompt).toBe(
      'V2: Draft 5 viral hooks for BullMQ Architecture in style curious',
    );

    // Missing required variable returns 400
    const missingVarRes = await request(app)
      .post('/api/v1/ai/prompts/custom.script_hook/render')
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({ variables: {} });
    expect(missingVarRes.status).toBe(400);

    // Rollback to v1
    const rollbackRes = await request(app)
      .post('/api/v1/ai/prompts/custom.script_hook/versions/1/activate')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('x-workspace-id', workspaceId);
    expect(rollbackRes.status).toBe(200);
    expect(rollbackRes.body.data.prompt.activeVersion).toBe(1);
  });

  it('seeds builtin prompts, falls back cleanly when unseeded, filters/deletes templates, and isolates tenants', async () => {
    // Fallback render for builtin key before seeding into workspace
    const fallbackRender = await request(app)
      .post('/api/v1/ai/prompts/seo.metadata_pack/render')
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        variables: {
          videoTitle: 'MongoDB Indexing',
          primaryKeyword: 'mongodb indexes',
          summary: 'Deep dive into partial unique indexes',
        },
      });
    expect(fallbackRender.status).toBe(200);
    expect(fallbackRender.body.data.rendered.source).toBe('builtin');

    // Seed all default templates
    const seedRes = await request(app)
      .post('/api/v1/ai/prompts/seed-defaults')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('x-workspace-id', workspaceId);
    expect(seedRes.status).toBe(201);
    expect(seedRes.body.data.prompts).toHaveLength(Object.values(AgentType).length);

    // Filter by agentType & search
    const listRes = await request(app)
      .get('/api/v1/ai/prompts?agentType=SEO&search=metadata')
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId);
    expect(listRes.status).toBe(200);
    expect(listRes.body.data).toHaveLength(1);
    expect(listRes.body.data[0].key).toBe('seo.metadata_pack');

    // Render now uses workspace copy
    const wsRender = await request(app)
      .post('/api/v1/ai/prompts/seo.metadata_pack/render')
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-workspace-id', workspaceId)
      .send({
        variables: {
          videoTitle: 'MongoDB Indexing',
          primaryKeyword: 'mongodb indexes',
          summary: 'Partial unique index walkthrough',
        },
      });
    expect(wsRender.status).toBe(200);
    expect(wsRender.body.data.rendered.source).toBe('workspace');

    // Delete & outsider check
    const delRes = await request(app)
      .delete('/api/v1/ai/prompts/seo.metadata_pack')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('x-workspace-id', workspaceId);
    expect(delRes.status).toBe(200);
    expect(delRes.body.data.deleted).toBe(true);

    const outsiderRes = await request(app)
      .get('/api/v1/ai/prompts')
      .set('Authorization', `Bearer ${outsiderToken}`)
      .set('x-workspace-id', workspaceId);
    expect(outsiderRes.status).toBe(403);
  });
});
