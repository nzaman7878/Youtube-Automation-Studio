import crypto from 'node:crypto';
import {
  AuditAction,
  AuditTarget,
  PrivacyStatus,
  type CreateApiKeyInput,
  type EncryptedToken,
  type ExternalProviderKey,
  type UpdateWorkspaceSettingsInput,
  type UpsertProviderSecretInput,
  type WorkspacePreferences,
  type WorkspaceQuotaConfig,
} from '@yt-studio/shared';
import { BadRequestError, NotFoundError } from '../errors/app-error.js';
import {
  apiKeyRepository,
  type IApiKeyRepository,
} from '../repositories/api-key.repository.js';
import {
  workspaceRepository,
  type IWorkspaceRepository,
} from '../repositories/workspace.repository.js';
import { auditService, type IAuditService } from './audit.service.js';
import {
  tokenEncryptionService,
  type ITokenEncryptionService,
} from './token-encryption.service.js';
import { type WorkspaceAuditContext } from './workspace.service.js';

export interface StoredProviderSecret {
  provider: ExternalProviderKey;
  label: string;
  maskedHint: string;
  encryptedSecret: EncryptedToken;
  updatedAt: string;
}

export interface SanitizedProviderSecret {
  provider: ExternalProviderKey;
  label: string;
  maskedHint: string;
  updatedAt: string;
}

export interface WorkspaceSettingsOverviewResult {
  workspace: {
    id: string;
    name: string;
    slug: string;
    tier: string;
    quotaConfig: WorkspaceQuotaConfig;
  };
  preferences: WorkspacePreferences;
  apiKeys: Record<string, unknown>[];
  providerSecrets: SanitizedProviderSecret[];
}

const DEFAULT_WORKSPACE_PREFERENCES: WorkspacePreferences = {
  defaultLanguage: 'en',
  timezone: 'America/Los_Angeles',
  defaultPrivacyStatus: PrivacyStatus.PRIVATE,
  defaultUploadChunkMb: 8,
  autoGenerateCaptions: true,
  requireHitlApprovalForPublish: true,
  themePreference: 'dark',
};

function serializeKey(doc: { toJSON?: () => unknown }): Record<string, unknown> {
  const json = (typeof doc.toJSON === 'function' ? doc.toJSON() : doc) as Record<
    string,
    unknown
  >;
  const { keyHash: _omit, ...rest } = json;
  return rest;
}

function hashApiKey(plaintext: string): string {
  return crypto.createHash('sha256').update(plaintext, 'utf8').digest('hex');
}

function maskSecret(secretValue: string): string {
  const tail = secretValue.trim().slice(-4);
  return `••••${tail}`;
}

export class SettingsService {
  private readonly workspaces: IWorkspaceRepository;
  private readonly apiKeys: IApiKeyRepository;
  private readonly encryption: ITokenEncryptionService;
  private readonly audit: IAuditService;
  private readonly preferencesByWorkspace = new Map<string, WorkspacePreferences>();
  private readonly providerSecretsByWorkspace = new Map<
    string,
    Map<ExternalProviderKey, StoredProviderSecret>
  >();

  constructor(deps?: {
    workspaceRepo?: IWorkspaceRepository;
    apiKeyRepo?: IApiKeyRepository;
    encryption?: ITokenEncryptionService;
    audit?: IAuditService;
  }) {
    this.workspaces = deps?.workspaceRepo ?? workspaceRepository;
    this.apiKeys = deps?.apiKeyRepo ?? apiKeyRepository;
    this.encryption = deps?.encryption ?? tokenEncryptionService;
    this.audit = deps?.audit ?? auditService;
  }

  public getPreferences(workspaceId: string): WorkspacePreferences {
    return (
      this.preferencesByWorkspace.get(workspaceId) ?? {
        ...DEFAULT_WORKSPACE_PREFERENCES,
      }
    );
  }

  private getProviderSecretsList(workspaceId: string): SanitizedProviderSecret[] {
    const map = this.providerSecretsByWorkspace.get(workspaceId);
    if (!map) return [];
    return Array.from(map.values()).map((entry) => ({
      provider: entry.provider,
      label: entry.label,
      maskedHint: entry.maskedHint,
      updatedAt: entry.updatedAt,
    }));
  }

