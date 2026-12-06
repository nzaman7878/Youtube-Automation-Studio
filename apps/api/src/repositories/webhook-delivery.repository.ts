import { type QueryFilter } from 'mongoose';
import {
  type ListWebhookDeliveriesQueryInput,
  type WebhookDeliveryDirection,
  type WebhookDeliveryStatus,
} from '@yt-studio/shared';
import { BaseRepository, type PaginatedResult } from './base.repository.js';
import {
  WebhookDeliveryModel,
  type IWebhookDeliveryDocument,
} from '../models/webhook-delivery.model.js';

export interface CreateWebhookDeliveryRecord {
  workspaceId: string;
  channelId?: string;
  direction: WebhookDeliveryDirection;
  eventId: string;
  eventType: string;
  targetPath: string;
  workflowId?: string;
  executionId?: string;
  status: WebhookDeliveryStatus;
  httpStatus?: number;
  attempts?: number;
  latencyMs?: number;
  signaturePrefix?: string;
  payloadSummary: Record<string, unknown>;
  payloadData?: Record<string, unknown>;
  responseSnippet?: string;
  errorMessage?: string;
  replayCount?: number;
  lastReplayedAt?: Date;
  deliveredAt?: Date;
}

export interface UpdateWebhookDeliveryReplayPatch {
  status: WebhookDeliveryStatus;
  targetPath?: string;
  httpStatus?: number;
  attemptIncrement?: number;
  latencyMs?: number;
  signaturePrefix?: string;
  responseSnippet?: string;
  errorMessage?: string;
  deliveredAt?: Date;
  lastReplayedAt: Date;
}

export interface IWebhookDeliveryRepository {
  createDelivery(data: CreateWebhookDeliveryRecord): Promise<IWebhookDeliveryDocument>;
  findByIdInWorkspace?(
    workspaceId: string,
    deliveryId: string,
  ): Promise<IWebhookDeliveryDocument | null>;
  findByEventId(
    workspaceId: string,
    direction: WebhookDeliveryDirection,
    eventId: string,
  ): Promise<IWebhookDeliveryDocument | null>;
  listByWorkspace(
    workspaceId: string,
    query?: Partial<ListWebhookDeliveriesQueryInput>,
  ): Promise<PaginatedResult<IWebhookDeliveryDocument>>;
  recordReplayResult?(
    workspaceId: string,
    deliveryId: string,
    patch: UpdateWebhookDeliveryReplayPatch,
  ): Promise<IWebhookDeliveryDocument | null>;
}

export class WebhookDeliveryRepository
  extends BaseRepository<IWebhookDeliveryDocument>
  implements IWebhookDeliveryRepository
{
  constructor() {
    super(WebhookDeliveryModel);
  }

  public async createDelivery(
    data: CreateWebhookDeliveryRecord,
  ): Promise<IWebhookDeliveryDocument> {
    return this.create({
      ...data,
      attempts: data.attempts ?? 1,
      replayCount: data.replayCount ?? 0,
      isDeleted: false,
    });
  }

  public async findByIdInWorkspace(
    workspaceId: string,
    deliveryId: string,
  ): Promise<IWebhookDeliveryDocument | null> {
    return this.model
      .findOne({ _id: deliveryId, workspaceId, isDeleted: false })
      .exec();
  }

  public async recordReplayResult(
    workspaceId: string,
    deliveryId: string,
    patch: UpdateWebhookDeliveryReplayPatch,
  ): Promise<IWebhookDeliveryDocument | null> {
    const { attemptIncrement = 1, ...setFields } = patch;
    return this.model
      .findOneAndUpdate(
        { _id: deliveryId, workspaceId, isDeleted: false },
        {
          $set: setFields,
          $inc: { attempts: attemptIncrement, replayCount: 1 },
        },
        { new: true },
      )
      .exec();
  }

  public async findByEventId(
    workspaceId: string,
    direction: WebhookDeliveryDirection,
    eventId: string,
  ): Promise<IWebhookDeliveryDocument | null> {
    return this.model
      .findOne({ workspaceId, direction, eventId, isDeleted: false })
      .exec();
  }

  public async listByWorkspace(
    workspaceId: string,
    query: Partial<ListWebhookDeliveriesQueryInput> = {},
  ): Promise<PaginatedResult<IWebhookDeliveryDocument>> {
    const filter: QueryFilter<IWebhookDeliveryDocument> = {
      workspaceId,
      isDeleted: false,
    };

    if (query.direction) filter.direction = query.direction;
    if (query.status) filter.status = query.status;
    if (query.eventType) filter.eventType = query.eventType;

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
}

export const webhookDeliveryRepository = new WebhookDeliveryRepository();
