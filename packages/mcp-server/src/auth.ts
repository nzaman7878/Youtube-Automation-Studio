import crypto from 'node:crypto';
import {
  hasMinimumRole,
  UserRole,
  type WorkspaceKeyScope,
} from '@yt-studio/shared';

export interface MCPAuthContext {
  keyId: string;
  keyPrefix: string;
  workspaceId: string;
  role: UserRole;
  scopes: readonly WorkspaceKeyScope[];
  actorUserId?: string;
  expiresAt?: Date;
}

export type MCPAuthErrorCode =
  | 'MISSING_KEY'
  | 'INVALID_KEY'
  | 'REVOKED_KEY'
  | 'EXPIRED_KEY'
  | 'FORBIDDEN';

export type MCPAuthResult =
  | { authenticated: true; context: MCPAuthContext }
  | { authenticated: false; code: MCPAuthErrorCode; message: string };

export interface MCPApiKeyVerifier {
  verifyApiKey(plaintextKey: string): Promise<MCPAuthResult>;
}

export interface StoredMCPKeyRecord {
  keyId: string;
  keyPrefix: string;
  keyHash: string;
  workspaceId: string;
  role: UserRole;
  scopes: readonly WorkspaceKeyScope[];
  actorUserId?: string;
  expiresAt?: Date;
  revokedAt?: Date;
}

export function hashMCPApiKey(plaintextKey: string): string {
  return crypto.createHash('sha256').update(plaintextKey, 'utf8').digest('hex');
}

