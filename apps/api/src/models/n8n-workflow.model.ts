import mongoose, { Schema, type Document, type Model } from 'mongoose';
import {
  WebhookEventTypeSchema,
  type N8nWorkflowBlueprint,
  type WebhookEventType,
} from '@yt-studio/shared';
import { toJSONPlugin } from '../database/plugins/toJSON.plugin.js';
import {
  softDeletePlugin,
  type SoftDeleteDocument,
} from '../database/plugins/soft-delete.plugin.js';

export type N8nWorkflowSyncStatus = 'SYNCED' | 'ERROR';

export interface IN8nWorkflowDocument extends Document, SoftDeleteDocument {
  workspaceId: string;
  channelId?: string;
  n8nWorkflowId: string;
  name: string;
  templateId?: string;
  webhookPath?: string;
  triggerEvents: WebhookEventType[];
  triggerSubscriptionId?: string;
  active: boolean;
  nodeCount: number;
  nodesSummary: Array<{ name: string; type: string }>;
  blueprintSnapshot: N8nWorkflowBlueprint;
  syncStatus: N8nWorkflowSyncStatus;
  lastSyncedAt?: Date;
  createdByUserId?: string;
  createdAt: Date;
  updatedAt: Date;
}

const N8nWorkflowSchema = new Schema<IN8nWorkflowDocument>(
  {
    workspaceId: { type: String, required: true, index: true },
    channelId: { type: String, index: true },
    n8nWorkflowId: { type: String, required: true, trim: true },
    name: { type: String, required: true, trim: true, maxlength: 160 },
    templateId: { type: String, trim: true, index: true },
    webhookPath: { type: String, trim: true, maxlength: 200 },
    triggerEvents: {
      type: [String],
      enum: WebhookEventTypeSchema.options,
      default: [],
    },
    triggerSubscriptionId: { type: String },
    active: { type: Boolean, required: true, default: false, index: true },
    nodeCount: { type: Number, required: true, min: 0, default: 0 },
    nodesSummary: {
      type: [
        new Schema(
          {
            name: { type: String, required: true },
            type: { type: String, required: true },
          },
          { _id: false },
        ),
      ],
      default: [],
    },
    blueprintSnapshot: { type: Schema.Types.Mixed, required: true },
    syncStatus: {
      type: String,
      enum: ['SYNCED', 'ERROR'],
      default: 'SYNCED',
    },
    lastSyncedAt: { type: Date },
    createdByUserId: { type: String },
  },
  {
    timestamps: true,
    collection: 'n8n_workflows',
  },
);

N8nWorkflowSchema.plugin(toJSONPlugin);
N8nWorkflowSchema.plugin(softDeletePlugin);

N8nWorkflowSchema.index(
  { n8nWorkflowId: 1 },
  { unique: true, partialFilterExpression: { isDeleted: false } },
);
N8nWorkflowSchema.index({ workspaceId: 1, createdAt: -1 });

export const N8nWorkflowModel: Model<IN8nWorkflowDocument> =
  mongoose.models.N8nWorkflow ||
  mongoose.model<IN8nWorkflowDocument>('N8nWorkflow', N8nWorkflowSchema);
