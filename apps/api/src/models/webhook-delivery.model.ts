import mongoose, { Schema, type Document, type Model } from 'mongoose';
import {
  WebhookDeliveryDirectionEnum,
  WebhookDeliveryStatusEnum,
  type WebhookDeliveryDirection,
  type WebhookDeliveryStatus,
} from '@yt-studio/shared';
import { toJSONPlugin } from '../database/plugins/toJSON.plugin.js';
import {
  softDeletePlugin,
  type SoftDeleteDocument,
} from '../database/plugins/soft-delete.plugin.js';

export interface IWebhookDeliveryDocument extends Document, SoftDeleteDocument {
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
  attempts: number;
  latencyMs?: number;
  signaturePrefix?: string;
  payloadSummary: Record<string, unknown>;
  payloadData?: Record<string, unknown>;
  responseSnippet?: string;
  errorMessage?: string;
  replayCount: number;
  lastReplayedAt?: Date;
  deliveredAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const WebhookDeliverySchema = new Schema<IWebhookDeliveryDocument>(
  {
    workspaceId: { type: String, required: true, index: true },
    channelId: { type: String, index: true },
    direction: {
      type: String,
      enum: WebhookDeliveryDirectionEnum.options,
      required: true,
      index: true,
    },
    eventId: { type: String, required: true, index: true },
    eventType: { type: String, required: true, index: true },
    targetPath: { type: String, required: true },
    workflowId: { type: String },
    executionId: { type: String },
    status: {
      type: String,
      enum: WebhookDeliveryStatusEnum.options,
      required: true,
      default: 'PENDING',
      index: true,
    },
    httpStatus: { type: Number },
    attempts: { type: Number, required: true, min: 0, default: 1 },
    latencyMs: { type: Number, min: 0 },
    signaturePrefix: { type: String, maxlength: 24 },
    payloadSummary: { type: Schema.Types.Mixed, default: () => ({}) },
    payloadData: { type: Schema.Types.Mixed },
    responseSnippet: { type: String, maxlength: 500 },
    errorMessage: { type: String, maxlength: 500 },
    replayCount: { type: Number, required: true, min: 0, default: 0 },
    lastReplayedAt: { type: Date },
    deliveredAt: { type: Date },
  },
  {
    timestamps: true,
    collection: 'webhook_deliveries',
  },
);

WebhookDeliverySchema.plugin(toJSONPlugin);
WebhookDeliverySchema.plugin(softDeletePlugin);

WebhookDeliverySchema.index(
  { workspaceId: 1, direction: 1, eventId: 1 },
  { unique: true, partialFilterExpression: { isDeleted: false } },
);
WebhookDeliverySchema.index({ workspaceId: 1, createdAt: -1 });

export const WebhookDeliveryModel: Model<IWebhookDeliveryDocument> =
  mongoose.models.WebhookDelivery ||
  mongoose.model<IWebhookDeliveryDocument>('WebhookDelivery', WebhookDeliverySchema);
