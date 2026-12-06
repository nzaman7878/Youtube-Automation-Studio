import crypto from 'node:crypto';
import {
  AuditAction,
  AuditTarget,
  N8N_WEBHOOK_HEADERS,
  N8nInboundWebhookRequestSchema,
  signWebhookPayload,
  verifyWebhookSignature,
  type DispatchN8nWebhookRequestInput,
  type ListWebhookDeliveriesQueryInput,
  type N8nWebhookPayload,
  type ReplayWebhookDeliveryRequestInput,
  type RetryAllFailedDeliveriesRequestInput,
  type WebhookEventType,
} from '@yt-studio/shared';
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
  UnauthorizedError,
} from '../errors/app-error.js';
import { type IWebhookDeliveryDocument } from '../models/webhook-delivery.model.js';
import {
  webhookDeliveryRepository,
  type IWebhookDeliveryRepository,
} from '../repositories/webhook-delivery.repository.js';
import {
  workspaceRepository,
  type IWorkspaceRepository,
} from '../repositories/workspace.repository.js';
import { auditService, type IAuditService } from './audit.service.js';
import {
  n8nClientService,
  type N8nClientService,
} from './n8n-client.service.js';
import { type WorkspaceAuditContext } from './workspace.service.js';

export type SerializedWebhookDelivery = Record<string, unknown>;

function serializeDelivery(doc: IWebhookDeliveryDocument): SerializedWebhookDelivery {
  return (typeof doc.toJSON === 'function' ? doc.toJSON() : doc) as SerializedWebhookDelivery;
}

export interface DispatchWebhookOutcome {
  payload: N8nWebhookPayload;
  delivery: SerializedWebhookDelivery;
}

export interface InboundWebhookAck {
  accepted: boolean;
  duplicate: boolean;
  eventId: string;
  action: string;
  workspaceId: string;
  deliveryId: string;
  receivedAt: string;
}

export interface BatchReplayWebhookOutcome {
  attempted: number;
  succeeded: number;
  failed: number;
  results: SerializedWebhookDelivery[];
}

interface SignedDeliveryAttemptOutcome {
  signedPayload: N8nWebhookPayload;
  signaturePrefix: string;
  status: 'DELIVERED' | 'FAILED';
  attempts: number;
  httpStatus?: number;
  latencyMs?: number;
  responseSnippet?: string;
  errorMessage?: string;
  retryDelaysMs: number[];
}

function isTransientDeliveryFailure(
  httpStatus?: number,
  threw?: boolean,
): boolean {
  if (threw || httpStatus === undefined) return true;
  return httpStatus === 429 || httpStatus >= 500;
}

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Orchestrates signed outbound webhooks to n8n and cryptographically verified,
 * idempotent inbound webhook callbacks from n8n back into YT Automation Studio.
 */
export class N8nWebhookService {
  private readonly client: N8nClientService;
  private readonly deliveryRepo: IWebhookDeliveryRepository;
  private readonly workspaceRepo: IWorkspaceRepository;
  private readonly audit: IAuditService;
  private readonly sleepFn: (ms: number) => Promise<void>;
  private readonly defaultMaxRetries: number;
  private readonly baseRetryDelayMs: number;

  constructor(deps?: {
    client?: N8nClientService;
    deliveryRepo?: IWebhookDeliveryRepository;
    workspaceRepo?: IWorkspaceRepository;
    audit?: IAuditService;
    sleepFn?: (ms: number) => Promise<void>;
    defaultMaxRetries?: number;
    baseRetryDelayMs?: number;
  }) {
    this.client = deps?.client ?? n8nClientService;
    this.deliveryRepo = deps?.deliveryRepo ?? webhookDeliveryRepository;
    this.workspaceRepo = deps?.workspaceRepo ?? workspaceRepository;
    this.audit = deps?.audit ?? auditService;
    this.sleepFn = deps?.sleepFn ?? defaultSleep;
    this.defaultMaxRetries = deps?.defaultMaxRetries ?? 2;
    this.baseRetryDelayMs =
      deps?.baseRetryDelayMs ?? (process.env['NODE_ENV'] === 'test' ? 1 : 250);
  }

