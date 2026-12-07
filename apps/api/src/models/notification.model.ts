import mongoose, { Schema, type Document } from 'mongoose';
import {
  NotificationCategoryEnum,
  NotificationSeverityEnum,
  type NotificationCategory,
  type NotificationSeverity,
} from '@yt-studio/shared';
import { toJSONPlugin } from '../database/plugins/toJSON.plugin.js';
import {
  softDeletePlugin,
  type SoftDeleteDocument,
} from '../database/plugins/soft-delete.plugin.js';

export interface INotificationDocument extends Document, SoftDeleteDocument {
  workspaceId: string;
  userId?: string;
  channelId?: string;
  category: NotificationCategory;
  severity: NotificationSeverity;
  title: string;
  message: string;
  actionUrl?: string;
  isRead: boolean;
  readAt?: Date;
  emailDispatched: boolean;
  emailRecipient?: string;
  emailSentAt?: Date;
  metadata?: Record<string, unknown>;
  createdAt: Date;
  updatedAt: Date;
}

const NotificationMongooseSchema = new Schema<INotificationDocument>(
  {
    workspaceId: { type: String, required: true, index: true },
    userId: { type: String, required: false, index: true },
    channelId: { type: String, required: false, index: true },
    category: {
      type: String,
      enum: NotificationCategoryEnum.options,
      required: true,
      index: true,
    },
    severity: {
      type: String,
      enum: NotificationSeverityEnum.options,
      default: 'INFO',
    },
    title: { type: String, required: true, trim: true, maxlength: 160 },
    message: { type: String, required: true, trim: true, maxlength: 1000 },
    actionUrl: { type: String, required: false, maxlength: 300 },
    isRead: { type: Boolean, default: false, index: true },
    readAt: { type: Date, required: false },
    emailDispatched: { type: Boolean, default: false },
    emailRecipient: { type: String, required: false },
    emailSentAt: { type: Date, required: false },
    metadata: { type: Schema.Types.Mixed, required: false },
  },
  {
    timestamps: true,
    collection: 'notifications',
  },
);

NotificationMongooseSchema.plugin(toJSONPlugin);
NotificationMongooseSchema.plugin(softDeletePlugin);
NotificationMongooseSchema.index({ workspaceId: 1, isRead: 1, createdAt: -1 });
NotificationMongooseSchema.index({ workspaceId: 1, category: 1, createdAt: -1 });

export const NotificationModel =
  (mongoose.models['Notification'] as mongoose.Model<INotificationDocument> | undefined) ??
  mongoose.model<INotificationDocument>('Notification', NotificationMongooseSchema);
