import mongoose, { Schema, type Document, type Model } from 'mongoose';
import { type BrandVoiceFormattingPreferences } from '@yt-studio/shared';
import { toJSONPlugin } from '../database/plugins/toJSON.plugin.js';
import {
  softDeletePlugin,
  type SoftDeleteDocument,
} from '../database/plugins/soft-delete.plugin.js';

export interface IChannelBrandVoiceDocument extends Document, SoftDeleteDocument {
  workspaceId: string;
  channelId: string;
  voiceTone: string;
  targetAudience: string;
  corePillars: string[];
  forbiddenPhrases: string[];
  preferredCtaStyle: string;
  signatureHooks: string[];
  brandColors: string[];
  formattingPreferences: BrandVoiceFormattingPreferences;
  customInstructions: string;
  updatedByUserId?: string;
  createdAt: Date;
  updatedAt: Date;
}

const FormattingPreferencesSubSchema = new Schema<BrandVoiceFormattingPreferences>(
  {
    maxTitleChars: { type: Number, default: 60, min: 20, max: 100 },
    includeTimestamps: { type: Boolean, default: true },
    defaultTargetMinutes: { type: Number, default: 8, min: 0.5, max: 120 },
  },
  { _id: false },
);

const ChannelBrandVoiceSchema = new Schema<IChannelBrandVoiceDocument>(
  {
    workspaceId: {
      type: String,
      required: true,
      index: true,
    },
    channelId: {
      type: String,
      required: true,
      index: true,
    },
    voiceTone: {
      type: String,
      required: true,
      trim: true,
      maxlength: 300,
    },
    targetAudience: {
      type: String,
      default: '',
      trim: true,
      maxlength: 300,
    },
    corePillars: {
      type: [String],
      default: [],
    },
    forbiddenPhrases: {
      type: [String],
      default: [],
    },
    preferredCtaStyle: {
      type: String,
      default: '',
      trim: true,
      maxlength: 300,
    },
    signatureHooks: {
      type: [String],
      default: [],
    },
    brandColors: {
      type: [String],
      default: [],
    },
    formattingPreferences: {
      type: FormattingPreferencesSubSchema,
      default: () => ({
        maxTitleChars: 60,
        includeTimestamps: true,
        defaultTargetMinutes: 8,
      }),
    },
    customInstructions: {
      type: String,
      default: '',
      trim: true,
      maxlength: 1500,
    },
    updatedByUserId: {
      type: String,
    },
  },
  {
    timestamps: true,
    collection: 'channel_brand_voices',
  },
);

ChannelBrandVoiceSchema.index(
  { workspaceId: 1, channelId: 1 },
  {
    unique: true,
    partialFilterExpression: { isDeleted: false },
  },
);

ChannelBrandVoiceSchema.plugin(toJSONPlugin);
ChannelBrandVoiceSchema.plugin(softDeletePlugin);

export const ChannelBrandVoiceModel: Model<IChannelBrandVoiceDocument> =
  (mongoose.models.ChannelBrandVoice as Model<IChannelBrandVoiceDocument>) ||
  mongoose.model<IChannelBrandVoiceDocument>('ChannelBrandVoice', ChannelBrandVoiceSchema);
