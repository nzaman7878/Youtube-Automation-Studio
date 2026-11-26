import crypto from 'node:crypto';
import {
  AuditAction,
  AuditTarget,
  SubscriptionTier,
  UserRole,
  canAssignRole,
  type CreateWorkspaceInput,
  type InviteMemberInput,
  type UpdateWorkspaceInput,
} from '@yt-studio/shared';
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from '../errors/app-error.js';
import { hashToken } from '../utils/jwt.js';
import {
  workspaceRepository,
  type IWorkspaceRepository,
} from '../repositories/workspace.repository.js';
import {
  workspaceInvitationRepository,
  type IWorkspaceInvitationRepository,
} from '../repositories/workspace-invitation.repository.js';
import { userRepository, type IUserRepository } from '../repositories/user.repository.js';
import { mailerService, type IMailerService } from './mailer.service.js';
import { auditService, type IAuditService } from './audit.service.js';
import { logger } from '../logger/index.js';

const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export interface WorkspaceAuditContext {
  actorUserId?: string;
  ipAddress?: string;
  userAgent?: string;
}

export class WorkspaceService {
  private readonly workspaceRepo: IWorkspaceRepository;
  private readonly invitationRepo: IWorkspaceInvitationRepository;
  private readonly userRepo: IUserRepository;
  private readonly mailer: IMailerService;
  private readonly audit: IAuditService;

  constructor(
    workspaceRepo: IWorkspaceRepository = workspaceRepository,
    invitationRepo: IWorkspaceInvitationRepository = workspaceInvitationRepository,
    userRepo: IUserRepository = userRepository,
    mailer: IMailerService = mailerService,
    audit: IAuditService = auditService,
  ) {
    this.workspaceRepo = workspaceRepo;
    this.invitationRepo = invitationRepo;
    this.userRepo = userRepo;
    this.mailer = mailer;
    this.audit = audit;
  }

  public async createWorkspace(
    ownerUserId: string,
    input: CreateWorkspaceInput,
    auditMeta: WorkspaceAuditContext = {},
  ): Promise<Record<string, unknown>> {
    const normalizedSlug = input.slug.toLowerCase().trim();

    const slugTaken = await this.workspaceRepo.existsBySlug(normalizedSlug);
    if (slugTaken) {
      throw new ConflictError(`Workspace slug '${normalizedSlug}' is already taken`);
    }

    const created = await this.workspaceRepo.createWorkspace({
      name: input.name.trim(),
      slug: normalizedSlug,
      tier: SubscriptionTier.STARTER,
      ownerId: ownerUserId,
      members: [
        {
          userId: ownerUserId,
          role: UserRole.OWNER,
          joinedAt: new Date(),
        },
      ],
      quotaConfig: {
        dailyQuotaLimit: 10000,
        reservedUploadQuota: 6000,
        circuitBreakerPercent: 85,
      },
    });

    const dto = created.toJSON() as Record<string, unknown>;
    const workspaceId = String(dto['id']);
    logger.info({ workspaceId, ownerUserId }, 'Workspace created');
    await this.audit.recordSafe({
      workspaceId,
      userId: ownerUserId,
      action: AuditAction.CREATE,
      targetType: AuditTarget.WORKSPACE,
      targetId: workspaceId,
      ipAddress: auditMeta.ipAddress,
      userAgent: auditMeta.userAgent,
      newState: {
        name: created.name,
        slug: created.slug,
        tier: created.tier,
      },
    });
    return dto;
  }

  public async listUserWorkspaces(userId: string): Promise<Array<Record<string, unknown>>> {
    const workspaces = await this.workspaceRepo.findAllForUser(userId);
    return workspaces.map((ws) => ws.toJSON() as Record<string, unknown>);
  }

  public async getWorkspace(workspaceId: string): Promise<Record<string, unknown>> {
    const workspace = await this.workspaceRepo.findById(workspaceId);
    if (!workspace) {
      throw new NotFoundError('Workspace not found');
    }
    return workspace.toJSON() as Record<string, unknown>;
  }

