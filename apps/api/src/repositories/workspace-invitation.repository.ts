import { type UserRole } from '@yt-studio/shared';
import { BaseRepository } from './base.repository.js';
import {
  WorkspaceInvitationModel,
  type InvitationStatus,
  type IWorkspaceInvitationDocument,
} from '../models/workspace-invitation.model.js';

export interface CreateWorkspaceInvitationRecord {
  workspaceId: string;
  email: string;
  role: UserRole;
  tokenHash: string;
  invitedByUserId: string;
  expiresAt: Date;
}

export interface IWorkspaceInvitationRepository {
  findById(id: string): Promise<IWorkspaceInvitationDocument | null>;
  createInvitation(data: CreateWorkspaceInvitationRecord): Promise<IWorkspaceInvitationDocument>;
  findPendingByEmail(
    workspaceId: string,
    email: string,
  ): Promise<IWorkspaceInvitationDocument | null>;
  findByTokenHash(tokenHash: string): Promise<IWorkspaceInvitationDocument | null>;
  listPendingForWorkspace(workspaceId: string): Promise<IWorkspaceInvitationDocument[]>;
  markStatus(id: string, status: InvitationStatus): Promise<void>;
}

export class WorkspaceInvitationRepository
  extends BaseRepository<IWorkspaceInvitationDocument>
  implements IWorkspaceInvitationRepository
{
  constructor() {
    super(WorkspaceInvitationModel);
  }

  public async createInvitation(
    data: CreateWorkspaceInvitationRecord,
  ): Promise<IWorkspaceInvitationDocument> {
    return this.create({
      ...data,
      email: data.email.toLowerCase().trim(),
      status: 'PENDING',
    });
  }

  public async findPendingByEmail(
    workspaceId: string,
    email: string,
  ): Promise<IWorkspaceInvitationDocument | null> {
    return this.findOne({
      workspaceId,
      email: email.toLowerCase().trim(),
      status: 'PENDING',
    });
  }

  public async findByTokenHash(tokenHash: string): Promise<IWorkspaceInvitationDocument | null> {
    return this.findOne({ tokenHash });
  }

  public async listPendingForWorkspace(
    workspaceId: string,
  ): Promise<IWorkspaceInvitationDocument[]> {
    return this.model
      .find({ workspaceId, status: 'PENDING' })
      .sort({ createdAt: -1 })
      .exec();
  }

  public async markStatus(id: string, status: InvitationStatus): Promise<void> {
    await this.model.updateOne({ _id: id }, { $set: { status } }).exec();
  }
}

export const workspaceInvitationRepository = new WorkspaceInvitationRepository();
