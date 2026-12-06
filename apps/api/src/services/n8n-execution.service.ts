import {
  AuditAction,
  AuditTarget,
  type ListN8nExecutionsQueryInput,
  type N8nExecutionMode,
  type N8nExecutionNodeLog,
  type N8nExecutionStatus,
  type ReplayN8nExecutionRequestInput,
  type SyncN8nExecutionsRequestInput,
} from '@yt-studio/shared';
import { redactSensitiveTokens } from '@yt-studio/agents';
import { ConflictError, N8nApiError, NotFoundError } from '../errors/app-error.js';
import { type IN8nExecutionLogDocument } from '../models/n8n-execution-log.model.js';
import {
  n8nExecutionLogRepository,
  type ExecutionSummaryMetrics,
  type IN8nExecutionLogRepository,
} from '../repositories/n8n-execution-log.repository.js';
import {
  n8nWorkflowRepository,
  type IN8nWorkflowRepository,
} from '../repositories/n8n-workflow.repository.js';
import { auditService, type IAuditService } from './audit.service.js';
import { n8nClientService, type N8nClientService } from './n8n-client.service.js';
import { type WorkspaceAuditContext } from './workspace.service.js';

export type SerializedN8nExecutionLog = Record<string, unknown>;

interface UpstreamN8nRunStep {
  executionTime?: number;
  executionStatus?: string;
  error?: { message?: string };
  data?: { main?: unknown[][] };
}

interface UpstreamN8nExecutionDto {
  id: string | number;
  finished?: boolean;
  mode?: string;
  startedAt?: string;
  stoppedAt?: string;
  status?: string;
  workflowId?: string | number;
  data?: {
    resultData?: {
      error?: { message?: string };
      runData?: Record<string, UpstreamN8nRunStep[]>;
    };
  };
}

interface UpstreamN8nExecutionListResponse {
  data?: UpstreamN8nExecutionDto[];
}

function serializeExecution(doc: IN8nExecutionLogDocument): SerializedN8nExecutionLog {
  return (typeof doc.toJSON === 'function' ? doc.toJSON() : doc) as SerializedN8nExecutionLog;
}

function scrubLogString(raw?: string, maxLen = 500): string | undefined {
  if (!raw) return undefined;
  const { sanitizedText } = redactSensitiveTokens(raw);
  return sanitizedText.trim().slice(0, maxLen) || undefined;
}

export function mapUpstreamExecutionStatus(
  rawStatus?: string,
  finished?: boolean,
): N8nExecutionStatus {
  const normalized = (rawStatus ?? '').trim().toLowerCase();
  if (normalized === 'success') return 'SUCCEEDED';
  if (normalized === 'error' || normalized === 'crashed') return 'FAILED';
  if (normalized === 'waiting') return 'WAITING';
  if (normalized === 'canceled' || normalized === 'cancelled') return 'CANCELED';
  if (normalized === 'running' || normalized === 'new') return 'RUNNING';
  return finished ? 'SUCCEEDED' : 'RUNNING';
}

function normalizeMode(rawMode?: string): N8nExecutionMode {
  if (
    rawMode === 'webhook' ||
    rawMode === 'trigger' ||
    rawMode === 'manual' ||
    rawMode === 'retry' ||
    rawMode === 'internal'
  ) {
    return rawMode;
  }
  return 'webhook';
}

