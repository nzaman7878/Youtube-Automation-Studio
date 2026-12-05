import {
  AuditAction,
  AuditTarget,
  type CreateN8nTriggerSubscriptionInput,
  type ListN8nTriggerSubscriptionsQueryInput,
  type UpdateN8nTriggerSubscriptionInput,
  type WebhookEventType,
} from '@yt-studio/shared';
import { ConflictError, NotFoundError } from '../errors/app-error.js';
import { logger } from '../logger/index.js';
import { type IN8nTriggerSubscriptionDocument } from '../models/n8n-trigger-subscription.model.js';
import {
  n8nTriggerSubscriptionRepository,
  type IN8nTriggerSubscriptionRepository,
} from '../repositories/n8n-trigger-subscription.repository.js';
import { auditService, type IAuditService } from './audit.service.js';
import {
  n8nWebhookService,
  type DispatchWebhookOutcome,
  type N8nWebhookService,
} from './n8n-webhook.service.js';
import { type WorkspaceAuditContext } from './workspace.service.js';

export type SerializedTriggerSubscription = Record<string, unknown>;

function serializeSubscription(
  doc: IN8nTriggerSubscriptionDocument,
): SerializedTriggerSubscription {
  return (typeof doc.toJSON === 'function' ? doc.toJSON() : doc) as SerializedTriggerSubscription;
}

export interface EmitTriggerEventResult {
  eventType: WebhookEventType;
  channelId?: string;
  matchedSubscriptions: number;
  deliveries: Array<DispatchWebhookOutcome['delivery']>;
}

/**
 * Manages workspace n8n trigger subscriptions and fans out subscribed domain events
 * (new video, comment triage/reply, and scheduled publish/cron triggers) into signed n8n webhooks.
 */
export class N8nTriggerDispatcherService {
  private readonly subRepo: IN8nTriggerSubscriptionRepository;
  private readonly webhooks: N8nWebhookService;
  private readonly audit: IAuditService;

  constructor(deps?: {
    subRepo?: IN8nTriggerSubscriptionRepository;
    webhooks?: N8nWebhookService;
    audit?: IAuditService;
  }) {
    this.subRepo = deps?.subRepo ?? n8nTriggerSubscriptionRepository;
    this.webhooks = deps?.webhooks ?? n8nWebhookService;
    this.audit = deps?.audit ?? auditService;
  }

  public async createSubscription(
    workspaceId: string,
    input: CreateN8nTriggerSubscriptionInput,
    auditContext?: WorkspaceAuditContext,
  ): Promise<SerializedTriggerSubscription> {
    const existing = await this.subRepo.findByNameInWorkspace(workspaceId, input.name);
    if (existing) {
      throw new ConflictError(`Trigger subscription '${input.name}' already exists in workspace`);
    }

    const doc = await this.subRepo.createSubscription({
      workspaceId,
      channelId: input.channelId,
      name: input.name,
      eventTypes: input.eventTypes,
      webhookPath: input.webhookPath,
      workflowId: input.workflowId,
      enabled: input.enabled ?? true,
      createdByUserId: auditContext?.actorUserId,
    });

    await this.audit.recordSafe({
      workspaceId,
      userId: auditContext?.actorUserId,
      action: AuditAction.CREATE,
      targetType: AuditTarget.WORKFLOW,
      targetId: String(doc._id),
      ipAddress: auditContext?.ipAddress,
      userAgent: auditContext?.userAgent,
      newState: {
        name: doc.name,
        eventTypes: doc.eventTypes,
        webhookPath: doc.webhookPath,
      },
      metadata: { event: 'N8N_TRIGGER_SUBSCRIPTION_CREATED' },
    });

    return serializeSubscription(doc);
  }

  public async listSubscriptions(
    workspaceId: string,
    query: Partial<ListN8nTriggerSubscriptionsQueryInput> = {},
  ): Promise<{
    subscriptions: SerializedTriggerSubscription[];
    pagination: { total: number; page: number; limit: number; totalPages: number };
  }> {
    const page = await this.subRepo.listByWorkspace(workspaceId, query);
    return {
      subscriptions: page.data.map(serializeSubscription),
      pagination: {
        total: page.total,
        page: page.page,
        limit: page.limit,
        totalPages: page.totalPages,
      },
    };
  }

