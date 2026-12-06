import {
  AuditAction,
  AuditTarget,
  getWorkspaceWorkflowLimit,
  type CreateN8nWorkflowRequestInput,
  type ListN8nWorkflowsQueryInput,
  type N8nWorkflowBlueprint,
  type UpdateN8nWorkflowRequestInput,
  type WebhookEventType,
} from '@yt-studio/shared';
import {
  BadRequestError,
  ForbiddenError,
  N8nApiError,
  NotFoundError,
} from '../errors/app-error.js';
import { type IN8nWorkflowDocument } from '../models/n8n-workflow.model.js';
import {
  n8nWorkflowRepository,
  type IN8nWorkflowRepository,
} from '../repositories/n8n-workflow.repository.js';
import {
  workspaceRepository,
  type IWorkspaceRepository,
} from '../repositories/workspace.repository.js';
import { auditService, type IAuditService } from './audit.service.js';
import { n8nClientService, type N8nClientService } from './n8n-client.service.js';
import {
  EXCLUDED_N8N_NODE_TYPES,
  n8nTemplateService,
  type N8nTemplateService,
} from './n8n-template.service.js';
import {
  n8nTriggerDispatcher,
  type N8nTriggerDispatcherService,
} from './n8n-trigger-dispatcher.service.js';
import { type WorkspaceAuditContext } from './workspace.service.js';

export type SerializedN8nWorkflow = Record<string, unknown>;

interface RemoteN8nWorkflowDto {
  id: string;
  name: string;
  active: boolean;
  nodes?: N8nWorkflowBlueprint['nodes'];
  connections?: Record<string, unknown>;
  settings?: Record<string, unknown>;
}

interface RemoteN8nWorkflowListResponse {
  data?: RemoteN8nWorkflowDto[];
}

function serializeWorkflow(doc: IN8nWorkflowDocument): SerializedN8nWorkflow {
  return (typeof doc.toJSON === 'function' ? doc.toJSON() : doc) as SerializedN8nWorkflow;
}

function assertSafeWorkflowNodes(nodes: readonly { name: string; type: string }[]): void {
  for (const node of nodes) {
    if (EXCLUDED_N8N_NODE_TYPES.includes(node.type)) {
      throw new BadRequestError(
        `Workflow node '${node.name}' uses forbidden n8n node type '${node.type}'`,
      );
    }
  }
}

function extractWebhookPathFromNodes(
  nodes: N8nWorkflowBlueprint['nodes'],
): string | undefined {
  const hookNode = nodes.find((n) => n.type === 'n8n-nodes-base.webhook');
  const rawPath = hookNode?.parameters?.['path'];
  if (typeof rawPath === 'string' && rawPath.trim()) {
    const clean = rawPath.trim().replace(/^\/+/, '');
    return clean.startsWith('webhook/') ? clean : `webhook/${clean}`;
  }
  return undefined;
}

/**
 * Workspace-isolated lifecycle orchestrator for n8n workflows over the authenticated
 * n8n v1 REST API (`/api/v1/workflows`), synchronized with local MongoDB & trigger bindings.
 */
export class N8nWorkflowService {
  private readonly workflowRepo: IN8nWorkflowRepository;
  private readonly workspaceRepo: IWorkspaceRepository;
  private readonly client: N8nClientService;
  private readonly templates: N8nTemplateService;
  private readonly triggers: N8nTriggerDispatcherService;
  private readonly audit: IAuditService;

  constructor(deps?: {
    workflowRepo?: IN8nWorkflowRepository;
    workspaceRepo?: IWorkspaceRepository;
    client?: N8nClientService;
    templates?: N8nTemplateService;
    triggers?: N8nTriggerDispatcherService;
    audit?: IAuditService;
  }) {
    this.workflowRepo = deps?.workflowRepo ?? n8nWorkflowRepository;
    this.workspaceRepo = deps?.workspaceRepo ?? workspaceRepository;
    this.client = deps?.client ?? n8nClientService;
    this.templates = deps?.templates ?? n8nTemplateService;
    this.triggers = deps?.triggers ?? n8nTriggerDispatcher;
    this.audit = deps?.audit ?? auditService;
  }

