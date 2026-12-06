import crypto from 'node:crypto';
import {
  AuditAction,
  AuditTarget,
  type CreateN8nCredentialRequestInput,
  type ListN8nCredentialsQueryInput,
} from '@yt-studio/shared';
import { YT_STUDIO_N8N_CUSTOM_EXTENSION_MANIFEST } from '@yt-studio/n8n-nodes';
import {
  BadRequestError,
  ConflictError,
  N8nApiError,
  NotFoundError,
} from '../errors/app-error.js';
import { config } from '../config.js';
import { type IN8nCredentialDocument } from '../models/n8n-credential.model.js';
import {
  n8nCredentialRepository,
  type IN8nCredentialRepository,
} from '../repositories/n8n-credential.repository.js';
import { auditService, type IAuditService } from './audit.service.js';
import { n8nClientService, type N8nClientService } from './n8n-client.service.js';
import {
  tokenEncryptionService,
  type ITokenEncryptionService,
} from './token-encryption.service.js';
import { type WorkspaceAuditContext } from './workspace.service.js';

export type SerializedN8nCredential = Record<string, unknown>;

interface UpstreamN8nCredentialDto {
  id: string;
  name: string;
  type: string;
}

function serializeCredential(doc: IN8nCredentialDocument): SerializedN8nCredential {
  return (typeof doc.toJSON === 'function' ? doc.toJSON() : doc) as SerializedN8nCredential;
}

function buildKeyFingerprint(secretMaterial: string): string {
  const hash = crypto
    .createHash('sha256')
    .update(secretMaterial, 'utf8')
    .digest('hex')
    .slice(0, 8);
  return `sha256:${hash}`;
}

/**
 * Exposes YT Studio custom n8n node/credential catalogs and manages AES-256-GCM encrypted,
 * workspace-isolated credential provisioning to the self-hosted n8n instance.
 */
export class N8nCredentialService {
  private readonly credRepo: IN8nCredentialRepository;
  private readonly client: N8nClientService;
  private readonly encryption: ITokenEncryptionService;
  private readonly audit: IAuditService;

  constructor(deps?: {
    credRepo?: IN8nCredentialRepository;
    client?: N8nClientService;
    encryption?: ITokenEncryptionService;
    audit?: IAuditService;
  }) {
    this.credRepo = deps?.credRepo ?? n8nCredentialRepository;
    this.client = deps?.client ?? n8nClientService;
    this.encryption = deps?.encryption ?? tokenEncryptionService;
    this.audit = deps?.audit ?? auditService;
  }

  public getPlatformExtensionManifest() {
    return {
      packageName: YT_STUDIO_N8N_CUSTOM_EXTENSION_MANIFEST.packageName,
      n8nNodesApiVersion: YT_STUDIO_N8N_CUSTOM_EXTENSION_MANIFEST.n8nNodesApiVersion,
      containerMountPath: YT_STUDIO_N8N_CUSTOM_EXTENSION_MANIFEST.containerMountPath,
      credentials: YT_STUDIO_N8N_CUSTOM_EXTENSION_MANIFEST.credentials.map((c) => ({
        name: c.name,
        displayName: c.displayName,
        properties: c.properties.map((p) => ({
          name: p.name,
          displayName: p.displayName,
          type: p.type,
          required: Boolean(p.required),
        })),
      })),
      nodes: YT_STUDIO_N8N_CUSTOM_EXTENSION_MANIFEST.nodes.map((n) => ({
        name: n.description.name,
        displayName: n.description.displayName,
        group: n.description.group,
        version: n8nNodeVersion(n.description.version),
        description: n.description.description,
        credentials: n.description.credentials ?? [],
      })),
    };
  }