  private async attemptSignedDelivery(params: {
    workspaceId: string;
    channelId?: string;
    eventId: string;
    eventType: WebhookEventType;
    webhookPath: string;
    data: Record<string, unknown>;
    maxRetries: number;
  }): Promise<SignedDeliveryAttemptOutcome> {
    const totalAttempts = Math.max(1, params.maxRetries + 1);
    const retryDelaysMs: number[] = [];

    let signedPayload!: N8nWebhookPayload;
    let signaturePrefix = '';
    let status: 'DELIVERED' | 'FAILED' = 'FAILED';
    let httpStatus: number | undefined;
    let latencyMs: number | undefined;
    let responseSnippet: string | undefined;
    let errorMessage: string | undefined;
    let attempts = 0;

    for (let attempt = 1; attempt <= totalAttempts; attempt += 1) {
      attempts = attempt;
      if (attempt > 1) {
        const delayMs = this.baseRetryDelayMs * 2 ** (attempt - 2);
        retryDelaysMs.push(delayMs);
        await this.sleepFn(delayMs);
      }

      const timestamp = new Date().toISOString();
      const unsignedEnvelope = {
        eventId: params.eventId,
        eventType: params.eventType,
        workspaceId: params.workspaceId,
        ...(params.channelId ? { channelId: params.channelId } : {}),
        data: params.data,
        timestamp,
      };

      const rawBody = JSON.stringify(unsignedEnvelope);
      const signature = signWebhookPayload({
        secret: this.client.getWebhookSecret(),
        timestamp,
        body: rawBody,
      });

      signedPayload = {
        ...unsignedEnvelope,
        signature,
      };
      signaturePrefix = signature.slice(0, 18);

      const headers: Record<string, string> = {
        [N8N_WEBHOOK_HEADERS.SIGNATURE]: signature,
        [N8N_WEBHOOK_HEADERS.TIMESTAMP]: timestamp,
        [N8N_WEBHOOK_HEADERS.EVENT_ID]: params.eventId,
        [N8N_WEBHOOK_HEADERS.WORKSPACE_ID]: params.workspaceId,
      };

      let threw = false;
      httpStatus = undefined;
      latencyMs = undefined;
      responseSnippet = undefined;
      errorMessage = undefined;

      try {
        const res = await this.client.postWebhook(
          params.webhookPath,
          unsignedEnvelope,
          headers,
        );
        httpStatus = res.status;
        latencyMs = res.latencyMs;
        responseSnippet = res.responseText || undefined;
        if (res.ok) {
          status = 'DELIVERED';
          break;
        }
        errorMessage = `n8n webhook target returned HTTP ${res.status}`;
      } catch (err) {
        threw = true;
        errorMessage = err instanceof Error ? err.message : String(err);
      }

      if (!isTransientDeliveryFailure(httpStatus, threw)) {
        break;
      }
    }

    return {
      signedPayload,
      signaturePrefix,
      status,
      attempts,
      httpStatus,
      latencyMs,
      responseSnippet,
      errorMessage: errorMessage?.slice(0, 500),
      retryDelaysMs,
    };
  }

