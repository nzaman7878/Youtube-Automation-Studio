import { type UpsertChannelBrandVoiceInput } from '@yt-studio/shared';
import { BaseRepository } from './base.repository.js';
import {
  ChannelBrandVoiceModel,
  type IChannelBrandVoiceDocument,
} from '../models/channel-brand-voice.model.js';

export interface UpsertChannelBrandVoiceRecord extends UpsertChannelBrandVoiceInput {
  workspaceId: string;
  channelId: string;
  updatedByUserId?: string;
}

export interface IChannelBrandVoiceRepository {
  findByChannelInWorkspace(
    workspaceId: string,
    channelId: string,
  ): Promise<IChannelBrandVoiceDocument | null>;
  upsertByChannelInWorkspace(
    data: UpsertChannelBrandVoiceRecord,
  ): Promise<IChannelBrandVoiceDocument>;
  softDeleteByChannelInWorkspace(
    workspaceId: string,
    channelId: string,
  ): Promise<IChannelBrandVoiceDocument | null>;
}

export class ChannelBrandVoiceRepository
  extends BaseRepository<IChannelBrandVoiceDocument>
  implements IChannelBrandVoiceRepository
{
  constructor() {
    super(ChannelBrandVoiceModel);
  }

  public async findByChannelInWorkspace(
    workspaceId: string,
    channelId: string,
  ): Promise<IChannelBrandVoiceDocument | null> {
    return this.model
      .findOne({ workspaceId, channelId, isDeleted: false })
      .exec();
  }

  public async upsertByChannelInWorkspace(
    data: UpsertChannelBrandVoiceRecord,
  ): Promise<IChannelBrandVoiceDocument> {
    const existing = await this.findByChannelInWorkspace(data.workspaceId, data.channelId);
    if (existing) {
      existing.voiceTone = data.voiceTone;
      if (data.targetAudience !== undefined) existing.targetAudience = data.targetAudience;
      if (data.corePillars !== undefined) existing.corePillars = data.corePillars;
      if (data.forbiddenPhrases !== undefined) {
        existing.forbiddenPhrases = data.forbiddenPhrases;
      }
      if (data.preferredCtaStyle !== undefined) {
        existing.preferredCtaStyle = data.preferredCtaStyle;
      }
      if (data.signatureHooks !== undefined) existing.signatureHooks = data.signatureHooks;
      if (data.brandColors !== undefined) existing.brandColors = data.brandColors;
      if (data.formattingPreferences !== undefined) {
        existing.formattingPreferences = {
          maxTitleChars:
            data.formattingPreferences.maxTitleChars ??
            existing.formattingPreferences.maxTitleChars ??
            60,
          includeTimestamps:
            data.formattingPreferences.includeTimestamps ??
            existing.formattingPreferences.includeTimestamps ??
            true,
          defaultTargetMinutes:
            data.formattingPreferences.defaultTargetMinutes ??
            existing.formattingPreferences.defaultTargetMinutes ??
            8,
        };
      }
      if (data.customInstructions !== undefined) {
        existing.customInstructions = data.customInstructions;
      }
      existing.updatedByUserId = data.updatedByUserId;
      return existing.save();
    }

    return this.create({
      workspaceId: data.workspaceId,
      channelId: data.channelId,
      voiceTone: data.voiceTone,
      targetAudience: data.targetAudience ?? '',
      corePillars: data.corePillars ?? [],
      forbiddenPhrases: data.forbiddenPhrases ?? [],
      preferredCtaStyle: data.preferredCtaStyle ?? '',
      signatureHooks: data.signatureHooks ?? [],
      brandColors: data.brandColors ?? [],
      formattingPreferences: {
        maxTitleChars: data.formattingPreferences?.maxTitleChars ?? 60,
        includeTimestamps: data.formattingPreferences?.includeTimestamps ?? true,
        defaultTargetMinutes: data.formattingPreferences?.defaultTargetMinutes ?? 8,
      },
      customInstructions: data.customInstructions ?? '',
      updatedByUserId: data.updatedByUserId,
      isDeleted: false,
    });
  }

  public async softDeleteByChannelInWorkspace(
    workspaceId: string,
    channelId: string,
  ): Promise<IChannelBrandVoiceDocument | null> {
    const existing = await this.findByChannelInWorkspace(workspaceId, channelId);
    if (!existing) {
      return null;
    }
    existing.isDeleted = true;
    existing.deletedAt = new Date();
    return existing.save();
  }
}

export const channelBrandVoiceRepository = new ChannelBrandVoiceRepository();