  public async updateWorkspace(
    workspaceId: string,
    input: UpdateWorkspaceInput,
    auditMeta: WorkspaceAuditContext = {},
  ): Promise<Record<string, unknown>> {
    const existing = await this.workspaceRepo.findById(workspaceId);
    if (!existing) {
      throw new NotFoundError('Workspace not found');
    }

    const previousState = { name: existing.name, tier: existing.tier };
    const updated = await this.workspaceRepo.updateWorkspace(workspaceId, input);
    if (!updated) {
      throw new NotFoundError('Workspace not found');
    }

    await this.audit.recordSafe({
      workspaceId,
      userId: auditMeta.actorUserId,
      action: AuditAction.UPDATE,
      targetType: AuditTarget.WORKSPACE,
      targetId: workspaceId,
      ipAddress: auditMeta.ipAddress,
      userAgent: auditMeta.userAgent,
      previousState,
      newState: { name: updated.name, tier: updated.tier },
    });
    return updated.toJSON() as Record<string, unknown>;
  }

  public async deleteWorkspace(
    workspaceId: string,
    auditMeta: WorkspaceAuditContext = {},
  ): Promise<void> {
    const deleted = await this.workspaceRepo.softDeleteWorkspace(workspaceId);
    if (!deleted) {
      throw new NotFoundError('Workspace not found');
    }
    logger.info({ workspaceId }, 'Workspace soft-deleted');
    await this.audit.recordSafe({
      workspaceId,
      userId: auditMeta.actorUserId,
      action: AuditAction.DELETE,
      targetType: AuditTarget.WORKSPACE,
      targetId: workspaceId,
      ipAddress: auditMeta.ipAddress,
      userAgent: auditMeta.userAgent,
    });
  }

  public async inviteMember(
    workspaceId: string,
    inviterUserId: string,
    actorRole: UserRole,
    input: InviteMemberInput,
  ): Promise<Record<string, unknown>> {
    if (!canAssignRole(actorRole, input.role)) {
      throw new ForbiddenError(`Role '${actorRole}' cannot invite members as '${input.role}'`);
    }

    const workspace = await this.workspaceRepo.findById(workspaceId);
    if (!workspace) {
      throw new NotFoundError('Workspace not found');
    }

    const normalizedEmail = input.email.toLowerCase().trim();
    const existingUser = await this.userRepo.findByEmail(normalizedEmail);
    if (existingUser) {
      const existingUserId = String(existingUser._id);
      if (workspace.members.some((m) => m.userId === existingUserId)) {
        throw new ConflictError('User is already a member of this workspace');
      }
    }

    const existingInvite = await this.invitationRepo.findPendingByEmail(
      workspaceId,
      normalizedEmail,
    );
    if (existingInvite && existingInvite.expiresAt.getTime() > Date.now()) {
      throw new ConflictError('A pending invitation already exists for this email');
    }

    const rawToken = crypto.randomBytes(32).toString('hex');
    const invitation = await this.invitationRepo.createInvitation({
      workspaceId,
      email: normalizedEmail,
      role: input.role,
      tokenHash: hashToken(rawToken),
      invitedByUserId: inviterUserId,
      expiresAt: new Date(Date.now() + INVITATION_TTL_MS),
    });

    const inviter = await this.userRepo.findById(inviterUserId);
    if (this.mailer.sendWorkspaceInvitationEmail) {
      await this.mailer.sendWorkspaceInvitationEmail(
        normalizedEmail,
        workspace.name,
        inviter?.name ?? 'Workspace Admin',
        input.role,
        rawToken,
      );
    }

    return invitation.toJSON() as Record<string, unknown>;
  }

  public async listPendingInvitations(
    workspaceId: string,
  ): Promise<Array<Record<string, unknown>>> {
    const invitations = await this.invitationRepo.listPendingForWorkspace(workspaceId);
    return invitations.map((inv) => inv.toJSON() as Record<string, unknown>);
  }

  public async revokeInvitation(workspaceId: string, invitationId: string): Promise<void> {
    const invitation = await this.invitationRepo.findById(invitationId);
    if (!invitation || invitation.workspaceId !== workspaceId) {
      throw new NotFoundError('Invitation not found');
    }
    await this.invitationRepo.markStatus(invitationId, 'REVOKED');
  }

