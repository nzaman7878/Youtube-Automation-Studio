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
} from '@yt-studio/shared';
import {
  BadRequestError,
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

/**
 * Orchestrates signed outbound webhooks to n8n and cryptographically verified,
 * idempotent inbound webhook callbacks from n8n back into YT Automation Studio.
 */
export class N8nWebhookService {
  private readonly client: N8nClientService;
  private readonly deliveryRepo: IWebhookDeliveryRepository;
  private readonly workspaceRepo: IWorkspaceRepository;
  private readonly audit: IAuditService;

  constructor(deps?: {
    client?: N8nClientService;
    deliveryRepo?: IWebhookDeliveryRepository;
    workspaceRepo?: IWorkspaceRepository;
    audit?: IAuditService;
  }) {
    this.client = deps?.client ?? n8nClientService;
    this.deliveryRepo = deps?.deliveryRepo ?? webhookDeliveryRepository;
    this.workspaceRepo = deps?.workspaceRepo ?? workspaceRepository;
    this.audit = deps?.audit ?? auditService;
  }

  /**
   * Builds a canonical `N8nWebhookPayload`, signs `${timestamp}.${jsonBody}` with HMAC-SHA256,
   * delivers it to n8n, and records the delivery attempt in MongoDB.
   */
  public async dispatchOutboundEvent(
    workspaceId: string,
    input: DispatchN8nWebhookRequestInput,
    auditContext?: WorkspaceAuditContext,
  ): Promise<DispatchWebhookOutcome> {
    const eventId = crypto.randomUUID();
    const timestamp = new Date().toISOString();
    const unsignedEnvelope = {
      eventId,
      eventType: input.eventType,
      workspaceId,
      ...(input.channelId ? { channelId: input.channelId } : {}),
      data: input.data ?? {},
      timestamp,
    };

    const rawBody = JSON.stringify(unsignedEnvelope);
    const signature = signWebhookPayload({
      secret: this.client.getWebhookSecret(),
      timestamp,
      body: rawBody,
    });

    const signedPayload: N8nWebhookPayload = {
      ...unsignedEnvelope,
      signature,
    };

    const headers: Record<string, string> = {
      [N8N_WEBHOOK_HEADERS.SIGNATURE]: signature,
      [N8N_WEBHOOK_HEADERS.TIMESTAMP]: timestamp,
      [N8N_WEBHOOK_HEADERS.EVENT_ID]: eventId,
      [N8N_WEBHOOK_HEADERS.WORKSPACE_ID]: workspaceId,
    };

    let status: 'DELIVERED' | 'FAILED' = 'FAILED';
    let httpStatus: number | undefined;
    let latencyMs: number | undefined;
    let responseSnippet: string | undefined;
    let errorMessage: string | undefined;

    try {
      const res = await this.client.postWebhook(
        input.webhookPath,
        unsignedEnvelope,
        headers,
      );
      httpStatus = res.status;
      latencyMs = res.latencyMs;
      responseSnippet = res.responseText || undefined;
      if (res.ok) {
        status = 'DELIVERED';
      } else {
        errorMessage = `n8n webhook target returned HTTP ${res.status}`;
      }
    } catch (err) {
      errorMessage = err instanceof Error ? err.message : String(err);
    }

    const doc = await this.deliveryRepo.createDelivery({
      workspaceId,
      channelId: input.channelId,
      direction: 'OUTBOUND',
      eventId,
      eventType: input.eventType,
      targetPath: input.webhookPath,
      status,
      httpStatus,
      attempts: 1,
      latencyMs,
      signaturePrefix: signature.slice(0, 18),
      payloadSummary: {
        dataKeys: Object.keys(input.data ?? {}),
      },
      responseSnippet,
      errorMessage: errorMessage?.slice(0, 500),
      deliveredAt: status === 'DELIVERED' ? new Date() : undefined,
    });

    await this.audit.recordSafe({
      workspaceId,
      userId: auditContext?.actorUserId,
      action: status === 'DELIVERED' ? AuditAction.CREATE : AuditAction.REJECT,
      targetType: AuditTarget.WORKFLOW,
      targetId: String(doc._id),
      ipAddress: auditContext?.ipAddress,
      userAgent: auditContext?.userAgent,
      metadata: {
        event: 'N8N_WEBHOOK_DISPATCHED',
        eventType: input.eventType,
        eventId,
        status,
        httpStatus,
      },
    });

    return {
      payload: signedPayload,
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
}

export const n8nWebhookService = new N8nWebhookService();
