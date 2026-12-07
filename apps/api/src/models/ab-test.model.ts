import mongoose, { Schema, type Document } from 'mongoose';
import {
  ABTestStatus,
  ABTestType,
  type ABTestVariant,
} from '@yt-studio/shared';
import { toJSONPlugin } from '../database/plugins/toJSON.plugin.js';
import {
  softDeletePlugin,
  type SoftDeleteDocument,
} from '../database/plugins/soft-delete.plugin.js';

export interface IABTestDocument extends Document, SoftDeleteDocument {
  workspaceId: string;
  channelId: string;
  videoId: string;
  testType: ABTestType;
  status: ABTestStatus;
  variants: ABTestVariant[];
  rotationIntervalHours: number;
  confidenceThresholdPercent: number;
  winnerVariantId?: string;
  currentVariantIndex: number;
  startedAt?: Date;
  endedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const ABTestVariantMongooseSchema = new Schema<ABTestVariant>(
  {
    id: { type: String, required: true },
    label: { type: String, required: true, trim: true },
    title: { type: String, required: false, trim: true, maxlength: 100 },
    thumbnailUrl: { type: String, required: false },
    impressions: { type: Number, default: 0, min: 0 },
    clicks: { type: Number, default: 0, min: 0 },
    ctrPercent: { type: Number, default: 0, min: 0, max: 100 },
    watchTimeMinutes: { type: Number, default: 0, min: 0 },
    isActive: { type: Boolean, default: false },
    activeSince: { type: Date, required: false },
  },
  { _id: false },
);

const ABTestMongooseSchema = new Schema<IABTestDocument>(
  {
    workspaceId: { type: String, required: true, index: true },
    channelId: { type: String, required: true, index: true },
    videoId: { type: String, required: true, index: true },
    testType: {
      type: String,
      enum: Object.values(ABTestType),
      required: true,
    },
    status: {
      type: String,
      enum: Object.values(ABTestStatus),
      default: ABTestStatus.DRAFT,
      index: true,
    },
    variants: { type: [ABTestVariantMongooseSchema], required: true },
    rotationIntervalHours: { type: Number, default: 24, min: 1 },
    confidenceThresholdPercent: { type: Number, default: 95, min: 80, max: 99 },
    winnerVariantId: { type: String, required: false },
    currentVariantIndex: { type: Number, default: 0, min: 0 },
    startedAt: { type: Date, required: false },
    endedAt: { type: Date, required: false },
  },
  {
    timestamps: true,
    collection: 'ab_tests',
  },
);

ABTestMongooseSchema.plugin(toJSONPlugin);
ABTestMongooseSchema.plugin(softDeletePlugin);
ABTestMongooseSchema.index({ workspaceId: 1, status: 1, createdAt: -1 });
ABTestMongooseSchema.index({ workspaceId: 1, videoId: 1 });

export const ABTestModel =
  (mongoose.models['ABTest'] as mongoose.Model<IABTestDocument> | undefined) ??
  mongoose.model<IABTestDocument>('ABTest', ABTestMongooseSchema);