function timingSafeHexEquals(aHex: string, bHex: string): boolean {
  const aBuf = Buffer.from(aHex, 'utf8');
  const bBuf = Buffer.from(bHex, 'utf8');
  if (aBuf.length !== bBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(aBuf, bBuf);
}

/**
 * Extracts a raw API key (`ytk_live_...` or bearer token) from request headers,
 * MCP `_meta`, or environment fallback.
 */
export function extractApiKey(sources: {
  apiKey?: string;
  authorization?: string;
  envApiKey?: string;
}): string | undefined {
  if (typeof sources.apiKey === 'string' && sources.apiKey.trim().length > 0) {
    return sources.apiKey.trim();
  }
  if (typeof sources.authorization === 'string') {
    const trimmed = sources.authorization.trim();
    if (trimmed.toLowerCase().startsWith('bearer ')) {
      const token = trimmed.slice(7).trim();
      if (token.length > 0) return token;
    } else if (trimmed.length > 0) {
      return trimmed;
    }
  }
  if (typeof sources.envApiKey === 'string' && sources.envApiKey.trim().length > 0) {
    return sources.envApiKey.trim();
  }
  return undefined;
}

/**
 * Verifies workspace API keys using SHA-256 constant-time hash comparison,
 * enforcing revocation and expiration timestamps.
 */
export class InMemoryMCPKeyStore implements MCPApiKeyVerifier {
  private readonly records: StoredMCPKeyRecord[] = [];
  private readonly nowProvider: () => Date;

  constructor(nowProvider: () => Date = () => new Date()) {
    this.nowProvider = nowProvider;
  }

  public registerPlaintextKey(params: {
    keyId: string;
    plaintextKey: string;
    workspaceId: string;
    role: UserRole;
    scopes: readonly WorkspaceKeyScope[];
    actorUserId?: string;
    expiresAt?: Date;
    revokedAt?: Date;
  }): StoredMCPKeyRecord {
    const record: StoredMCPKeyRecord = {
      keyId: params.keyId,
      keyPrefix: `${params.plaintextKey.slice(0, 14)}...`,
      keyHash: hashMCPApiKey(params.plaintextKey),
      workspaceId: params.workspaceId,
      role: params.role,
      scopes: [...params.scopes],
      ...(params.actorUserId ? { actorUserId: params.actorUserId } : {}),
      ...(params.expiresAt ? { expiresAt: params.expiresAt } : {}),
      ...(params.revokedAt ? { revokedAt: params.revokedAt } : {}),
    };
    this.records.push(record);
    return record;
  }

  public revokeKey(keyId: string): boolean {
    const found = this.records.find((r) => r.keyId === keyId);
    if (!found) return false;
    found.revokedAt = this.nowProvider();
    return true;
  }

  public async verifyApiKey(plaintextKey: string): Promise<MCPAuthResult> {
    const trimmed = plaintextKey.trim();
    if (!trimmed) {
      return {
        authenticated: false,
        code: 'MISSING_KEY',
        message: 'Workspace API key is required for MCP access',
      };
    }

    const incomingHash = hashMCPApiKey(trimmed);
    const matched = this.records.find((r) =>
      timingSafeHexEquals(r.keyHash, incomingHash),
    );
    if (!matched) {
      return {
        authenticated: false,
        code: 'INVALID_KEY',
        message: 'Invalid or unrecognized MCP workspace API key',
      };
    }

    if (matched.revokedAt) {
      return {
        authenticated: false,
        code: 'REVOKED_KEY',
        message: 'Workspace API key has been revoked',
      };
    }

    if (matched.expiresAt && matched.expiresAt.getTime() <= this.nowProvider().getTime()) {
      return {
        authenticated: false,
        code: 'EXPIRED_KEY',
        message: 'Workspace API key has expired',
      };
    }

    return {
      authenticated: true,
      context: {
        keyId: matched.keyId,
        keyPrefix: matched.keyPrefix,
        workspaceId: matched.workspaceId,
        role: matched.role,
        scopes: matched.scopes,
        ...(matched.actorUserId ? { actorUserId: matched.actorUserId } : {}),
        ...(matched.expiresAt ? { expiresAt: matched.expiresAt } : {}),
      },
    };
  }
}

export interface RemoteHttpMCPKeyVerifierOptions {
  apiBaseUrl: string;
  fetchImpl?: typeof fetch;
}

/**
 * Verifies workspace API keys remotely against the `@yt-studio/api` backend.
 */
export class RemoteHttpMCPKeyVerifier implements MCPApiKeyVerifier {
  private readonly apiBaseUrl: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: RemoteHttpMCPKeyVerifierOptions) {
    this.apiBaseUrl = options.apiBaseUrl.replace(/\/+$/, '');
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  public async verifyApiKey(plaintextKey: string): Promise<MCPAuthResult> {
    const trimmed = plaintextKey.trim();
    if (!trimmed) {
      return {
        authenticated: false,
        code: 'MISSING_KEY',
        message: 'Workspace API key is required',
      };
    }

    try {
      const response = await this.fetchImpl(
        `${this.apiBaseUrl}/api/v1/mcp/auth/verify`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${trimmed}`,
          },
          body: JSON.stringify({}),
        },
      );

      if (response.status === 401) {
        return {
          authenticated: false,
          code: 'INVALID_KEY',
          message: 'API backend rejected workspace API key',
        };
      }
      if (!response.ok) {
        return {
          authenticated: false,
          code: 'INVALID_KEY',
          message: `API backend returned status ${response.status}`,
        };
      }

      const body = (await response.json()) as {
        data?: {
          keyId: string;
          keyPrefix: string;
          workspaceId: string;
          role: UserRole;
          scopes: WorkspaceKeyScope[];
          actorUserId?: string;
        };
      };

      if (!body.data?.workspaceId) {
        return {
          authenticated: false,
          code: 'INVALID_KEY',
          message: 'Malformed auth verification response from backend',
        };
      }

      return {
        authenticated: true,
        context: {
          keyId: body.data.keyId,
          keyPrefix: body.data.keyPrefix,
          workspaceId: body.data.workspaceId,
          role: body.data.role,
          scopes: body.data.scopes,
          ...(body.data.actorUserId ? { actorUserId: body.data.actorUserId } : {}),
        },
      };
    } catch {
      return {
        authenticated: false,
        code: 'INVALID_KEY',
        message: 'Unable to reach YT Studio API auth verification endpoint',
      };
    }
  }
}

export interface ToolAuthorizationRequirements {
  requiredScopes: readonly WorkspaceKeyScope[];
  minimumRole?: UserRole;
}

export function authorizeMCPTool(
  auth: MCPAuthContext,
  requirements: ToolAuthorizationRequirements,
): { authorized: true } | { authorized: false; reason: string } {
  const minRole = requirements.minimumRole ?? UserRole.VIEWER;
  if (!hasMinimumRole(auth.role, minRole)) {
    return {
      authorized: false,
      reason: `Role ${auth.role} lacks minimum required role ${minRole}`,
    };
  }

  const missingScopes = requirements.requiredScopes.filter(
    (scope) => !auth.scopes.includes(scope),
  );
  if (missingScopes.length > 0) {
    return {
      authorized: false,
      reason: `API key missing required scope(s): ${missingScopes.join(', ')}`,
    };
  }

  return { authorized: true };
}