export function extractNodeLogs(
  dto: UpstreamN8nExecutionDto,
): { nodeLogs: N8nExecutionNodeLog[]; errorMessage?: string } {
  const runData = dto.data?.resultData?.runData;
  const nodeLogs: N8nExecutionNodeLog[] = [];
  let topError = scrubLogString(dto.data?.resultData?.error?.message);

  if (runData && typeof runData === 'object') {
    for (const [nodeName, runs] of Object.entries(runData)) {
      if (!Array.isArray(runs) || runs.length === 0) continue;
      const lastRun = runs[runs.length - 1]!;
      const stepError = scrubLogString(lastRun.error?.message);
      if (!topError && stepError) {
        topError = stepError;
      }
      const stepStatus: N8nExecutionNodeLog['status'] =
        lastRun.error || lastRun.executionStatus === 'error'
          ? 'FAILED'
          : lastRun.executionStatus === 'running'
            ? 'RUNNING'
            : 'SUCCEEDED';
      const firstMainBranch = Array.isArray(lastRun.data?.main?.[0])
        ? lastRun.data.main[0].length
        : undefined;

      nodeLogs.push({
        nodeName: nodeName.slice(0, 160),
        status: stepStatus,
        ...(typeof lastRun.executionTime === 'number' && lastRun.executionTime >= 0
          ? { executionTimeMs: Math.round(lastRun.executionTime) }
          : {}),
        ...(firstMainBranch !== undefined ? { itemsOut: firstMainBranch } : {}),
        ...(stepError ? { errorMessage: stepError } : {}),
      });
    }
  }

  return { nodeLogs, errorMessage: topError };
}

/**
 * Syncs, scrubs, persists, and queries workspace-isolated n8n workflow execution histories
 * and per-node step logs for in-app observability.
 */
export class N8nExecutionService {
  private readonly execRepo: IN8nExecutionLogRepository;
  private readonly workflowRepo: IN8nWorkflowRepository;
  private readonly client: N8nClientService;
  private readonly audit: IAuditService;

  constructor(deps?: {
    execRepo?: IN8nExecutionLogRepository;
    workflowRepo?: IN8nWorkflowRepository;
    client?: N8nClientService;
    audit?: IAuditService;
  }) {
    this.execRepo = deps?.execRepo ?? n8nExecutionLogRepository;
    this.workflowRepo = deps?.workflowRepo ?? n8nWorkflowRepository;
    this.client = deps?.client ?? n8nClientService;
    this.audit = deps?.audit ?? auditService;
  }

  public async syncExecutions(
    workspaceId: string,
    input: Partial<SyncN8nExecutionsRequestInput> = {},
    auditContext?: WorkspaceAuditContext,
  ): Promise<{ syncedCount: number; executions: SerializedN8nExecutionLog[] }> {
    const workflowPage = await this.workflowRepo.listByWorkspace(workspaceId, {
      page: 1,
      limit: 100,
    });
    const byRemoteId = new Map(
      workflowPage.data.map((wf) => [wf.n8nWorkflowId, wf]),
    );

    let remoteWorkflowFilter: string | undefined;
    if (input.workflowId) {
      const targetWf = await this.workflowRepo.findByIdInWorkspace(
        workspaceId,
        input.workflowId,
      );
      if (!targetWf) {
        throw new NotFoundError('Referenced workflow not found in workspace');
      }
      remoteWorkflowFilter = targetWf.n8nWorkflowId;
    }

    const limit = input.limit ?? 25;
    const includeData = input.includeNodeData ?? true;
    const params = new URLSearchParams({
      limit: String(limit),
      includeData: String(includeData),
    });
    if (remoteWorkflowFilter) {
      params.set('workflowId', remoteWorkflowFilter);
    }

    const res = await this.client.request<UpstreamN8nExecutionListResponse>(
      `/api/v1/executions?${params.toString()}`,
      { requireApiKey: true },
    );

    if (!res.ok) {
      throw new N8nApiError(
        `Failed to fetch executions from n8n: ${res.errorText ?? `HTTP ${res.status}`}`,
        res.status === 401 || res.status === 403 ? 502 : res.status || 502,
      );
    }

    const rawItems = Array.isArray(res.data?.data) ? res.data.data : [];
    const syncedDocs: IN8nExecutionLogDocument[] = [];
    const now = new Date();

    for (const item of rawItems) {
      const remoteWfId = item.workflowId !== undefined ? String(item.workflowId) : undefined;
      if (!remoteWfId) continue;
      const ownedWf = byRemoteId.get(remoteWfId);
      if (!ownedWf) {
        // Strict tenant boundary: never import executions from workflows outside workspace
        continue;
      }

      const startedAt = item.startedAt ? new Date(item.startedAt) : now;
      const finishedAt = item.stoppedAt ? new Date(item.stoppedAt) : undefined;
      const durationMs =
        finishedAt && !Number.isNaN(finishedAt.getTime())
          ? Math.max(0, finishedAt.getTime() - startedAt.getTime())
          : undefined;
      const status = mapUpstreamExecutionStatus(item.status, item.finished);
      const { nodeLogs, errorMessage } = extractNodeLogs(item);

      const saved = await this.execRepo.upsertExecutionLog({
        workspaceId,
        workflowId: String(ownedWf._id),
        n8nWorkflowId: ownedWf.n8nWorkflowId,
        workflowName: ownedWf.name,
        n8nExecutionId: String(item.id),
        status,
        mode: normalizeMode(item.mode),
        startedAt,
        finishedAt,
        durationMs,
        nodeLogs,
        summary: `${ownedWf.name}: ${status} (${nodeLogs.length} node step(s))`,
        errorMessage,
        syncedAt: now,
      });
      syncedDocs.push(saved);
    }

    await this.audit.recordSafe({
      workspaceId,
      userId: auditContext?.actorUserId,
      action: AuditAction.UPDATE,
      targetType: AuditTarget.WORKFLOW,
      targetId: input.workflowId ?? workspaceId,
      ipAddress: auditContext?.ipAddress,
      userAgent: auditContext?.userAgent,
      metadata: {
        event: 'N8N_EXECUTIONS_SYNCED',
        syncedCount: syncedDocs.length,
      },
    });

    return {
      syncedCount: syncedDocs.length,
      executions: syncedDocs.map(serializeExecution),
    };
  }