  public async provisionCredential(
    workspaceId: string,
    input: CreateN8nCredentialRequestInput,
    auditContext?: WorkspaceAuditContext,
  ): Promise<SerializedN8nCredential> {
    const existing = await this.credRepo.findByNameInWorkspace(workspaceId, input.name);
    if (existing) {
      throw new ConflictError(`n8n credential '${input.name}' already exists in workspace`);
    }

    let credentialPayload: Record<string, unknown>;
    let fingerprintSource: string;

    if (input.type === 'ytStudioApi') {
      const accessToken = input.accessToken?.trim();
      if (!accessToken) {
        throw new BadRequestError(
          'accessToken is required when provisioning ytStudioApi credentials',
        );
      }
      const baseUrl =
        input.baseUrl?.trim() ||
        `http://host.docker.internal:${config.PORT}`;
      credentialPayload = {
        baseUrl,
        workspaceId,
        accessToken,
        ...(input.includeWebhookSecret
          ? { webhookSecret: this.client.getWebhookSecret() }
          : {}),
      };
      fingerprintSource = `${workspaceId}:${accessToken}`;
    } else {
      credentialPayload = { ...input.data };
      if (Object.keys(credentialPayload).length === 0) {
        throw new BadRequestError(
          `data payload is required when provisioning '${input.type}' credentials`,
        );
      }
      fingerprintSource = JSON.stringify(credentialPayload);
    }

    const encryptedPayload = this.encryption.encrypt(
      JSON.stringify(credentialPayload),
      workspaceId,
    );
    const keyFingerprint = buildKeyFingerprint(fingerprintSource);

    const upstream = await this.client.request<UpstreamN8nCredentialDto>(
      '/api/v1/credentials',
      {
        method: 'POST',
        requireApiKey: true,
        body: {
          name: `${input.name} [${workspaceId.slice(0, 8)}]`,
          type: input.type,
          data: credentialPayload,
        },
      },
    );

    if (!upstream.ok || !upstream.data?.id) {
      throw new N8nApiError(
        `Failed to provision credential in n8n: ${upstream.errorText ?? `HTTP ${upstream.status}`}`,
        502,
      );
    }

    const saved = await this.credRepo.createCredential({
      workspaceId,
      name: input.name,
      credentialType: input.type,
      n8nCredentialId: String(upstream.data.id),
      encryptedPayload,
      keyFingerprint,
      createdByUserId: auditContext?.actorUserId,
      lastSyncedAt: new Date(),
    });

    await this.audit.recordSafe({
      workspaceId,
      userId: auditContext?.actorUserId,
      action: AuditAction.CREATE,
      targetType: AuditTarget.SETTINGS,
      targetId: String(saved._id),
      ipAddress: auditContext?.ipAddress,
      userAgent: auditContext?.userAgent,
      newState: {
        name: saved.name,
        credentialType: saved.credentialType,
        n8nCredentialId: saved.n8nCredentialId,
        keyFingerprint,
      },
      metadata: { event: 'N8N_CREDENTIAL_PROVISIONED' },
    });

    return serializeCredential(saved);
  }

  public async listCredentials(
    workspaceId: string,
    query: Partial<ListN8nCredentialsQueryInput> = {},
  ): Promise<{
    credentials: SerializedN8nCredential[];
    pagination: { total: number; page: number; limit: number; totalPages: number };
  }> {
    const page = await this.credRepo.listByWorkspace(workspaceId, query);
    return {
      credentials: page.data.map(serializeCredential),
      pagination: {
        total: page.total,
        page: page.page,
        limit: page.limit,
        totalPages: page.totalPages,
      },
    };
  }

  public async deleteCredential(
    workspaceId: string,
    credentialId: string,
    auditContext?: WorkspaceAuditContext,
  ): Promise<{ id: string; n8nCredentialId: string; deleted: boolean }> {
    const existing = await this.credRepo.findByIdInWorkspace(workspaceId, credentialId);
    if (!existing) {
      throw new NotFoundError('n8n credential not found in workspace');
    }

    const delRes = await this.client.request(
      `/api/v1/credentials/${encodeURIComponent(existing.n8nCredentialId)}`,
      { method: 'DELETE', requireApiKey: true },
    );

    if (!delRes.ok && delRes.status !== 404) {
      throw new N8nApiError(
        `Failed to delete credential in n8n: ${delRes.errorText ?? `HTTP ${delRes.status}`}`,
        502,
      );
    }

    await this.credRepo.softDeleteInWorkspace(workspaceId, credentialId);

    await this.audit.recordSafe({
      workspaceId,
      userId: auditContext?.actorUserId,
      action: AuditAction.DELETE,
      targetType: AuditTarget.SETTINGS,
      targetId: credentialId,
      ipAddress: auditContext?.ipAddress,
      userAgent: auditContext?.userAgent,
      previousState: {
        name: existing.name,
        credentialType: existing.credentialType,
      },
      metadata: { event: 'N8N_CREDENTIAL_DELETED' },
    });

    return {
      id: credentialId,
      n8nCredentialId: existing.n8nCredentialId,
      deleted: true,
    };
  }
}

function n8nNodeVersion(v: number): number {
  return v;
}

export const n8nCredentialService = new N8nCredentialService();
