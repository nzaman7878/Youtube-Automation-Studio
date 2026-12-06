import {
  AuditAction,
  AuditTarget,
  getWorkspaceWorkflowLimit,
  type CreateN8nWorkflowRequestInput,
  type ExportN8nWorkflowQueryInput,
  type ImportN8nWorkflowRequestInput,
  type ListN8nWorkflowsQueryInput,
  type N8nWorkflowBlueprint,
  type N8nWorkflowExportBundle,
  type RollbackN8nWorkflowRequestInput,
  type UpdateN8nWorkflowRequestInput,
  type WebhookEventType,
} from '@yt-studio/shared';
import { redactSensitiveTokens } from '@yt-studio/agents';
import {
  BadRequestError,
  ForbiddenError,
  N8nApiError,
  NotFoundError,
} from '../errors/app-error.js';
import {
  type IN8nWorkflowDocument,
  type N8nWorkflowVersionRecord,
} from '../models/n8n-workflow.model.js';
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

function redactUnknownValue(value: unknown): unknown {
  if (typeof value === 'string') {
    return redactSensitiveTokens(value).sanitizedText;
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactUnknownValue(item));
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (k === 'credentials') continue;
      out[k] = redactUnknownValue(v);
    }
    return out;
  }
  return value;
}

function sanitizeBlueprintForExport(blueprint: N8nWorkflowBlueprint): N8nWorkflowBlueprint {
  return {
    name: blueprint.name,
    active: Boolean(blueprint.active),
    nodes: blueprint.nodes.map((node) => ({
      id: node.id,
      name: node.name,
      type: node.type,
      typeVersion: node.typeVersion,
      position: [...node.position] as [number, number],
      parameters: (redactUnknownValue(node.parameters ?? {}) as Record<string, unknown>) ?? {},
    })),
    connections: (redactUnknownValue(blueprint.connections ?? {}) as Record<string, unknown>) ?? {},
    settings: (redactUnknownValue(blueprint.settings ?? {}) as Record<string, unknown>) ?? {
      executionOrder: 'v1',
    },
  };
}

function resolveVersionHistory(existing: IN8nWorkflowDocument): N8nWorkflowVersionRecord[] {
  if (Array.isArray(existing.versions) && existing.versions.length > 0) {
    return existing.versions.map((v) => {
      const maybeSubdoc = v as N8nWorkflowVersionRecord & {
        toObject?: () => N8nWorkflowVersionRecord;
      };
      const plain =
        typeof maybeSubdoc.toObject === 'function' ? maybeSubdoc.toObject() : maybeSubdoc;
      return {
        version: Number(plain.version ?? 1),
        name: plain.name,
        active: Boolean(plain.active),
        webhookPath: plain.webhookPath,
        triggerEvents: Array.isArray(plain.triggerEvents) ? [...plain.triggerEvents] : [],
        nodeCount: Number(plain.nodeCount ?? plain.blueprintSnapshot?.nodes?.length ?? 0),
        nodesSummary: Array.isArray(plain.nodesSummary) ? [...plain.nodesSummary] : [],
        blueprintSnapshot: plain.blueprintSnapshot,
        changelog: plain.changelog,
        source: plain.source ?? 'UPDATE',
        createdByUserId: plain.createdByUserId,
        createdAt:
          plain.createdAt instanceof Date
            ? plain.createdAt
            : plain.createdAt
              ? new Date(plain.createdAt)
              : new Date(),
      };
    });
  }

  return [
    {
      version: existing.currentVersion ?? 1,
      name: existing.name,
      active: existing.active,
      webhookPath: existing.webhookPath,
      triggerEvents: existing.triggerEvents ?? [],
      nodeCount: existing.nodeCount ?? existing.blueprintSnapshot.nodes.length,
      nodesSummary:
        existing.nodesSummary?.length > 0
          ? existing.nodesSummary
          : existing.blueprintSnapshot.nodes.map((n) => ({ name: n.name, type: n.type })),
      blueprintSnapshot: existing.blueprintSnapshot,
      changelog: 'Baseline workflow snapshot',
      source: 'CREATE',
      createdByUserId: existing.createdByUserId,
      createdAt: existing.createdAt ?? new Date(),
    },
  ];
}

