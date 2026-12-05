import { type QueryFilter } from 'mongoose';
import {
  type ListN8nTriggerSubscriptionsQueryInput,
  type UpdateN8nTriggerSubscriptionInput,
  type WebhookEventType,
} from '@yt-studio/shared';
import { BaseRepository, type PaginatedResult } from './base.repository.js';
import {
  N8nTriggerSubscriptionModel,
  type IN8nTriggerSubscriptionDocument,
} from '../models/n8n-trigger-subscription.model.js';

export interface CreateN8nTriggerSubscriptionRecord {
  workspaceId: string;
  channelId?: string;
  name: string;
  eventTypes: WebhookEventType[];
  webhookPath: string;
  workflowId?: string;
  enabled: boolean;
  createdByUserId?: string;
}

export interface IN8nTriggerSubscriptionRepository {
  createSubscription(
    data: CreateN8nTriggerSubscriptionRecord,
  ): Promise<IN8nTriggerSubscriptionDocument>;
  findByIdInWorkspace(
    workspaceId: string,
    subscriptionId: string,
  ): Promise<IN8nTriggerSubscriptionDocument | null>;
  findByNameInWorkspace(
    workspaceId: string,
    name: string,
  ): Promise<IN8nTriggerSubscriptionDocument | null>;
  listByWorkspace(
    workspaceId: string,
    query?: Partial<ListN8nTriggerSubscriptionsQueryInput>,
  ): Promise<PaginatedResult<IN8nTriggerSubscriptionDocument>>;
  updateInWorkspace(
    workspaceId: string,
    subscriptionId: string,
    patch: UpdateN8nTriggerSubscriptionInput,
  ): Promise<IN8nTriggerSubscriptionDocument | null>;
  softDeleteInWorkspace(
    workspaceId: string,
    subscriptionId: string,
  ): Promise<IN8nTriggerSubscriptionDocument | null>;
  findMatchingActive(
    workspaceId: string,
    eventType: WebhookEventType,
    channelId?: string,
  ): Promise<IN8nTriggerSubscriptionDocument[]>;
  recordTriggered(
    subscriptionId: string,
    eventId: string,
    triggeredAt: Date,
  ): Promise<void>;
}

export class N8nTriggerSubscriptionRepository
  extends BaseRepository<IN8nTriggerSubscriptionDocument>
  implements IN8nTriggerSubscriptionRepository
{
  constructor() {
    super(N8nTriggerSubscriptionModel);
  }

  public async createSubscription(
    data: CreateN8nTriggerSubscriptionRecord,
  ): Promise<IN8nTriggerSubscriptionDocument> {
    return this.create({
      ...data,
      triggerCount: 0,
      isDeleted: false,
    });
  }

  public async findByIdInWorkspace(
    workspaceId: string,
    subscriptionId: string,
  ): Promise<IN8nTriggerSubscriptionDocument | null> {
    return this.model
      .findOne({ _id: subscriptionId, workspaceId, isDeleted: false })
      .exec();
  }

  public async findByNameInWorkspace(
    workspaceId: string,
    name: string,
  ): Promise<IN8nTriggerSubscriptionDocument | null> {
    return this.model
      .findOne({ workspaceId, name: name.trim(), isDeleted: false })
      .exec();
  }

  public async listByWorkspace(
    workspaceId: string,
    query: Partial<ListN8nTriggerSubscriptionsQueryInput> = {},
  ): Promise<PaginatedResult<IN8nTriggerSubscriptionDocument>> {
    const filter: QueryFilter<IN8nTriggerSubscriptionDocument> = {
      workspaceId,
      isDeleted: false,
    };

    if (query.channelId) filter.channelId = query.channelId;
    if (query.eventType) filter.eventTypes = query.eventType;
    if (query.enabled !== undefined) filter.enabled = query.enabled;

    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(100, Math.max(1, query.limit ?? 20));
    const [data, total] = await Promise.all([
      this.model
        .find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .exec(),
      this.model.countDocuments(filter).exec(),
    ]);

    return {
      data,
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    };
  }

  public async updateInWorkspace(
    workspaceId: string,
    subscriptionId: string,
    patch: UpdateN8nTriggerSubscriptionInput,
  ): Promise<IN8nTriggerSubscriptionDocument | null> {
    return this.model
      .findOneAndUpdate(
        { _id: subscriptionId, workspaceId, isDeleted: false },
        { $set: patch },
        { new: true },
      )
      .exec();
  }

  public async softDeleteInWorkspace(
    workspaceId: string,
    subscriptionId: string,
  ): Promise<IN8nTriggerSubscriptionDocument | null> {
    return this.model
      .findOneAndUpdate(
        { _id: subscriptionId, workspaceId, isDeleted: false },
        { $set: { isDeleted: true, deletedAt: new Date() } },
        { new: true },
      )
      .exec();
  }

  public async findMatchingActive(
    workspaceId: string,
    eventType: WebhookEventType,
    channelId?: string,
  ): Promise<IN8nTriggerSubscriptionDocument[]> {
    const filter: QueryFilter<IN8nTriggerSubscriptionDocument> = {
      workspaceId,
      enabled: true,
      isDeleted: false,
      eventTypes: eventType,
    };

    if (channelId) {
      filter.$or = [{ channelId: { $exists: false } }, { channelId: null }, { channelId }];
    } else {
      filter.$or = [{ channelId: { $exists: false } }, { channelId: null }];
    }

    return this.model.find(filter).exec();
  }

  public async recordTriggered(
    subscriptionId: string,
    eventId: string,
    triggeredAt: Date,
  ): Promise<void> {
    await this.model
      .updateOne(
        { _id: subscriptionId },
        {
          $inc: { triggerCount: 1 },
          $set: { lastTriggeredAt: triggeredAt, lastEventId: eventId },
        },
      )
      .exec();
  }
}

export const n8nTriggerSubscriptionRepository =
  new N8nTriggerSubscriptionRepository();