  public async updateSubscription(
    workspaceId: string,
    subscriptionId: string,
    patch: UpdateN8nTriggerSubscriptionInput,
    auditContext?: WorkspaceAuditContext,
  ): Promise<SerializedTriggerSubscription> {
    const updated = await this.subRepo.updateInWorkspace(
      workspaceId,
      subscriptionId,
      patch,
    );
    if (!updated) {
      throw new NotFoundError('Trigger subscription not found in workspace');
    }

    await this.audit.recordSafe({
      workspaceId,
      userId: auditContext?.actorUserId,
      action: AuditAction.UPDATE,
      targetType: AuditTarget.WORKFLOW,
      targetId: String(updated._id),
      ipAddress: auditContext?.ipAddress,
      userAgent: auditContext?.userAgent,
      newState: patch,
      metadata: { event: 'N8N_TRIGGER_SUBSCRIPTION_UPDATED' },
    });

    return serializeSubscription(updated);
  }

  public async deleteSubscription(
    workspaceId: string,
    subscriptionId: string,
    auditContext?: WorkspaceAuditContext,
  ): Promise<void> {
    const deleted = await this.subRepo.softDeleteInWorkspace(
      workspaceId,
      subscriptionId,
    );
    if (!deleted) {
      throw new NotFoundError('Trigger subscription not found in workspace');
    }

    await this.audit.recordSafe({
      workspaceId,
      userId: auditContext?.actorUserId,
      action: AuditAction.DELETE,
      targetType: AuditTarget.WORKFLOW,
      targetId: String(deleted._id),
      ipAddress: auditContext?.ipAddress,
      userAgent: auditContext?.userAgent,
      metadata: { event: 'N8N_TRIGGER_SUBSCRIPTION_DELETED' },
    });
  }

  /**
   * Finds all enabled subscriptions matching `(workspaceId, eventType, channelId)`
   * and dispatches signed outbound webhooks to n8n.
   */
  public async emitTriggerEvent(
    params: {
      workspaceId: string;
      eventType: WebhookEventType;
      channelId?: string;
      data?: Record<string, unknown>;
    },
    auditContext?: WorkspaceAuditContext,
  ): Promise<EmitTriggerEventResult> {
    const matching = await this.subRepo.findMatchingActive(
      params.workspaceId,
      params.eventType,
      params.channelId,
    );

    const deliveries: Array<DispatchWebhookOutcome['delivery']> = [];
    for (const sub of matching) {
      const subId = String(sub._id);
      const outcome = await this.webhooks.dispatchOutboundEvent(
        params.workspaceId,
        {
          eventType: params.eventType,
          channelId: params.channelId,
          webhookPath: sub.webhookPath,
          data: {
            ...(params.data ?? {}),
            subscriptionId: subId,
            subscriptionName: sub.name,
            ...(sub.workflowId ? { workflowId: sub.workflowId } : {}),
          },
        },
        auditContext,
      );
      deliveries.push(outcome.delivery);
      await this.subRepo.recordTriggered(subId, outcome.payload.eventId, new Date());
    }

    return {
      eventType: params.eventType,
      ...(params.channelId ? { channelId: params.channelId } : {}),
      matchedSubscriptions: matching.length,
      deliveries,
    };
  }

  /**
   * Non-blocking wrapper used inside core domain services so webhook issues
   * never interrupt primary YouTube/AI/scheduler state transitions.
   */
  public async emitTriggerEventSafe(
    params: {
      workspaceId: string;
      eventType: WebhookEventType;
      channelId?: string;
      data?: Record<string, unknown>;
    },
    auditContext?: WorkspaceAuditContext,
  ): Promise<void> {
    try {
      await this.emitTriggerEvent(params, auditContext);
    } catch (err) {
      logger.warn(
        { workspaceId: params.workspaceId, eventType: params.eventType, err },
        'Failed to dispatch n8n trigger event safely',
      );
    }
  }
}

export const n8nTriggerDispatcher = new N8nTriggerDispatcherService();
