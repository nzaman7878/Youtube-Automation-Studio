import mongoose, { Schema, type Document, type Model } from 'mongoose';
import { WebhookEventTypeSchema, type WebhookEventType } from '@yt-studio/shared';
import { toJSONPlugin } from '../database/plugins/toJSON.plugin.js';
import {
  softDeletePlugin,
  type SoftDeleteDocument,
} from '../database/plugins/soft-delete.plugin.js';

export interface IN8nTriggerSubscriptionDocument extends Document, SoftDeleteDocument {
  workspaceId: string;
  channelId?: string;
  name: string;
  eventTypes: WebhookEventType[];
  webhookPath: string;
  workflowId?: string;
  enabled: boolean;
  triggerCount: number;
  lastTriggeredAt?: Date;
  lastEventId?: string;
  createdByUserId?: string;
  createdAt: Date;
  updatedAt: Date;
}

const N8nTriggerSubscriptionSchema = new Schema<IN8nTriggerSubscriptionDocument>(
  {
    workspaceId: { type: String, required: true, index: true },
    channelId: { type: String, index: true },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    eventTypes: {
      type: [String],
      enum: WebhookEventTypeSchema.options,
      required: true,
      index: true,
    },
    webhookPath: { type: String, required: true, trim: true, maxlength: 200 },
    workflowId: { type: String, trim: true, maxlength: 120 },
    enabled: { type: Boolean, required: true, default: true, index: true },
    triggerCount: { type: Number, required: true, min: 0, default: 0 },
    lastTriggeredAt: { type: Date },
    lastEventId: { type: String },
    createdByUserId: { type: String },
  },
  {
    timestamps: true,
    collection: 'n8n_trigger_subscriptions',
  },
);

N8nTriggerSubscriptionSchema.plugin(toJSONPlugin);
N8nTriggerSubscriptionSchema.plugin(softDeletePlugin);

N8nTriggerSubscriptionSchema.index(
  { workspaceId: 1, name: 1 },
  { unique: true, partialFilterExpression: { isDeleted: false } },
);
N8nTriggerSubscriptionSchema.index({ workspaceId: 1, enabled: 1, eventTypes: 1 });

export const N8nTriggerSubscriptionModel: Model<IN8nTriggerSubscriptionDocument> =
  mongoose.models.N8nTriggerSubscription ||
  mongoose.model<IN8nTriggerSubscriptionDocument>(
    'N8nTriggerSubscription',
    N8nTriggerSubscriptionSchema,
  );