  /**
   * Builds a canonical `N8nWebhookPayload`, signs `${timestamp}.${jsonBody}` with HMAC-SHA256,
   * delivers it to n8n with bounded exponential-backoff retries for transient failures,
   * and records the delivery attempt in MongoDB.
   */
  public async dispatchOutboundEvent(
    workspaceId: string,
    input: DispatchN8nWebhookRequestInput,
    auditContext?: WorkspaceAuditContext,
    options?: { maxRetries?: number },
  ): Promise<DispatchWebhookOutcome> {
    const eventId = crypto.randomUUID();
    const maxRetries = Math.max(0, options?.maxRetries ?? this.defaultMaxRetries);
    const dataPayload = input.data ?? {};

    const outcome = await this.attemptSignedDelivery({
      workspaceId,
      channelId: input.channelId,
      eventId,
      eventType: input.eventType,
      webhookPath: input.webhookPath,
      data: dataPayload,
      maxRetries,
    });

    const doc = await this.deliveryRepo.createDelivery({
      workspaceId,
      channelId: input.channelId,
      direction: 'OUTBOUND',
      eventId,
      eventType: input.eventType,
      targetPath: input.webhookPath,
      status: outcome.status,
      httpStatus: outcome.httpStatus,
      attempts: outcome.attempts,
      latencyMs: outcome.latencyMs,
      signaturePrefix: outcome.signaturePrefix,
      payloadSummary: {
        dataKeys: Object.keys(dataPayload),
      },
      payloadData: dataPayload,
      replayCount: 0,
      responseSnippet: outcome.responseSnippet,
      errorMessage: outcome.errorMessage,
      deliveredAt: outcome.status === 'DELIVERED' ? new Date() : undefined,
    });

    await this.audit.recordSafe({
      workspaceId,
      userId: auditContext?.actorUserId,
      action: outcome.status === 'DELIVERED' ? AuditAction.CREATE : AuditAction.REJECT,
      targetType: AuditTarget.WORKFLOW,
      targetId: String(doc._id),
      ipAddress: auditContext?.ipAddress,
      userAgent: auditContext?.userAgent,
      metadata: {
        event: 'N8N_WEBHOOK_DISPATCHED',
        eventType: input.eventType,
        eventId,
        targetPath: input.webhookPath,
        status: outcome.status,
        httpStatus: outcome.httpStatus,
        attempts: outcome.attempts,
        retryDelaysMs: outcome.retryDelaysMs,
      },
    });

    return {
      payload: outcome.signedPayload,
      delivery: serializeDelivery(doc),
    };
  }