  public async createWorkflow(
    workspaceId: string,
    input: CreateN8nWorkflowRequestInput,
    auditContext?: WorkspaceAuditContext,
  ): Promise<{ workflow: SerializedN8nWorkflow; triggerSubscription?: Record<string, unknown> }> {
    const workspace = await this.workspaceRepo.findById(workspaceId);
    if (!workspace) {
      throw new NotFoundError('Workspace not found');
    }

    const currentCount = await this.workflowRepo.countInWorkspace(workspaceId);
    const tierLimit = getWorkspaceWorkflowLimit(workspace.tier);
    if (currentCount >= tierLimit) {
      throw new ForbiddenError(
        `Workspace tier '${workspace.tier}' allows up to ${tierLimit} workflows`,
        { limit: tierLimit, tier: workspace.tier },
        'WORKFLOW_LIMIT_REACHED',
      );
    }

    let blueprint: N8nWorkflowBlueprint;
    let triggerEvents: WebhookEventType[] = input.triggerEvents ?? [];
    let resolvedWebhookPath = input.webhookPath;

    if (input.templateId) {
      const instantiated = await this.templates.instantiateTemplate(
        workspaceId,
        input.templateId,
        {
          channelId: input.channelId,
          customName: input.customName,
          webhookPath: input.webhookPath,
          parameters: input.parameters ?? {},
        },
        auditContext,
      );
      blueprint = instantiated.workflowJson;
      if (triggerEvents.length === 0) {
        triggerEvents = instantiated.triggerEvents;
      }
      if (!resolvedWebhookPath) {
        resolvedWebhookPath = instantiated.webhookPath;
      }
    } else if (input.blueprint) {
      blueprint = {
        ...input.blueprint,
        name: input.customName?.trim() || input.blueprint.name,
      };
      if (!resolvedWebhookPath) {
        resolvedWebhookPath = extractWebhookPathFromNodes(blueprint.nodes);
      }
    } else {
      throw new BadRequestError('Either templateId or blueprint must be provided');
    }

    assertSafeWorkflowNodes(blueprint.nodes);

    const createRes = await this.client.request<RemoteN8nWorkflowDto>('/api/v1/workflows', {
      method: 'POST',
      requireApiKey: true,
      body: {
        name: blueprint.name,
        nodes: blueprint.nodes,
        connections: blueprint.connections,
        settings: blueprint.settings,
      },
    });

    if (!createRes.ok || !createRes.data?.id) {
      throw new N8nApiError(
        `Failed to create workflow in n8n: ${createRes.errorText ?? `HTTP ${createRes.status}`}`,
        createRes.status === 401 || createRes.status === 403 ? 502 : createRes.status || 502,
      );
    }

    const n8nWorkflowId = String(createRes.data.id);
    let isActive = Boolean(createRes.data.active);

    if (input.activate) {
      const activateRes = await this.client.request<RemoteN8nWorkflowDto>(
        `/api/v1/workflows/${encodeURIComponent(n8nWorkflowId)}/activate`,
        {
          method: 'POST',
          requireApiKey: true,
        },
      );
      if (!activateRes.ok) {
        throw new N8nApiError(
          `Workflow '${n8nWorkflowId}' created in n8n but activation failed: ${activateRes.errorText ?? `HTTP ${activateRes.status}`}`,
          502,
        );
      }
      isActive = true;
    }

    let triggerSubscription: Record<string, unknown> | undefined;
    let triggerSubscriptionId: string | undefined;

    if (input.autoRegisterTrigger !== false && triggerEvents.length > 0 && resolvedWebhookPath) {
      try {
        triggerSubscription = await this.triggers.createSubscription(
          workspaceId,
          {
            name: `wf-${n8nWorkflowId}-${blueprint.name.slice(0, 48)}`,
            channelId: input.channelId,
            eventTypes: triggerEvents,
            webhookPath: resolvedWebhookPath,
            workflowId: n8nWorkflowId,
            enabled: isActive,
          },
          auditContext,
        );
        triggerSubscriptionId =
          typeof triggerSubscription['id'] === 'string'
            ? triggerSubscription['id']
            : undefined;
      } catch {
        // Subscription collision should never discard the created remote workflow
      }
    }

    const saved = await this.workflowRepo.createWorkflow({
      workspaceId,
      channelId: input.channelId,
      n8nWorkflowId,
      name: blueprint.name,
      templateId: input.templateId,
      webhookPath: resolvedWebhookPath,
      triggerEvents,
      triggerSubscriptionId,
      active: isActive,
      nodeCount: blueprint.nodes.length,
      nodesSummary: blueprint.nodes.map((n) => ({ name: n.name, type: n.type })),
      blueprintSnapshot: { ...blueprint, active: isActive },
      syncStatus: 'SYNCED',
      lastSyncedAt: new Date(),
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
        n8nWorkflowId,
        name: saved.name,
        active: saved.active,
        templateId: saved.templateId,
      },
      metadata: { event: 'N8N_WORKFLOW_CREATED' },
    });

