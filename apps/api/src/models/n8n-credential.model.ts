import mongoose, { Schema, type Document, type Model } from 'mongoose';
import {
  EncryptedTokenSchema,
  N8nCredentialTypeEnum,
  type EncryptedToken,
  type N8nCredentialType,
} from '@yt-studio/shared';
import { toJSONPlugin } from '../database/plugins/toJSON.plugin.js';
import {
  softDeletePlugin,
  type SoftDeleteDocument,
} from '../database/plugins/soft-delete.plugin.js';

export interface IN8nCredentialDocument extends Document, SoftDeleteDocument {
  workspaceId: string;
  name: string;
  credentialType: N8nCredentialType;
  n8nCredentialId: string;
  encryptedPayload?: EncryptedToken;
  keyFingerprint?: string;
  createdByUserId?: string;
  lastSyncedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const EncryptedCredentialSubSchema = new Schema<EncryptedToken>(
  {
    iv: { type: String, required: true },
    ciphertext: { type: String, required: true },
    tag: { type: String, required: true },
    encryptedAt: { type: Date, required: true, default: () => new Date() },
  },
  { _id: false },
);

// Keep schema validation tied cleanly to shared EncryptedTokenSchema
void EncryptedTokenSchema;

const N8nCredentialSchema = new Schema<IN8nCredentialDocument>(
  {
    workspaceId: { type: String, required: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    credentialType: {
      type: String,
      enum: N8nCredentialTypeEnum.options,
      required: true,
      index: true,
    },
    n8nCredentialId: { type: String, required: true, trim: true },
    encryptedPayload: { type: EncryptedCredentialSubSchema, select: false },
    keyFingerprint: { type: String, maxlength: 32 },
    createdByUserId: { type: String },
    lastSyncedAt: { type: Date },
  },
  {
    timestamps: true,
    collection: 'n8n_credentials',
  },
);

N8nCredentialSchema.plugin(toJSONPlugin, {
  customTransform: (ret) => {
    delete ret['encryptedPayload'];
  },
});
N8nCredentialSchema.plugin(softDeletePlugin);

N8nCredentialSchema.index(
  { workspaceId: 1, name: 1 },
  { unique: true, partialFilterExpression: { isDeleted: false } },
);
N8nCredentialSchema.index(
  { n8nCredentialId: 1 },
  { unique: true, partialFilterExpression: { isDeleted: false } },
);

export const N8nCredentialModel: Model<IN8nCredentialDocument> =
  mongoose.models.N8nCredential ||
  mongoose.model<IN8nCredentialDocument>('N8nCredential', N8nCredentialSchema);