  /**
   * Verifies inbound n8n webhook HMAC signature & replay window, validates contract schema,
   * enforces workspace-scoped idempotency on `eventId`, and logs audit telemetry.
   */
  public async handleInboundWebhook(params: {
    rawBody?: string;
    parsedBody: unknown;
    signature?: string;
    timestamp?: string;
    eventIdHeader?: string;
    ipAddress?: string;
    userAgent?: string;
  }): Promise<InboundWebhookAck> {
    const bodyToVerify =
      params.rawBody && params.rawBody.length > 0
        ? params.rawBody
        : JSON.stringify(params.parsedBody ?? {});

    const sigCheck = verifyWebhookSignature({
      secret: this.client.getWebhookSecret(),
      timestamp: params.timestamp,
      signature: params.signature,
      body: bodyToVerify,
    });

    const rawRecord =
      params.parsedBody && typeof params.parsedBody === 'object'
        ? (params.parsedBody as Record<string, unknown>)
        : {};
    const inferredWorkspaceId =
      typeof rawRecord['workspaceId'] === 'string' && rawRecord['workspaceId'].trim()
        ? rawRecord['workspaceId'].trim()
        : undefined;

    if (!sigCheck.valid) {
      if (inferredWorkspaceId) {
        await this.audit.recordSafe({
          workspaceId: inferredWorkspaceId,
          action: AuditAction.REJECT,
          targetType: AuditTarget.WORKFLOW,
          targetId:
            typeof rawRecord['eventId'] === 'string'
              ? rawRecord['eventId']
              : inferredWorkspaceId,
          ipAddress: params.ipAddress,
          userAgent: params.userAgent,
          metadata: {
            event: 'N8N_INBOUND_SIGNATURE_REJECTED',
            reason: sigCheck.reason,
          },
        });
      }
      throw new UnauthorizedError(
        `Invalid webhook signature (${sigCheck.reason ?? 'verification_failed'})`,
      );
    }

    const parsed = N8nInboundWebhookRequestSchema.safeParse(params.parsedBody);
    if (!parsed.success) {
      const msg = parsed.error.errors
        .map((e) => `${e.path.join('.') || 'body'}: ${e.message}`)
        .join('; ');
      throw new BadRequestError(`Invalid n8n inbound webhook payload: ${msg}`);
    }

    const input = parsed.data;
    if (
      params.eventIdHeader &&
      params.eventIdHeader.trim() !== input.eventId
    ) {
      throw new BadRequestError('x-yt-studio-event-id header does not match payload eventId');
    }

    const workspace = await this.workspaceRepo.findById(input.workspaceId);
    if (!workspace) {
      throw new NotFoundError('Referenced workspace not found');
    }

    const existing = await this.deliveryRepo.findByEventId(
      input.workspaceId,
      'INBOUND',
      input.eventId,
    );
    if (existing) {
      return {
        accepted: true,
        duplicate: true,
        eventId: input.eventId,
        action: input.action,
        workspaceId: input.workspaceId,
        deliveryId: String(existing._id),
        receivedAt: existing.createdAt.toISOString(),
      };
    }

    const saved = await this.deliveryRepo.createDelivery({
      workspaceId: input.workspaceId,
      channelId: input.channelId,
      direction: 'INBOUND',
      eventId: input.eventId,
      eventType: input.action,
      targetPath: '/api/v1/n8n/webhooks/inbound',
      workflowId: input.workflowId,
      executionId: input.executionId,
      status: 'PROCESSED',
      httpStatus: 200,
      attempts: 1,
      signaturePrefix: params.signature?.slice(0, 18),
      payloadSummary: {
        action: input.action,
        videoId: input.videoId,
        payloadKeys: Object.keys(input.payload ?? {}),
      },
      deliveredAt: new Date(),
    });

    await this.audit.recordSafe({
      workspaceId: input.workspaceId,
      action: AuditAction.CREATE,
      targetType: AuditTarget.WORKFLOW,
      targetId: String(saved._id),
      ipAddress: params.ipAddress,
      userAgent: params.userAgent,
      metadata: {
        event: 'N8N_INBOUND_WEBHOOK_PROCESSED',
        eventId: input.eventId,
        action: input.action,
        workflowId: input.workflowId,
        executionId: input.executionId,
      },
    });

    return {
      accepted: true,
      duplicate: false,
      eventId: input.eventId,
      action: input.action,
      workspaceId: input.workspaceId,
      deliveryId: String(saved._id),
      receivedAt: saved.createdAt.toISOString(),
    };
  }

  public async listDeliveries(
    workspaceId: string,
    query: Partial<ListWebhookDeliveriesQueryInput> = {},
  ): Promise<{
    deliveries: SerializedWebhookDelivery[];
    pagination: { total: number; page: number; limit: number; totalPages: number };
  }> {
    const page = await this.deliveryRepo.listByWorkspace(workspaceId, query);
    return {
      deliveries: page.data.map(serializeDelivery),
      pagination: {
        total: page.total,
        page: page.page,
        limit: page.limit,
        totalPages: page.totalPages,
      },
    };
  }

