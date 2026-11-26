import mongoose, { Schema, type Document, type Model } from 'mongoose';
import { UserRole, UserStatus, type UserProfile } from '@yt-studio/shared';
import { toJSONPlugin } from '../database/plugins/toJSON.plugin.js';
import {
  softDeletePlugin,
  type SoftDeleteDocument,
} from '../database/plugins/soft-delete.plugin.js';

export interface IUserDocument extends Document, SoftDeleteDocument {
  email: string;
  name: string;
  passwordHash: string;
  role: UserRole;
  status: UserStatus;
  profile: UserProfile;
  emailVerified: boolean;
  lastLoginAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const UserProfileSchema = new Schema<UserProfile>(
  {
    avatarUrl: { type: String },
    timezone: { type: String, default: 'UTC' },
    bio: { type: String, maxlength: 500 },
  },
  { _id: false },
);

const UserSchema = new Schema<IUserDocument>(
  {
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      index: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
      minlength: 1,
      maxlength: 100,
    },
    passwordHash: {
      type: String,
      required: true,
      select: false,
    },
    role: {
      type: String,
      enum: Object.values(UserRole),
      default: UserRole.EDITOR,
    },
    status: {
      type: String,
      enum: Object.values(UserStatus),
      default: UserStatus.PENDING_VERIFICATION,
    },
    profile: {
      type: UserProfileSchema,
      default: () => ({ timezone: 'UTC' }),
    },
    emailVerified: {
      type: Boolean,
      default: false,
    },
    lastLoginAt: {
      type: Date,
    },
  },
  {
    timestamps: true,
    collection: 'users',
  },
);

UserSchema.plugin(toJSONPlugin);
UserSchema.plugin(softDeletePlugin);

export const UserModel: Model<IUserDocument> =
  (mongoose.models['User'] as Model<IUserDocument> | undefined) ||
  mongoose.model<IUserDocument>('User', UserSchema);
