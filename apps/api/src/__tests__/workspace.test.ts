import { describe, it, expect, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import { UserRole, UserStatus, type UpdateWorkspaceInput, type WorkspaceMember } from '@yt-studio/shared';
import { signAccessToken } from '../utils/jwt.js';
import { hashToken } from '../utils/jwt.js';
import { UserModel, type IUserDocument } from '../models/user.model.js';
import { WorkspaceModel, type IWorkspaceDocument } from '../models/workspace.model.js';
import {
  WorkspaceInvitationModel,
  type InvitationStatus,
  type IWorkspaceInvitationDocument,
} from '../models/workspace-invitation.model.js';
import { type CreateUserRecord, type IUserRepository } from '../repositories/user.repository.js';
import {
  type CreateWorkspaceRecord,
  type IWorkspaceRepository,
} from '../repositories/workspace.repository.js';
import {
  type CreateWorkspaceInvitationRecord,
  type IWorkspaceInvitationRepository,
} from '../repositories/workspace-invitation.repository.js';
import { type EmailDispatchPayload, type IMailerService } from '../services/mailer.service.js';
import { WorkspaceService } from '../services/workspace.service.js';
import { WorkspaceController } from '../controllers/workspace.controller.js';
import { createWorkspaceRouter } from '../routes/workspace.routes.js';
import { createRequireWorkspaceMember } from '../middlewares/workspace.middleware.js';
import { errorMiddleware } from '../middlewares/error.middleware.js';
import { requestIdMiddleware } from '../middlewares/request-id.middleware.js';

class InMemoryUserRepo implements IUserRepository {
  public users: IUserDocument[] = [];

  public async findById(id: string): Promise<IUserDocument | null> {
    return this.users.find((u) => String(u._id) === id && !u.isDeleted) ?? null;
  }
  public async findByEmail(email: string): Promise<IUserDocument | null> {
    const normalized = email.toLowerCase().trim();
    return this.users.find((u) => u.email === normalized && !u.isDeleted) ?? null;
  }
  public async existsByEmail(email: string): Promise<boolean> {
    return Boolean(await this.findByEmail(email));
  }
  public async createUser(data: CreateUserRecord): Promise<IUserDocument> {
    const doc = new UserModel(data);
    this.users.push(doc);
    return doc;
  }
  public async updateLastLogin(): Promise<void> {}
  public async markEmailVerified(): Promise<IUserDocument | null> {
    return null;
  }
  public async updatePasswordHash(): Promise<void> {}
}

class InMemoryWorkspaceRepo implements IWorkspaceRepository {
  public workspaces: IWorkspaceDocument[] = [];

  public async findById(id: string): Promise<IWorkspaceDocument | null> {
    return this.workspaces.find((w) => String(w._id) === id && !w.isDeleted) ?? null;
  }
  public async findBySlug(slug: string): Promise<IWorkspaceDocument | null> {
    const normalized = slug.toLowerCase().trim();
    return this.workspaces.find((w) => w.slug === normalized && !w.isDeleted) ?? null;
  }
  public async existsBySlug(slug: string): Promise<boolean> {
    return Boolean(await this.findBySlug(slug));
  }
  public async findAllForUser(userId: string): Promise<IWorkspaceDocument[]> {
    return this.workspaces.filter(
      (w) => !w.isDeleted && w.members.some((m) => m.userId === userId),
    );
  }
  public async createWorkspace(data: CreateWorkspaceRecord): Promise<IWorkspaceDocument> {
    const doc = new WorkspaceModel(data);
    this.workspaces.push(doc);
    return doc;
  }
  public async updateWorkspace(
    id: string,
    update: UpdateWorkspaceInput,
  ): Promise<IWorkspaceDocument | null> {
    const ws = await this.findById(id);
    if (!ws) return null;
    if (update.name !== undefined) ws.name = update.name.trim();
    if (update.quotaConfig !== undefined) ws.quotaConfig = update.quotaConfig;
    return ws;
  }
  public async addMember(
    workspaceId: string,
    member: WorkspaceMember,
  ): Promise<IWorkspaceDocument | null> {
    const ws = await this.findById(workspaceId);
    if (!ws) return null;
    ws.members.push(member);
    return ws;
  }
  public async updateMemberRole(
    workspaceId: string,
    userId: string,
    role: UserRole,
  ): Promise<IWorkspaceDocument | null> {
    const ws = await this.findById(workspaceId);
    if (!ws) return null;
    const member = ws.members.find((m) => m.userId === userId);
    if (!member) return null;
    member.role = role;
    return ws;
  }
  public async removeMember(
    workspaceId: string,
    userId: string,
  ): Promise<IWorkspaceDocument | null> {
    const ws = await this.findById(workspaceId);
    if (!ws) return null;
    ws.members = ws.members.filter((m) => m.userId !== userId);
    return ws;
  }
  public async softDeleteWorkspace(id: string): Promise<boolean> {
    const ws = await this.findById(id);
    if (!ws) return false;
    ws.isDeleted = true;
    ws.deletedAt = new Date();
    return true;
  }
}

class InMemoryInvitationRepo implements IWorkspaceInvitationRepository {
  public invitations: IWorkspaceInvitationDocument[] = [];

  public async findById(id: string): Promise<IWorkspaceInvitationDocument | null> {
    return this.invitations.find((i) => String(i._id) === id) ?? null;
  }
  public async createInvitation(
    data: CreateWorkspaceInvitationRecord,
  ): Promise<IWorkspaceInvitationDocument> {
    const doc = new WorkspaceInvitationModel({ ...data, status: 'PENDING' });
    this.invitations.push(doc);
    return doc;
  }
  public async findPendingByEmail(
    workspaceId: string,
    email: string,
  ): Promise<IWorkspaceInvitationDocument | null> {
    const normalized = email.toLowerCase().trim();
    return (
      this.invitations.find(
        (i) => i.workspaceId === workspaceId && i.email === normalized && i.status === 'PENDING',
      ) ?? null
    );
  }
  public async findByTokenHash(tokenHash: string): Promise<IWorkspaceInvitationDocument | null> {
    return this.invitations.find((i) => i.tokenHash === tokenHash) ?? null;
  }
  public async listPendingForWorkspace(
    workspaceId: string,
  ): Promise<IWorkspaceInvitationDocument[]> {
    return this.invitations.filter((i) => i.workspaceId === workspaceId && i.status === 'PENDING');
  }
  public async markStatus(id: string, status: InvitationStatus): Promise<void> {
    const inv = await this.findById(id);
    if (inv) inv.status = status;
  }
}

class CaptureWorkspaceMailer implements IMailerService {
  public sent: EmailDispatchPayload[] = [];
  public async sendVerificationEmail() {}
  public async sendPasswordResetEmail() {}
  public async sendWorkspaceInvitationEmail(
    to: string,
    workspaceName: string,
    inviterName: string,
    role: UserRole,
    token: string,
  ): Promise<void> {
    this.sent.push({
      to,
      name: inviterName,
      type: 'WORKSPACE_INVITATION',
      token,
      workspaceName,
      role,
    });
  }
}

function createWorkspaceTestApp() {
  const userRepo = new InMemoryUserRepo();
  const workspaceRepo = new InMemoryWorkspaceRepo();
  const invitationRepo = new InMemoryInvitationRepo();
  const mailer = new CaptureWorkspaceMailer();

  const service = new WorkspaceService(workspaceRepo, invitationRepo, userRepo, mailer);
  const controller = new WorkspaceController(service);
  const memberGuard = createRequireWorkspaceMember(workspaceRepo);

  const testApp = express();
  testApp.use(express.json());
  testApp.use(requestIdMiddleware);
  testApp.use('/api/v1/workspaces', createWorkspaceRouter(controller, memberGuard));
  testApp.use(errorMiddleware);

  return { testApp, userRepo, workspaceRepo, invitationRepo, mailer };
}

function tokenForUser(user: IUserDocument): string {
  return signAccessToken({
    sub: String(user._id),
    email: user.email,
    role: user.role,
  });
}

describe('Phase 21: Workspaces, Teams & Invitations', () => {
  let testApp: express.Express;
  let userRepo: InMemoryUserRepo;
  let invitationRepo: InMemoryInvitationRepo;
  let mailer: CaptureWorkspaceMailer;
  let ownerUser: IUserDocument;
  let editorUser: IUserDocument;
  let outsiderUser: IUserDocument;

  beforeEach(async () => {
    const setup = createWorkspaceTestApp();
    testApp = setup.testApp;
    userRepo = setup.userRepo;
    invitationRepo = setup.invitationRepo;
    mailer = setup.mailer;

    ownerUser = await userRepo.createUser({
      email: 'owner@studio.dev',
      name: 'Owner User',
      passwordHash: 'hash',
      role: UserRole.EDITOR,
      status: UserStatus.ACTIVE,
      emailVerified: true,
      profile: { timezone: 'UTC' },
    });

    editorUser = await userRepo.createUser({
      email: 'editor@studio.dev',
      name: 'Editor User',
      passwordHash: 'hash',
      role: UserRole.EDITOR,
      status: UserStatus.ACTIVE,
      emailVerified: true,
      profile: { timezone: 'UTC' },
    });

    outsiderUser = await userRepo.createUser({
      email: 'outsider@studio.dev',
      name: 'Outsider User',
      passwordHash: 'hash',
      role: UserRole.OWNER,
      status: UserStatus.ACTIVE,
      emailVerified: true,
      profile: { timezone: 'UTC' },
    });
  });

  it('creates workspace with creator as OWNER, enforces unique slug, and isolates non-members', async () => {
    const ownerToken = tokenForUser(ownerUser);
    const outsiderToken = tokenForUser(outsiderUser);

    const createRes = await request(testApp)
      .post('/api/v1/workspaces')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Aura Media Global', slug: 'aura-media' });

    expect(createRes.status).toBe(201);
    const ws = createRes.body.data.workspace;
    expect(ws.slug).toBe('aura-media');
    expect(ws.ownerId).toBe(String(ownerUser._id));
    expect(ws.members).toHaveLength(1);
    expect(ws.members[0].role).toBe(UserRole.OWNER);

    // Duplicate slug rejected with 409 CONFLICT
    const dupRes = await request(testApp)
      .post('/api/v1/workspaces')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Another Aura', slug: 'aura-media' });
    expect(dupRes.status).toBe(409);

    // Non-member (even with global OWNER role) blocked with 403 FORBIDDEN
    const outsiderRes = await request(testApp)
      .get(`/api/v1/workspaces/${ws.id}`)
      .set('Authorization', `Bearer ${outsiderToken}`);
    expect(outsiderRes.status).toBe(403);
  });

  it('invites team member with hashed token, blocks mismatched email acceptance, and admits invited member', async () => {
    const ownerToken = tokenForUser(ownerUser);
    const editorToken = tokenForUser(editorUser);
    const outsiderToken = tokenForUser(outsiderUser);

    const createRes = await request(testApp)
      .post('/api/v1/workspaces')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Creator Lab', slug: 'creator-lab' });
    const wsId = createRes.body.data.workspace.id as string;

    // Invite editor@studio.dev as ADMIN
    const inviteRes = await request(testApp)
      .post(`/api/v1/workspaces/${wsId}/invitations`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ email: 'editor@studio.dev', role: UserRole.ADMIN });

    expect(inviteRes.status).toBe(201);
    expect(inviteRes.body.data.invitation).not.toHaveProperty('tokenHash');
    expect(mailer.sent).toHaveLength(1);

    const rawInviteToken = mailer.sent[0]!.token;
    expect(invitationRepo.invitations[0]!.tokenHash).toBe(hashToken(rawInviteToken));

    // Outsider cannot accept an invitation issued to editor@studio.dev
    const stolenAttempt = await request(testApp)
      .post('/api/v1/workspaces/invitations/accept')
      .set('Authorization', `Bearer ${outsiderToken}`)
      .send({ token: rawInviteToken });
    expect(stolenAttempt.status).toBe(403);

    // Intended recipient accepts cleanly
    const acceptRes = await request(testApp)
      .post('/api/v1/workspaces/invitations/accept')
      .set('Authorization', `Bearer ${editorToken}`)
      .send({ token: rawInviteToken });

    expect(acceptRes.status).toBe(200);
    expect(acceptRes.body.data.workspace.members).toHaveLength(2);
    expect(acceptRes.body.data.workspace.members[1].role).toBe(UserRole.ADMIN);

    // Invited ADMIN can update workspace name
    const updateRes = await request(testApp)
      .patch(`/api/v1/workspaces/${wsId}`)
      .set('Authorization', `Bearer ${editorToken}`)
      .send({ name: 'Creator Lab Pro' });
    expect(updateRes.status).toBe(200);
    expect(updateRes.body.data.workspace.name).toBe('Creator Lab Pro');

    // Invited ADMIN cannot invite an OWNER (403 FORBIDDEN)
    const escalateInvite = await request(testApp)
      .post(`/api/v1/workspaces/${wsId}/invitations`)
      .set('Authorization', `Bearer ${editorToken}`)
      .send({ email: 'newowner@studio.dev', role: UserRole.OWNER });
    expect(escalateInvite.status).toBe(403);

    // Invited ADMIN cannot delete the workspace (403 FORBIDDEN)
    const adminDeleteAttempt = await request(testApp)
      .delete(`/api/v1/workspaces/${wsId}`)
      .set('Authorization', `Bearer ${editorToken}`);
    expect(adminDeleteAttempt.status).toBe(403);

    // OWNER can soft-delete the workspace
    const ownerDelete = await request(testApp)
      .delete(`/api/v1/workspaces/${wsId}`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(ownerDelete.status).toBe(200);

    // Soft-deleted workspace is no longer reachable (404)
    const getDeleted = await request(testApp)
      .get(`/api/v1/workspaces/${wsId}`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(getDeleted.status).toBe(404);
  });

  it('allows OWNER to update member role and remove non-owner members, while protecting ownerId', async () => {
    const ownerToken = tokenForUser(ownerUser);
    const editorToken = tokenForUser(editorUser);

    const createRes = await request(testApp)
      .post('/api/v1/workspaces')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Agency Ops', slug: 'agency-ops' });
    const wsId = createRes.body.data.workspace.id as string;

    await request(testApp)
      .post(`/api/v1/workspaces/${wsId}/invitations`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ email: 'editor@studio.dev', role: UserRole.EDITOR });

    await request(testApp)
      .post('/api/v1/workspaces/invitations/accept')
      .set('Authorization', `Bearer ${editorToken}`)
      .send({ token: mailer.sent[0]!.token });

    // Promote editor to ADMIN
    const roleUpdate = await request(testApp)
      .patch(`/api/v1/workspaces/${wsId}/members/${String(editorUser._id)}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ role: UserRole.ADMIN });
    expect(roleUpdate.status).toBe(200);
    expect(roleUpdate.body.data.workspace.members[1].role).toBe(UserRole.ADMIN);

    // Cannot demote or remove primary owner
    const demoteOwner = await request(testApp)
      .patch(`/api/v1/workspaces/${wsId}/members/${String(ownerUser._id)}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ role: UserRole.VIEWER });
    expect(demoteOwner.status).toBe(400);

    // Remove member
    const removeRes = await request(testApp)
      .delete(`/api/v1/workspaces/${wsId}/members/${String(editorUser._id)}`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(removeRes.status).toBe(200);
    expect(removeRes.body.data.workspace.members).toHaveLength(1);
  });
});
