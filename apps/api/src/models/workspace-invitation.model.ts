import mongoose, { Schema, type Document, type Model } from 'mongoose';
import { UserRole } from '@yt-studio/shared';
import { toJSONPlugin } from '../database/plugins/toJSON.plugin.js';

export type InvitationStatus = 'PENDING' | 'ACCEPTED' | 'EXPIRED' | 'REVOKED';

export interface IWorkspaceInvitationDocument extends Document {
  workspaceId: string;
  email: string;
  role: UserRole;
  tokenHash: string;
  invitedByUserId: string;
  status: InvitationStatus;
  expiresAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const WorkspaceInvitationSchema = new Schema<IWorkspaceInvitationDocument>(
  {
    workspaceId: {
      type: String,
      required: true,
      index: true,
    },
    email: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
      index: true,
    },
    role: {
      type: String,
      enum: Object.values(UserRole),
      default: UserRole.EDITOR,
    },
    tokenHash: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    invitedByUserId: {
      type: String,
      required: true,
    },
    status: {
      type: String,
      enum: ['PENDING', 'ACCEPTED', 'EXPIRED', 'REVOKED'],
      default: 'PENDING',
    },
    expiresAt: {
      type: Date,
      required: true,
    },
  },
  {
    timestamps: true,
    collection: 'workspace_invitations',
  },
);

WorkspaceInvitationSchema.plugin(toJSONPlugin, {
  customTransform: (ret) => {
    delete ret['tokenHash'];
  },
});

export const WorkspaceInvitationModel: Model<IWorkspaceInvitationDocument> =
  (mongoose.models['WorkspaceInvitation'] as Model<IWorkspaceInvitationDocument> | undefined) ||
  mongoose.model<IWorkspaceInvitationDocument>(
    'WorkspaceInvitation',
    WorkspaceInvitationSchema,
  );
