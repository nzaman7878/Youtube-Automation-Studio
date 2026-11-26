import {
  type SubscriptionTier,
  type UpdateWorkspaceInput,
  type UserRole,
  type WorkspaceMember,
  type WorkspaceQuotaConfig,
} from '@yt-studio/shared';
import { BaseRepository } from './base.repository.js';
import { WorkspaceModel, type IWorkspaceDocument } from '../models/workspace.model.js';

export interface CreateWorkspaceRecord {
  name: string;
  slug: string;
  tier: SubscriptionTier;
  ownerId: string;
  members: WorkspaceMember[];
  quotaConfig: WorkspaceQuotaConfig;
}

export interface IWorkspaceRepository {
  findById(id: string): Promise<IWorkspaceDocument | null>;
  findBySlug(slug: string): Promise<IWorkspaceDocument | null>;
  existsBySlug(slug: string): Promise<boolean>;
  findAllForUser(userId: string): Promise<IWorkspaceDocument[]>;
  createWorkspace(data: CreateWorkspaceRecord): Promise<IWorkspaceDocument>;
  updateWorkspace(id: string, update: UpdateWorkspaceInput): Promise<IWorkspaceDocument | null>;
  addMember(workspaceId: string, member: WorkspaceMember): Promise<IWorkspaceDocument | null>;
  updateMemberRole(
    workspaceId: string,
    userId: string,
    role: UserRole,
  ): Promise<IWorkspaceDocument | null>;
  removeMember(workspaceId: string, userId: string): Promise<IWorkspaceDocument | null>;
  softDeleteWorkspace(id: string): Promise<boolean>;
}

export class WorkspaceRepository
  extends BaseRepository<IWorkspaceDocument>
  implements IWorkspaceRepository
{
  constructor() {
    super(WorkspaceModel);
  }

  public async findBySlug(slug: string): Promise<IWorkspaceDocument | null> {
    return this.findOne({ slug: slug.toLowerCase().trim() });
  }

  public async existsBySlug(slug: string): Promise<boolean> {
    return this.exists({ slug: slug.toLowerCase().trim() });
  }

  public async findAllForUser(userId: string): Promise<IWorkspaceDocument[]> {
    return this.model.find({ 'members.userId': userId }).sort({ createdAt: -1 }).exec();
  }

  public async createWorkspace(data: CreateWorkspaceRecord): Promise<IWorkspaceDocument> {
    return this.create({
      ...data,
      slug: data.slug.toLowerCase().trim(),
      name: data.name.trim(),
    });
  }

  public async updateWorkspace(
    id: string,
    update: UpdateWorkspaceInput,
  ): Promise<IWorkspaceDocument | null> {
    const setPayload: Record<string, unknown> = {};
    if (update.name !== undefined) {
      setPayload['name'] = update.name.trim();
    }
    if (update.quotaConfig !== undefined) {
      setPayload['quotaConfig'] = update.quotaConfig;
    }

    return this.updateById(id, { $set: setPayload });
  }

  public async addMember(
    workspaceId: string,
    member: WorkspaceMember,
  ): Promise<IWorkspaceDocument | null> {
    return this.model
      .findByIdAndUpdate(
        workspaceId,
        {
          $push: { members: member },
        },
        { new: true },
      )
      .exec();
  }

  public async updateMemberRole(
    workspaceId: string,
    userId: string,
    role: UserRole,
  ): Promise<IWorkspaceDocument | null> {
    return this.model
      .findOneAndUpdate(
        { _id: workspaceId, 'members.userId': userId },
        {
          $set: { 'members.$.role': role },
        },
        { new: true },
      )
      .exec();
  }

  public async removeMember(
    workspaceId: string,
    userId: string,
  ): Promise<IWorkspaceDocument | null> {
    return this.model
      .findByIdAndUpdate(
        workspaceId,
        {
          $pull: { members: { userId } },
        },
        { new: true },
      )
      .exec();
  }

  public async softDeleteWorkspace(id: string): Promise<boolean> {
    return this.softDeleteById(id);
  }
}

export const workspaceRepository = new WorkspaceRepository();