  public async acceptInvitation(
    userId: string,
    userEmail: string,
    rawToken: string,
  ): Promise<Record<string, unknown>> {
    const invitation = await this.invitationRepo.findByTokenHash(hashToken(rawToken));
    if (!invitation || invitation.status !== 'PENDING') {
      throw new BadRequestError('Invalid or already processed invitation token');
    }

    if (invitation.expiresAt.getTime() <= Date.now()) {
      await this.invitationRepo.markStatus(String(invitation._id), 'EXPIRED');
      throw new BadRequestError('Invitation token has expired');
    }

    if (invitation.email !== userEmail.toLowerCase().trim()) {
      throw new ForbiddenError('This invitation was issued to a different email address');
    }

    const workspace = await this.workspaceRepo.findById(invitation.workspaceId);
    if (!workspace) {
      throw new NotFoundError('Target workspace no longer exists');
    }

    const alreadyMember = workspace.members.some((m) => m.userId === userId);
    const updatedWorkspace = alreadyMember
      ? workspace
      : await this.workspaceRepo.addMember(invitation.workspaceId, {
          userId,
          role: invitation.role,
          joinedAt: new Date(),
        });

    await this.invitationRepo.markStatus(String(invitation._id), 'ACCEPTED');

    return (updatedWorkspace ?? workspace).toJSON() as Record<string, unknown>;
  }

  public async updateMemberRole(
    workspaceId: string,
    actorRole: UserRole,
    targetUserId: string,
    newRole: UserRole,
  ): Promise<Record<string, unknown>> {
    if (!canAssignRole(actorRole, newRole)) {
      throw new ForbiddenError(`Role '${actorRole}' cannot assign role '${newRole}'`);
    }

    const workspace = await this.workspaceRepo.findById(workspaceId);
    if (!workspace) {
      throw new NotFoundError('Workspace not found');
    }

    if (targetUserId === workspace.ownerId && newRole !== UserRole.OWNER) {
      throw new BadRequestError('Cannot demote the primary workspace owner');
    }

    const targetMember = workspace.members.find((m) => m.userId === targetUserId);
    if (!targetMember) {
      throw new NotFoundError('Workspace member not found');
    }

    if (targetMember.role === UserRole.OWNER && actorRole !== UserRole.OWNER) {
      throw new ForbiddenError('Only an OWNER can modify another OWNER');
    }

    const previousRole = targetMember.role;
    const updated = await this.workspaceRepo.updateMemberRole(workspaceId, targetUserId, newRole);
    if (!updated) {
      throw new NotFoundError('Workspace member not found');
    }
    await this.audit.recordSafe({
      workspaceId,
      action: AuditAction.UPDATE,
      targetType: AuditTarget.USER,
      targetId: targetUserId,
      previousState: { role: previousRole },
      newState: { role: newRole },
      metadata: { event: 'MEMBER_ROLE_UPDATED' },
    });
    return updated.toJSON() as Record<string, unknown>;
  }

  public async removeMember(
    workspaceId: string,
    actorRole: UserRole,
    targetUserId: string,
  ): Promise<Record<string, unknown>> {
    const workspace = await this.workspaceRepo.findById(workspaceId);
    if (!workspace) {
      throw new NotFoundError('Workspace not found');
    }

    if (targetUserId === workspace.ownerId) {
      throw new BadRequestError('Cannot remove the primary workspace owner');
    }

    const targetMember = workspace.members.find((m) => m.userId === targetUserId);
    if (!targetMember) {
      throw new NotFoundError('Workspace member not found');
    }

    if (targetMember.role === UserRole.OWNER && actorRole !== UserRole.OWNER) {
      throw new ForbiddenError('Only an OWNER can remove another OWNER');
    }

    const removedRole = targetMember.role;
    const updated = await this.workspaceRepo.removeMember(workspaceId, targetUserId);
    if (!updated) {
      throw new NotFoundError('Workspace not found');
    }
    await this.audit.recordSafe({
      workspaceId,
      action: AuditAction.DELETE,
      targetType: AuditTarget.USER,
      targetId: targetUserId,
      previousState: { role: removedRole },
      metadata: { event: 'MEMBER_REMOVED' },
    });
    return updated.toJSON() as Record<string, unknown>;
  }
}

export const workspaceService = new WorkspaceService();