  public async listExecutions(
    workspaceId: string,
    query: Partial<ListN8nExecutionsQueryInput> = {},
  ): Promise<{
    executions: SerializedN8nExecutionLog[];
    pagination: { total: number; page: number; limit: number; totalPages: number };
    summary: ExecutionSummaryMetrics;
  }> {
    if (query.syncRemote && this.client.isConfigured()) {
      await this.syncExecutions(workspaceId, {
        workflowId: query.workflowId,
        limit: query.limit ?? 20,
      }).catch(() => undefined);
    }

    const [page, summary] = await Promise.all([
      this.execRepo.listByWorkspace(workspaceId, query),
      this.execRepo.getSummaryInWorkspace(workspaceId, query.workflowId),
    ]);

    return {
      executions: page.data.map(serializeExecution),
      pagination: {
        total: page.total,
        page: page.page,
        limit: page.limit,
        totalPages: page.totalPages,
      },
      summary,
    };
  }

  public async getExecution(
    workspaceId: string,
    executionId: string,
    options?: { refreshRemote?: boolean },
  ): Promise<SerializedN8nExecutionLog> {
    let existing = await this.execRepo.findByIdInWorkspace(workspaceId, executionId);
    if (!existing) {
      throw new NotFoundError('Workflow execution log not found in workspace');
    }

    if (options?.refreshRemote && this.client.isConfigured()) {
      const res = await this.client.request<UpstreamN8nExecutionDto>(
        `/api/v1/executions/${encodeURIComponent(existing.n8nExecutionId)}?includeData=true`,
        { requireApiKey: true },
      );
      if (res.ok && res.data) {
        const startedAt = res.data.startedAt
          ? new Date(res.data.startedAt)
          : existing.startedAt;
        const finishedAt = res.data.stoppedAt
          ? new Date(res.data.stoppedAt)
          : existing.finishedAt;
        const durationMs =
          finishedAt !== undefined
            ? Math.max(0, finishedAt.getTime() - startedAt.getTime())
            : existing.durationMs;
        const { nodeLogs, errorMessage } = extractNodeLogs(res.data);

        existing = await this.execRepo.upsertExecutionLog({
          workspaceId,
          workflowId: existing.workflowId,
          n8nWorkflowId: existing.n8nWorkflowId,
          workflowName: existing.workflowName,
          n8nExecutionId: existing.n8nExecutionId,
          status: mapUpstreamExecutionStatus(res.data.status, res.data.finished),
          mode: normalizeMode(res.data.mode),
          startedAt,
          finishedAt,
          durationMs,
          nodeLogs: nodeLogs.length > 0 ? nodeLogs : existing.nodeLogs,
          summary: existing.summary,
          errorMessage: errorMessage ?? existing.errorMessage,
          syncedAt: new Date(),
        });
      }
    }

    return serializeExecution(existing);
  }