  public async getSettingsOverview(
    workspaceId: string,
  ): Promise<WorkspaceSettingsOverviewResult> {
    const workspace = await this.workspaces.findById(workspaceId);
    if (!workspace) {
      throw new NotFoundError('Workspace not found');
    }

    const keys = await this.apiKeys.listByWorkspace(workspaceId);

    return {
      workspace: {
        id: String(workspace._id),
        name: workspace.name,
        slug: workspace.slug,
        tier: workspace.tier,
        quotaConfig: workspace.quotaConfig,
      },
      preferences: this.getPreferences(workspaceId),
      apiKeys: keys.map((k) => serializeKey(k)),
      providerSecrets: this.getProviderSecretsList(workspaceId),
    };
  }

  public async updateSettingsAndPreferences(
    workspaceId: string,
    input: UpdateWorkspaceSettingsInput,
    auditContext?: WorkspaceAuditContext,
  ): Promise<WorkspaceSettingsOverviewResult> {
    const existing = await this.workspaces.findById(workspaceId);
    if (!existing) {
      throw new NotFoundError('Workspace not found');
    }

    const nextQuota: WorkspaceQuotaConfig = {
      ...existing.quotaConfig,
      ...(input.quotaConfig ?? {}),
    };

    if (nextQuota.reservedUploadQuota > nextQuota.dailyQuotaLimit) {
      throw new BadRequestError(
        'reservedUploadQuota cannot exceed dailyQuotaLimit',
      );
    }

    const workspacePatch: { name?: string; quotaConfig?: WorkspaceQuotaConfig } = {};
    if (input.workspaceName !== undefined) {
      workspacePatch.name = input.workspaceName.trim();
    }
    if (input.quotaConfig !== undefined) {
      workspacePatch.quotaConfig = nextQuota;
    }

    if (Object.keys(workspacePatch).length > 0) {
      await this.workspaces.updateWorkspace(workspaceId, workspacePatch);
    }

    if (input.preferences !== undefined) {
      const currentPrefs = this.getPreferences(workspaceId);
      this.preferencesByWorkspace.set(workspaceId, {
        ...currentPrefs,
        ...input.preferences,
      });
    }

    await this.audit.recordSafe({
      workspaceId,
      userId: auditContext?.actorUserId,
      action: AuditAction.UPDATE,
      targetType: AuditTarget.SETTINGS,
      targetId: workspaceId,
      ipAddress: auditContext?.ipAddress,
      userAgent: auditContext?.userAgent,
      newState: {
        ...(workspacePatch.name ? { name: workspacePatch.name } : {}),
        ...(input.quotaConfig ? { quotaConfig: nextQuota } : {}),
        ...(input.preferences ? { preferences: input.preferences } : {}),
      },
      metadata: { event: 'WORKSPACE_SETTINGS_UPDATED' },
    });

    return this.getSettingsOverview(workspaceId);
  }

  public async createApiKey(
    workspaceId: string,
    input: CreateApiKeyInput,
    auditContext?: WorkspaceAuditContext,
  ): Promise<{ apiKey: Record<string, unknown>; plaintextKeyOnce: string }> {
    const workspace = await this.workspaces.findById(workspaceId);
    if (!workspace) {
      throw new NotFoundError('Workspace not found');
    }

    const rawToken = crypto.randomBytes(24).toString('base64url');
    const plaintextKeyOnce = `ytk_live_${rawToken}`;
    const keyPrefix = `${plaintextKeyOnce.slice(0, 14)}...`;
    const keyHash = hashApiKey(plaintextKeyOnce);
    const expiresAt = input.expiresInDays
      ? new Date(Date.now() + input.expiresInDays * 86_400_000)
      : undefined;

    const created = await this.apiKeys.createKey({
      workspaceId,
      name: input.name.trim(),
      keyPrefix,
      keyHash,
      scopes: Array.from(new Set(input.scopes)),
      ...(auditContext?.actorUserId ? { createdByUserId: auditContext.actorUserId } : {}),
      ...(expiresAt ? { expiresAt } : {}),
    });

    await this.audit.recordSafe({
      workspaceId,
      userId: auditContext?.actorUserId,
      action: AuditAction.CREATE,
      targetType: AuditTarget.SETTINGS,
      targetId: String(created._id),
      ipAddress: auditContext?.ipAddress,
      userAgent: auditContext?.userAgent,
      newState: {
        name: created.name,
        keyPrefix: created.keyPrefix,
        scopes: created.scopes,
      },
      metadata: { event: 'API_KEY_CREATED' },
    });

    return {
      apiKey: serializeKey(created),
      plaintextKeyOnce,
    };
  }