  /**
   * Re-signs and replays a previously failed OUTBOUND webhook delivery in the same workspace.
   */
  public async replayDelivery(
    workspaceId: string,
    deliveryId: string,
    input: ReplayWebhookDeliveryRequestInput = {},
    auditContext?: WorkspaceAuditContext,
  ): Promise<DispatchWebhookOutcome> {
    if (
      !this.deliveryRepo.findByIdInWorkspace ||
      !this.deliveryRepo.recordReplayResult
    ) {
      throw new BadRequestError(
        'Webhook delivery repository does not support replay operations',
      );
    }

    const existing = await this.deliveryRepo.findByIdInWorkspace(
      workspaceId,
      deliveryId,
    );
    if (!existing) {
      throw new NotFoundError('Webhook delivery not found');
    }

    if (existing.direction !== 'OUTBOUND') {
      throw new BadRequestError('Only OUTBOUND webhook deliveries can be replayed');
    }

    if (existing.status === 'DELIVERED') {
      throw new ConflictError(
        'Webhook delivery has already succeeded and cannot be replayed',
      );
    }

    const targetPath =
      input.webhookPath?.trim() ||
      existing.targetPath ||
      'webhook/yt-studio-events';
    const dataPayload = existing.payloadData ?? {};
    const maxRetries = Math.max(0, input.maxRetries ?? 0);

    const outcome = await this.attemptSignedDelivery({
      workspaceId,
      channelId: existing.channelId,
      eventId: existing.eventId,
      eventType: existing.eventType as WebhookEventType,
      webhookPath: targetPath,
      data: dataPayload,
      maxRetries,
    });

    const now = new Date();
    const updated = await this.deliveryRepo.recordReplayResult(
      workspaceId,
      deliveryId,
      {
        status: outcome.status,
        targetPath,
        httpStatus: outcome.httpStatus,
        attemptIncrement: outcome.attempts,
        latencyMs: outcome.latencyMs,
        signaturePrefix: outcome.signaturePrefix,
        responseSnippet: outcome.responseSnippet,
        errorMessage: outcome.errorMessage ?? '',
        deliveredAt:
          outcome.status === 'DELIVERED' ? now : existing.deliveredAt,
        lastReplayedAt: now,
      },
    );

    if (!updated) {
      throw new NotFoundError('Webhook delivery not found');
    }

    await this.audit.recordSafe({
      workspaceId,
      userId: auditContext?.actorUserId,
      action: AuditAction.UPDATE,
      targetType: AuditTarget.WORKFLOW,
      targetId: String(updated._id),
      ipAddress: auditContext?.ipAddress,
      userAgent: auditContext?.userAgent,
      metadata: {
        event: 'N8N_WEBHOOK_REPLAYED',
        eventId: existing.eventId,
        targetPath,
        status: outcome.status,
        httpStatus: outcome.httpStatus,
        replayCount: updated.replayCount,
      },
    });

    return {
      payload: outcome.signedPayload,
      delivery: serializeDelivery(updated),
    };
  }

  /**
   * Replays all failed OUTBOUND webhook deliveries in the workspace (bounded by `limit`).
   */
  public async replayAllFailedDeliveries(
    workspaceId: string,
    input: Partial<RetryAllFailedDeliveriesRequestInput> = {},
    auditContext?: WorkspaceAuditContext,
  ): Promise<BatchReplayWebhookOutcome> {
    const page = await this.deliveryRepo.listByWorkspace(workspaceId, {
      direction: 'OUTBOUND',
      status: 'FAILED',
      ...(input.eventType ? { eventType: input.eventType } : {}),
      page: 1,
      limit: input.limit ?? 25,
    });

    const results: SerializedWebhookDelivery[] = [];
    let succeeded = 0;
    let failed = 0;

    for (const candidate of page.data) {
      const outcome = await this.replayDelivery(
        workspaceId,
        String(candidate._id),
        { maxRetries: input.maxRetries ?? 0 },
        auditContext,
      );
      results.push(outcome.delivery);
      if (outcome.delivery['status'] === 'DELIVERED') {
        succeeded += 1;
      } else {
        failed += 1;
      }
    }

    await this.audit.recordSafe({
      workspaceId,
      userId: auditContext?.actorUserId,
      action: AuditAction.UPDATE,
      targetType: AuditTarget.WORKFLOW,
      targetId: workspaceId,
      ipAddress: auditContext?.ipAddress,
      userAgent: auditContext?.userAgent,
      metadata: {
        event: 'N8N_WEBHOOK_BATCH_REPLAYED',
        attempted: page.data.length,
        succeeded,
        failed,
        eventType: input.eventType,
      },
    });

    return {
      attempted: page.data.length,
      succeeded,
      failed,
      results,
    };
  }
}

export const n8nWebhookService = new N8nWebhookService();