  /**
   * Triggers an upstream n8n execution retry for a FAILED or CANCELED execution log
   * and persists a linked retry execution log with `retriedFromExecutionId` and `retryCount`.
   */
  public async retryExecution(
    workspaceId: string,
    executionId: string,
    input: ReplayN8nExecutionRequestInput = {},
    auditContext?: WorkspaceAuditContext,
  ): Promise<SerializedN8nExecutionLog> {
    const existing = await this.execRepo.findByIdInWorkspace(workspaceId, executionId);
    if (!existing) {
      throw new NotFoundError('Execution log not found');
    }

    if (existing.status !== 'FAILED' && existing.status !== 'CANCELED') {
      throw new ConflictError(
        `Execution cannot be retried from status ${existing.status}`,
      );
    }

    const res = await this.client.request<
      | UpstreamN8nExecutionDto
      | { data?: UpstreamN8nExecutionDto | { id?: string | number; retried?: boolean } }
    >(
      `/api/v1/executions/${encodeURIComponent(existing.n8nExecutionId)}/retry`,
      {
        method: 'POST',
        requireApiKey: true,
        body:
          input.loadWorkflow !== undefined
            ? { loadWorkflow: input.loadWorkflow }
            : {},
      },
    );

    if (!res.ok) {
      throw new N8nApiError(
        res.errorText || `n8n execution retry failed (${res.status})`,
      );
    }

    const payload =
      res.data && typeof res.data === 'object' && 'data' in res.data && res.data.data
        ? (res.data.data as UpstreamN8nExecutionDto)
        : (res.data as UpstreamN8nExecutionDto | undefined);

    const newN8nExecutionId =
      payload?.id !== undefined && String(payload.id).trim().length > 0
        ? String(payload.id)
        : `${existing.n8nExecutionId}-retry-${Date.now()}`;

    const nextRetryCount = (existing.retryCount ?? 0) + 1;
    const startedAt = payload?.startedAt ? new Date(payload.startedAt) : new Date();
    const finishedAt = payload?.stoppedAt ? new Date(payload.stoppedAt) : undefined;
    const durationMs = finishedAt
      ? Math.max(0, finishedAt.getTime() - startedAt.getTime())
      : undefined;
    const { nodeLogs, errorMessage } = payload
      ? extractNodeLogs(payload)
      : { nodeLogs: [] as N8nExecutionNodeLog[], errorMessage: undefined };
    const status =
      payload?.status !== undefined || payload?.finished !== undefined
        ? mapUpstreamExecutionStatus(payload.status, payload.finished)
        : 'RUNNING';

    const saved = await this.execRepo.upsertExecutionLog({
      workspaceId,
      workflowId: existing.workflowId,
      n8nWorkflowId: existing.n8nWorkflowId,
      workflowName: existing.workflowName,
      n8nExecutionId: newN8nExecutionId,
      retriedFromExecutionId: String(existing._id),
      retryCount: nextRetryCount,
      status,
      mode: normalizeMode(payload?.mode ?? 'retry'),
      startedAt,
      finishedAt,
      durationMs,
      nodeLogs,
      summary: `${existing.workflowName}: ${status} (retry #${nextRetryCount} of #${existing.n8nExecutionId})`,
      errorMessage,
      syncedAt: new Date(),
    });

    await this.audit.recordSafe({
      workspaceId,
      userId: auditContext?.actorUserId,
      action: AuditAction.UPDATE,
      targetType: AuditTarget.WORKFLOW,
      targetId: String(saved._id),
      ipAddress: auditContext?.ipAddress,
      userAgent: auditContext?.userAgent,
      metadata: {
        event: 'N8N_EXECUTION_RETRIED',
        sourceExecutionId: String(existing._id),
        sourceN8nExecutionId: existing.n8nExecutionId,
        newExecutionId: String(saved._id),
        newN8nExecutionId,
        retryCount: nextRetryCount,
        loadWorkflow: input.loadWorkflow,
      },
    });

    return serializeExecution(saved);
  }
}

export const n8nExecutionService = new N8nExecutionService();