  public async revokeApiKey(
    workspaceId: string,
    keyId: string,
    auditContext?: WorkspaceAuditContext,
  ): Promise<{ revoked: true; apiKey: Record<string, unknown> }> {
    const revoked = await this.apiKeys.revokeInWorkspace(workspaceId, keyId);
    if (!revoked) {
      throw new NotFoundError('Active API key not found in workspace');
    }

    await this.audit.recordSafe({
      workspaceId,
      userId: auditContext?.actorUserId,
      action: AuditAction.DELETE,
      targetType: AuditTarget.SETTINGS,
      targetId: keyId,
      metadata: {
        event: 'API_KEY_REVOKED',
        keyPrefix: revoked.keyPrefix,
      },
    });

    return { revoked: true, apiKey: serializeKey(revoked) };
  }

  public async upsertProviderSecret(
    workspaceId: string,
    input: UpsertProviderSecretInput,
    auditContext?: WorkspaceAuditContext,
  ): Promise<{ providerSecret: SanitizedProviderSecret }> {
    const workspace = await this.workspaces.findById(workspaceId);
    if (!workspace) {
      throw new NotFoundError('Workspace not found');
    }

    const encryptedSecret = this.encryption.encrypt(
      input.secretValue.trim(),
      `provider-secret:${workspaceId}:${input.provider}`,
    );

    const record: StoredProviderSecret = {
      provider: input.provider,
      label: input.label.trim(),
      maskedHint: maskSecret(input.secretValue),
      encryptedSecret,
      updatedAt: new Date().toISOString(),
    };

    const wsMap =
      this.providerSecretsByWorkspace.get(workspaceId) ??
      new Map<ExternalProviderKey, StoredProviderSecret>();
    wsMap.set(input.provider, record);
    this.providerSecretsByWorkspace.set(workspaceId, wsMap);

    await this.audit.recordSafe({
      workspaceId,
      userId: auditContext?.actorUserId,
      action: AuditAction.UPDATE,
      targetType: AuditTarget.SETTINGS,
      targetId: `${workspaceId}:${input.provider}`,
      newState: {
        provider: record.provider,
        label: record.label,
        maskedHint: record.maskedHint,
      },
      metadata: { event: 'PROVIDER_SECRET_CONFIGURED' },
    });

    return {
      providerSecret: {
        provider: record.provider,
        label: record.label,
        maskedHint: record.maskedHint,
        updatedAt: record.updatedAt,
      },
    };
  }

  public async removeProviderSecret(
    workspaceId: string,
    provider: ExternalProviderKey,
    auditContext?: WorkspaceAuditContext,
  ): Promise<{ deleted: true; provider: ExternalProviderKey }> {
    const wsMap = this.providerSecretsByWorkspace.get(workspaceId);
    if (!wsMap || !wsMap.has(provider)) {
      throw new NotFoundError('Configured provider secret not found');
    }

    wsMap.delete(provider);

    await this.audit.recordSafe({
      workspaceId,
      userId: auditContext?.actorUserId,
      action: AuditAction.DELETE,
      targetType: AuditTarget.SETTINGS,
      targetId: `${workspaceId}:${provider}`,
      metadata: { event: 'PROVIDER_SECRET_REMOVED', provider },
    });

    return { deleted: true, provider };
  }
}

export const settingsService = new SettingsService();
