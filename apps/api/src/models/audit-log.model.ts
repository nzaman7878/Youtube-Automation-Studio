import mongoose, { Schema, type Document, type Model } from 'mongoose';
import { AuditAction, AuditTarget } from '@yt-studio/shared';
import { toJSONPlugin } from '../database/plugins/toJSON.plugin.js';

export interface IAuditLogDocument extends Document {
  workspaceId?: string;
  userId?: string;
  action: AuditAction;
  targetType: AuditTarget;
  targetId: string;
  ipAddress?: string;
  userAgent?: string;
  previousState?: Record<string, unknown>;
  newState?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
  createdAt: Date;
}

const AuditLogSchema = new Schema<IAuditLogDocument>(
  {
    workspaceId: {
      type: String,
      index: true,
    },
    userId: {
      type: String,
      index: true,
    },
    action: {
      type: String,
      enum: Object.values(AuditAction),
      required: true,
    },
    targetType: {
      type: String,
      enum: Object.values(AuditTarget),
      required: true,
    },
    targetId: {
      type: String,
      required: true,
      trim: true,
    },
    ipAddress: {
      type: String,
    },
    userAgent: {
      type: String,
    },
    previousState: {
      type: Schema.Types.Mixed,
    },
    newState: {
      type: Schema.Types.Mixed,
    },
    metadata: {
      type: Schema.Types.Mixed,
    },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
    collection: 'audit_logs',
  },
);

AuditLogSchema.index({ workspaceId: 1, createdAt: -1 });
AuditLogSchema.index({ workspaceId: 1, action: 1, createdAt: -1 });
AuditLogSchema.index({ workspaceId: 1, targetType: 1, targetId: 1, createdAt: -1 });

// Enforce append-only immutability on audit trail records
const immutableHooks = [
  'updateOne',
  'updateMany',
  'findOneAndUpdate',
  'deleteOne',
  'deleteMany',
  'findOneAndDelete',
] as const;

for (const hook of immutableHooks) {
  AuditLogSchema.pre(hook, function () {
    throw new Error('Audit log records are strictly immutable and append-only');
  });
}

AuditLogSchema.plugin(toJSONPlugin);

export const AuditLogModel: Model<IAuditLogDocument> =
  (mongoose.models['AuditLog'] as Model<IAuditLogDocument> | undefined) ||
  mongoose.model<IAuditLogDocument>('AuditLog', AuditLogSchema);