    return {
      workflow: serializeWorkflow(saved),
      ...(triggerSubscription ? { triggerSubscription } : {}),
    };
  }

  public async listWorkflows(
    workspaceId: string,
    query: Partial<ListN8nWorkflowsQueryInput> = {},
  ): Promise<{
    workflows: SerializedN8nWorkflow[];
    pagination: { total: number; page: number; limit: number; totalPages: number };
    summary: { limit: number; remaining: number };
  }> {
    const workspace = await this.workspaceRepo.findById(workspaceId);
    if (!workspace) {
      throw new NotFoundError('Workspace not found');
    }

    if (query.syncRemote && this.client.isConfigured()) {
      const remoteRes = await this.client.request<RemoteN8nWorkflowListResponse>(
        '/api/v1/workflows?limit=100',
        { requireApiKey: true },
      );
      if (remoteRes.ok && Array.isArray(remoteRes.data?.data)) {
        const now = new Date();
        for (const remote of remoteRes.data.data) {
          const local = await this.workflowRepo.findByN8nIdInWorkspace(
            workspaceId,
            String(remote.id),
          );
          if (local) {
            await this.workflowRepo.updateInWorkspace(workspaceId, String(local._id), {
              name: remote.name,
              active: Boolean(remote.active),
              syncStatus: 'SYNCED',
              lastSyncedAt: now,
            });
          }
        }
      }
    }

    const [page, totalCount] = await Promise.all([
      this.workflowRepo.listByWorkspace(workspaceId, query),
      this.workflowRepo.countInWorkspace(workspaceId),
    ]);
    const tierLimit = getWorkspaceWorkflowLimit(workspace.tier);

    return {
      workflows: page.data.map(serializeWorkflow),
      pagination: {
        total: page.total,
        page: page.page,
        limit: page.limit,
        totalPages: page.totalPages,
      },
      summary: {
        limit: tierLimit,
        remaining:
          tierLimit === Number.MAX_SAFE_INTEGER
            ? Number.MAX_SAFE_INTEGER
            : Math.max(0, tierLimit - totalCount),
      },
    };
  }

  public async getWorkflow(
    workspaceId: string,
    workflowId: string,
    options?: { refreshRemote?: boolean },
  ): Promise<SerializedN8nWorkflow> {
    let existing = await this.workflowRepo.findByIdInWorkspace(workspaceId, workflowId);
    if (!existing) {
      throw new NotFoundError('Workflow not found in workspace');
    }

    if (options?.refreshRemote && this.client.isConfigured()) {
      const remoteRes = await this.client.request<RemoteN8nWorkflowDto>(
        `/api/v1/workflows/${encodeURIComponent(existing.n8nWorkflowId)}`,
        { requireApiKey: true },
      );
      if (remoteRes.ok && remoteRes.data) {
        const updated = await this.workflowRepo.updateInWorkspace(
          workspaceId,
          String(existing._id),
          {
            name: remoteRes.data.name ?? existing.name,
            active: Boolean(remoteRes.data.active),
            syncStatus: 'SYNCED',
            lastSyncedAt: new Date(),
          },
        );
        if (updated) {
          existing = updated;
        }
      }
    }

    return serializeWorkflow(existing);
  }

  public async updateWorkflow(
    workspaceId: string,
    workflowId: string,
    patch: UpdateN8nWorkflowRequestInput,
    auditContext?: WorkspaceAuditContext,
  ): Promise<SerializedN8nWorkflow> {
    const existing = await this.workflowRepo.findByIdInWorkspace(workspaceId, workflowId);
    if (!existing) {
      throw new NotFoundError('Workflow not found in workspace');
    }

    const nextNodes = patch.nodes ?? existing.blueprintSnapshot.nodes;
    assertSafeWorkflowNodes(nextNodes);

    const nextBlueprint: N8nWorkflowBlueprint = {
      name: patch.name ?? existing.name,
      active: patch.active ?? existing.active,
      nodes: nextNodes,
      connections: patch.connections ?? existing.blueprintSnapshot.connections,
      settings: patch.settings ?? existing.blueprintSnapshot.settings,
    };

    const updateRes = await this.client.request<RemoteN8nWorkflowDto>(
      `/api/v1/workflows/${encodeURIComponent(existing.n8nWorkflowId)}`,
      {
        method: 'PUT',
        requireApiKey: true,
        body: {
          name: nextBlueprint.name,
          nodes: nextBlueprint.nodes,
          connections: nextBlueprint.connections,
          settings: nextBlueprint.settings,
        },
      },
    );

    if (!updateRes.ok) {
      throw new N8nApiError(
        `Failed to update workflow in n8n: ${updateRes.errorText ?? `HTTP ${updateRes.status}`}`,
        502,
      );
    }

    if (patch.active !== undefined && patch.active !== existing.active) {
      const actionPath = patch.active ? 'activate' : 'deactivate';
      const toggleRes = await this.client.request<RemoteN8nWorkflowDto>(
        `/api/v1/workflows/${encodeURIComponent(existing.n8nWorkflowId)}/${actionPath}`,
        { method: 'POST', requireApiKey: true },
      );
      if (!toggleRes.ok) {
        throw new N8nApiError(
          `Failed to ${actionPath} workflow in n8n: ${toggleRes.errorText ?? `HTTP ${toggleRes.status}`}`,
          502,
        );
      }
    }

    const updated = await this.workflowRepo.updateInWorkspace(workspaceId, workflowId, {
      name: nextBlueprint.name,
      active: nextBlueprint.active,
      webhookPath: patch.webhookPath ?? existing.webhookPath,
      triggerEvents: patch.triggerEvents ?? existing.triggerEvents,
      nodeCount: nextBlueprint.nodes.length,
      nodesSummary: nextBlueprint.nodes.map((n) => ({ name: n.name, type: n.type })),
      blueprintSnapshot: nextBlueprint,
      syncStatus: 'SYNCED',
      lastSyncedAt: new Date(),
    });

    if (existing.triggerSubscriptionId) {
      await this.triggers
        .updateSubscription(
          workspaceId,
          existing.triggerSubscriptionId,
          {
            ...(patch.active !== undefined ? { enabled: patch.active } : {}),
            ...(patch.webhookPath !== undefined ? { webhookPath: patch.webhookPath } : {}),
            ...(patch.triggerEvents !== undefined ? { eventTypes: patch.triggerEvents } : {}),
          },
          auditContext,
        )
        .catch(() => undefined);
    }

    await this.audit.recordSafe({
      workspaceId,
      userId: auditContext?.actorUserId,
      action: AuditAction.UPDATE,
      targetType: AuditTarget.WORKFLOW,
      targetId: workflowId,
      ipAddress: auditContext?.ipAddress,
      userAgent: auditContext?.userAgent,
      previousState: { name: existing.name, active: existing.active },
      newState: { name: nextBlueprint.name, active: nextBlueprint.active },
      metadata: { event: 'N8N_WORKFLOW_UPDATED', n8nWorkflowId: existing.n8nWorkflowId },
    });

    return serializeWorkflow(updated ?? existing);
  }

  public async setWorkflowActive(
    workspaceId: string,
    workflowId: string,
    active: boolean,
    auditContext?: WorkspaceAuditContext,
  ): Promise<SerializedN8nWorkflow> {
    const existing = await this.workflowRepo.findByIdInWorkspace(workspaceId, workflowId);
    if (!existing) {
      throw new NotFoundError('Workflow not found in workspace');
    }

    const action = active ? 'activate' : 'deactivate';
    const res = await this.client.request<RemoteN8nWorkflowDto>(
      `/api/v1/workflows/${encodeURIComponent(existing.n8nWorkflowId)}/${action}`,
      { method: 'POST', requireApiKey: true },
    );

    if (!res.ok) {
      throw new N8nApiError(
        `Failed to ${action} workflow in n8n: ${res.errorText ?? `HTTP ${res.status}`}`,
        502,
      );
    }

    const updated = await this.workflowRepo.updateInWorkspace(workspaceId, workflowId, {
      active,
      blueprintSnapshot: { ...existing.blueprintSnapshot, active },
      syncStatus: 'SYNCED',
      lastSyncedAt: new Date(),
    });

    if (existing.triggerSubscriptionId) {
      await this.triggers
        .updateSubscription(
          workspaceId,
          existing.triggerSubscriptionId,
          { enabled: active },
          auditContext,
        )
        .catch(() => undefined);
    }

    await this.audit.recordSafe({
      workspaceId,
      userId: auditContext?.actorUserId,
      action: AuditAction.UPDATE,
      targetType: AuditTarget.WORKFLOW,
      targetId: workflowId,
      ipAddress: auditContext?.ipAddress,
      userAgent: auditContext?.userAgent,
      previousState: { active: existing.active },
      newState: { active },
      metadata: {
        event: active ? 'N8N_WORKFLOW_ACTIVATED' : 'N8N_WORKFLOW_DEACTIVATED',
        n8nWorkflowId: existing.n8nWorkflowId,
      },
    });

    return serializeWorkflow(updated ?? existing);
  }

  public async deleteWorkflow(
    workspaceId: string,
    workflowId: string,
    auditContext?: WorkspaceAuditContext,
  ): Promise<{ id: string; n8nWorkflowId: string; deleted: boolean }> {
    const existing = await this.workflowRepo.findByIdInWorkspace(workspaceId, workflowId);
    if (!existing) {
      throw new NotFoundError('Workflow not found in workspace');
    }

    const delRes = await this.client.request(
      `/api/v1/workflows/${encodeURIComponent(existing.n8nWorkflowId)}`,
      { method: 'DELETE', requireApiKey: true },
    );

    if (!delRes.ok && delRes.status !== 404) {
      throw new N8nApiError(
        `Failed to delete workflow in n8n: ${delRes.errorText ?? `HTTP ${delRes.status}`}`,
        502,
      );
    }

    await this.workflowRepo.softDeleteInWorkspace(workspaceId, workflowId);

    if (existing.triggerSubscriptionId) {
      await this.triggers
        .deleteSubscription(workspaceId, existing.triggerSubscriptionId, auditContext)
        .catch(() => undefined);
    }

    await this.audit.recordSafe({
      workspaceId,
      userId: auditContext?.actorUserId,
      action: AuditAction.DELETE,
      targetType: AuditTarget.WORKFLOW,
      targetId: workflowId,
      ipAddress: auditContext?.ipAddress,
      userAgent: auditContext?.userAgent,
      previousState: { name: existing.name, n8nWorkflowId: existing.n8nWorkflowId },
      metadata: { event: 'N8N_WORKFLOW_DELETED' },
    });

    return {
      id: workflowId,
      n8nWorkflowId: existing.n8nWorkflowId,
      deleted: true,
    };
  }
}

export const n8nWorkflowService = new N8nWorkflowService();