function serializeVersionSnapshot(record: N8nWorkflowVersionRecord) {
  return {
    version: record.version,
    name: record.name,
    active: record.active,
    ...(record.webhookPath ? { webhookPath: record.webhookPath } : {}),
    triggerEvents: record.triggerEvents ?? [],
    nodeCount: record.nodeCount,
    nodesSummary: record.nodesSummary ?? [],
    blueprintSnapshot: record.blueprintSnapshot,
    ...(record.changelog ? { changelog: record.changelog } : {}),
    source: record.source,
    ...(record.createdByUserId ? { createdByUserId: record.createdByUserId } : {}),
    createdAt:
      record.createdAt instanceof Date
        ? record.createdAt.toISOString()
        : new Date(record.createdAt).toISOString(),
  };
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

    const initialSnapshot: N8nWorkflowBlueprint = { ...blueprint, active: isActive };
    const initialVersionRecord: N8nWorkflowVersionRecord = {
      version: 1,
      name: blueprint.name,
      active: isActive,
      webhookPath: resolvedWebhookPath,
      triggerEvents,
      nodeCount: blueprint.nodes.length,
      nodesSummary: blueprint.nodes.map((n) => ({ name: n.name, type: n.type })),
      blueprintSnapshot: initialSnapshot,
      changelog: input.changelog?.trim() || 'Initial workflow version',
      source: 'CREATE',
      createdByUserId: auditContext?.actorUserId,
      createdAt: new Date(),
    };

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
      blueprintSnapshot: initialSnapshot,
      currentVersion: 1,
      versions: [initialVersionRecord],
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

    const history = resolveVersionHistory(existing);
    const nextVersionNumber =
      Math.max(existing.currentVersion ?? 1, ...history.map((v) => v.version)) + 1;
    const nextWebhookPath = patch.webhookPath ?? existing.webhookPath;
    const nextTriggerEvents = patch.triggerEvents ?? existing.triggerEvents;
    const nextNodesSummary = nextBlueprint.nodes.map((n) => ({
      name: n.name,
      type: n.type,
    }));

    const nextVersionRecord: N8nWorkflowVersionRecord = {
      version: nextVersionNumber,
      name: nextBlueprint.name,
      active: nextBlueprint.active,
      webhookPath: nextWebhookPath,
      triggerEvents: nextTriggerEvents,
      nodeCount: nextBlueprint.nodes.length,
      nodesSummary: nextNodesSummary,
      blueprintSnapshot: nextBlueprint,
      changelog: patch.changelog?.trim() || 'Updated workflow configuration',
      source: 'UPDATE',
      createdByUserId: auditContext?.actorUserId,
      createdAt: new Date(),
    };

    const updated = await this.workflowRepo.updateInWorkspace(workspaceId, workflowId, {
      name: nextBlueprint.name,
      active: nextBlueprint.active,
      webhookPath: nextWebhookPath,
      triggerEvents: nextTriggerEvents,
      nodeCount: nextBlueprint.nodes.length,
      nodesSummary: nextNodesSummary,
      blueprintSnapshot: nextBlueprint,
      currentVersion: nextVersionNumber,
      versions: [...history, nextVersionRecord],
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

  /**
   * Lists immutable version snapshots recorded for a workspace n8n workflow.
   */
  public async listWorkflowVersions(
    workspaceId: string,
    workflowId: string,
  ): Promise<{
    workflowId: string;
    n8nWorkflowId: string;
    name: string;
    currentVersion: number;
    versions: ReturnType<typeof serializeVersionSnapshot>[];
  }> {
    const existing = await this.workflowRepo.findByIdInWorkspace(workspaceId, workflowId);
    if (!existing) {
      throw new NotFoundError('Workflow not found in workspace');
    }

    const history = resolveVersionHistory(existing)
      .slice()
      .sort((a, b) => b.version - a.version);

    return {
      workflowId: String(existing._id),
      n8nWorkflowId: existing.n8nWorkflowId,
      name: existing.name,
      currentVersion: existing.currentVersion ?? history[0]?.version ?? 1,
      versions: history.map(serializeVersionSnapshot),
    };
  }

  /**
   * Restores a historical workflow version in n8n and records a new forward immutable ROLLBACK version.
   */
  public async rollbackWorkflow(
    workspaceId: string,
    workflowId: string,
    input: RollbackN8nWorkflowRequestInput,
    auditContext?: WorkspaceAuditContext,
  ): Promise<{
    workflow: SerializedN8nWorkflow;
    rolledBackFromVersion: number;
    targetVersion: number;
    currentVersion: number;
  }> {
    const existing = await this.workflowRepo.findByIdInWorkspace(workspaceId, workflowId);
    if (!existing) {
      throw new NotFoundError('Workflow not found in workspace');
    }

    const history = resolveVersionHistory(existing);
    const target = history.find((v) => v.version === input.targetVersion);
    if (!target) {
      throw new NotFoundError(
        `Workflow version ${input.targetVersion} not found for workflow '${existing.name}'`,
      );
    }

    assertSafeWorkflowNodes(target.blueprintSnapshot.nodes);

    const restoredBlueprint: N8nWorkflowBlueprint = {
      name: target.name,
      active: target.active,
      nodes: target.blueprintSnapshot.nodes,
      connections: target.blueprintSnapshot.connections ?? {},
      settings: target.blueprintSnapshot.settings ?? { executionOrder: 'v1' },
    };

    const updateRes = await this.client.request<RemoteN8nWorkflowDto>(
      `/api/v1/workflows/${encodeURIComponent(existing.n8nWorkflowId)}`,
      {
        method: 'PUT',
        requireApiKey: true,
        body: {
          name: restoredBlueprint.name,
          nodes: restoredBlueprint.nodes,
          connections: restoredBlueprint.connections,
          settings: restoredBlueprint.settings,
        },
      },
    );

    if (!updateRes.ok) {
      throw new N8nApiError(
        `Failed to rollback workflow in n8n: ${updateRes.errorText ?? `HTTP ${updateRes.status}`}`,
        502,
      );
    }

    if (restoredBlueprint.active !== existing.active) {
      const actionPath = restoredBlueprint.active ? 'activate' : 'deactivate';
      const toggleRes = await this.client.request<RemoteN8nWorkflowDto>(
        `/api/v1/workflows/${encodeURIComponent(existing.n8nWorkflowId)}/${actionPath}`,
        { method: 'POST', requireApiKey: true },
      );
      if (!toggleRes.ok) {
        throw new N8nApiError(
          `Failed to ${actionPath} workflow during rollback: ${toggleRes.errorText ?? `HTTP ${toggleRes.status}`}`,
          502,
        );
      }
    }

    const previousVersion = existing.currentVersion ?? history[history.length - 1]?.version ?? 1;
    const nextVersion = Math.max(previousVersion, ...history.map((v) => v.version)) + 1;
    const rollbackRecord: N8nWorkflowVersionRecord = {
      version: nextVersion,
      name: restoredBlueprint.name,
      active: restoredBlueprint.active,
      webhookPath: target.webhookPath ?? existing.webhookPath,
      triggerEvents: target.triggerEvents ?? existing.triggerEvents,
      nodeCount: restoredBlueprint.nodes.length,
      nodesSummary: restoredBlueprint.nodes.map((n) => ({ name: n.name, type: n.type })),
      blueprintSnapshot: restoredBlueprint,
      changelog: input.changelog?.trim() || `Rolled back to v${input.targetVersion}`,
      source: 'ROLLBACK',
      createdByUserId: auditContext?.actorUserId,
      createdAt: new Date(),
    };

    const updated = await this.workflowRepo.updateInWorkspace(workspaceId, workflowId, {
      name: restoredBlueprint.name,
      active: restoredBlueprint.active,
      webhookPath: rollbackRecord.webhookPath,
      triggerEvents: rollbackRecord.triggerEvents,
      nodeCount: rollbackRecord.nodeCount,
      nodesSummary: rollbackRecord.nodesSummary,
      blueprintSnapshot: restoredBlueprint,
      currentVersion: nextVersion,
      versions: [...history, rollbackRecord],
      syncStatus: 'SYNCED',
      lastSyncedAt: new Date(),
    });

    if (existing.triggerSubscriptionId) {
      await this.triggers
        .updateSubscription(
          workspaceId,
          existing.triggerSubscriptionId,
          {
            enabled: restoredBlueprint.active,
            ...(rollbackRecord.webhookPath ? { webhookPath: rollbackRecord.webhookPath } : {}),
            ...(rollbackRecord.triggerEvents.length > 0
              ? { eventTypes: rollbackRecord.triggerEvents }
              : {}),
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
      previousState: { version: previousVersion, name: existing.name },
      newState: { version: nextVersion, name: restoredBlueprint.name },
      metadata: {
        event: 'N8N_WORKFLOW_ROLLED_BACK',
        targetVersion: input.targetVersion,
        n8nWorkflowId: existing.n8nWorkflowId,
      },
    });

    return {
      workflow: serializeWorkflow(updated ?? existing),
      rolledBackFromVersion: previousVersion,
      targetVersion: input.targetVersion,
      currentVersion: nextVersion,
    };
  }

  /**
   * Exports a workspace workflow into a portable, token-scrubbed JSON bundle compatible with n8n UI import.
   */
  public async exportWorkflow(
    workspaceId: string,
    workflowId: string,
    query: Partial<ExportN8nWorkflowQueryInput> = {},
    auditContext?: WorkspaceAuditContext,
  ): Promise<N8nWorkflowExportBundle> {
    let existing = await this.workflowRepo.findByIdInWorkspace(workspaceId, workflowId);
    if (!existing) {
      throw new NotFoundError('Workflow not found in workspace');
    }

    if (query.refreshRemote && this.client.isConfigured()) {
      const remoteRes = await this.client.request<RemoteN8nWorkflowDto>(
        `/api/v1/workflows/${encodeURIComponent(existing.n8nWorkflowId)}`,
        { requireApiKey: true },
      );
      if (remoteRes.ok && remoteRes.data) {
        const refreshed = await this.workflowRepo.updateInWorkspace(
          workspaceId,
          String(existing._id),
          {
            name: remoteRes.data.name ?? existing.name,
            active: Boolean(remoteRes.data.active),
            syncStatus: 'SYNCED',
            lastSyncedAt: new Date(),
          },
        );
        if (refreshed) {
          existing = refreshed;
        }
      }
    }

    const history = resolveVersionHistory(existing);
    const sanitizedJson = sanitizeBlueprintForExport(existing.blueprintSnapshot);
    const includeHistory = query.includeHistory !== false;

    const bundle: N8nWorkflowExportBundle = {
      schemaVersion: 'yt-studio-n8n-workflow/v1',
      exportedAt: new Date().toISOString(),
      workspaceId,
      workflow: {
        id: String(existing._id),
        n8nWorkflowId: existing.n8nWorkflowId,
        name: existing.name,
        version: existing.currentVersion ?? history[history.length - 1]?.version ?? 1,
        active: existing.active,
        ...(existing.templateId ? { templateId: existing.templateId } : {}),
        ...(existing.channelId ? { channelId: existing.channelId } : {}),
        ...(existing.webhookPath ? { webhookPath: existing.webhookPath } : {}),
        triggerEvents: existing.triggerEvents ?? [],
      },
      n8nJson: sanitizedJson,
      versions: includeHistory
        ? history.map((v) => ({
            ...serializeVersionSnapshot(v),
            blueprintSnapshot: sanitizeBlueprintForExport(v.blueprintSnapshot),
          }))
        : [],
    };

    await this.audit.recordSafe({
      workspaceId,
      userId: auditContext?.actorUserId,
      action: AuditAction.UPDATE,
      targetType: AuditTarget.WORKFLOW,
      targetId: String(existing._id),
      ipAddress: auditContext?.ipAddress,
      userAgent: auditContext?.userAgent,
      metadata: {
        event: 'N8N_WORKFLOW_EXPORTED',
        n8nWorkflowId: existing.n8nWorkflowId,
        version: bundle.workflow.version,
        includeHistory,
      },
    });

    return bundle;
  }

  /**
   * Imports a workflow from a YT Studio export bundle or raw n8n JSON, validates node safety,
   * provisions the workflow in n8n, optionally restores version lineage, and binds triggers.
   */
  public async importWorkflow(
    workspaceId: string,
    input: ImportN8nWorkflowRequestInput,
    auditContext?: WorkspaceAuditContext,
  ): Promise<{
    workflow: SerializedN8nWorkflow;
    importedFromVersionHistory: number;
    triggerSubscription?: Record<string, unknown>;
  }> {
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

    const bundle = input.bundle;
    const rawBlueprint = bundle?.n8nJson ?? input.n8nJson;
    if (!rawBlueprint) {
      throw new BadRequestError('Either bundle or n8nJson must be provided for import');
    }

    assertSafeWorkflowNodes(rawBlueprint.nodes);

    const resolvedName =
      input.customName?.trim() || bundle?.workflow.name || rawBlueprint.name;
    const resolvedWebhookPath =
      input.webhookPath ??
      bundle?.workflow.webhookPath ??
      extractWebhookPathFromNodes(rawBlueprint.nodes);
    const resolvedTriggerEvents =
      input.triggerEvents ?? bundle?.workflow.triggerEvents ?? [];
    const resolvedChannelId = input.channelId ?? bundle?.workflow.channelId;

    const createRes = await this.client.request<RemoteN8nWorkflowDto>('/api/v1/workflows', {
      method: 'POST',
      requireApiKey: true,
      body: {
        name: resolvedName,
        nodes: rawBlueprint.nodes,
        connections: rawBlueprint.connections ?? {},
        settings: rawBlueprint.settings ?? { executionOrder: 'v1' },
      },
    });

    if (!createRes.ok || !createRes.data?.id) {
      throw new N8nApiError(
        `Failed to import workflow into n8n: ${createRes.errorText ?? `HTTP ${createRes.status}`}`,
        createRes.status === 401 || createRes.status === 403 ? 502 : createRes.status || 502,
      );
    }

    const n8nWorkflowId = String(createRes.data.id);
    let isActive = Boolean(createRes.data.active);

    if (input.activate) {
      const activateRes = await this.client.request<RemoteN8nWorkflowDto>(
        `/api/v1/workflows/${encodeURIComponent(n8nWorkflowId)}/activate`,
        { method: 'POST', requireApiKey: true },
      );
      if (!activateRes.ok) {
        throw new N8nApiError(
          `Workflow '${n8nWorkflowId}' imported in n8n but activation failed: ${activateRes.errorText ?? `HTTP ${activateRes.status}`}`,
          502,
        );
      }
      isActive = true;
    }

    let triggerSubscription: Record<string, unknown> | undefined;
    let triggerSubscriptionId: string | undefined;

    if (
      input.autoRegisterTrigger !== false &&
      resolvedTriggerEvents.length > 0 &&
      resolvedWebhookPath
    ) {
      try {
        triggerSubscription = await this.triggers.createSubscription(
          workspaceId,
          {
            name: `wf-${n8nWorkflowId}-${resolvedName.slice(0, 48)}`,
            channelId: resolvedChannelId,
            eventTypes: resolvedTriggerEvents,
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
        // Subscription collision should never discard the imported workflow
      }
    }

    const importedBlueprint: N8nWorkflowBlueprint = {
      ...rawBlueprint,
      name: resolvedName,
      active: isActive,
    };

    const preservedHistory: N8nWorkflowVersionRecord[] =
      input.preserveVersionHistory !== false && bundle?.versions?.length
        ? bundle.versions.map((v) => {
            assertSafeWorkflowNodes(v.blueprintSnapshot.nodes);
            return {
              version: v.version,
              name: v.name,
              active: v.active,
              webhookPath: v.webhookPath,
              triggerEvents: v.triggerEvents ?? [],
              nodeCount: v.nodeCount,
              nodesSummary: v.nodesSummary ?? [],
              blueprintSnapshot: v.blueprintSnapshot,
              changelog: v.changelog,
              source: v.source,
              createdByUserId: v.createdByUserId,
              createdAt: new Date(v.createdAt),
            };
          })
        : [];

    const nextVersion =
      preservedHistory.length > 0
        ? Math.max(...preservedHistory.map((v) => v.version)) + 1
        : 1;

    const importRecord: N8nWorkflowVersionRecord = {
      version: nextVersion,
      name: resolvedName,
      active: isActive,
      webhookPath: resolvedWebhookPath,
      triggerEvents: resolvedTriggerEvents,
      nodeCount: importedBlueprint.nodes.length,
      nodesSummary: importedBlueprint.nodes.map((n) => ({ name: n.name, type: n.type })),
      blueprintSnapshot: importedBlueprint,
      changelog:
        input.changelog?.trim() ||
        (bundle
          ? `Imported from export bundle (${bundle.workflow.name} v${bundle.workflow.version})`
          : 'Imported from raw n8n JSON'),
      source: 'IMPORT',
      createdByUserId: auditContext?.actorUserId,
      createdAt: new Date(),
    };

    const saved = await this.workflowRepo.createWorkflow({
      workspaceId,
      channelId: resolvedChannelId,
      n8nWorkflowId,
      name: resolvedName,
      templateId: bundle?.workflow.templateId,
      webhookPath: resolvedWebhookPath,
      triggerEvents: resolvedTriggerEvents,
      triggerSubscriptionId,
      active: isActive,
      nodeCount: importedBlueprint.nodes.length,
      nodesSummary: importRecord.nodesSummary,
      blueprintSnapshot: importedBlueprint,
      currentVersion: nextVersion,
      versions: [...preservedHistory, importRecord],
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
        currentVersion: nextVersion,
        preservedHistoryCount: preservedHistory.length,
      },
      metadata: {
        event: 'N8N_WORKFLOW_IMPORTED',
        fromBundle: Boolean(bundle),
      },
    });

    return {
      workflow: serializeWorkflow(saved),
      importedFromVersionHistory: preservedHistory.length,
      ...(triggerSubscription ? { triggerSubscription } : {}),
    };
  }
}

export const n8nWorkflowService = new N8nWorkflowService();
