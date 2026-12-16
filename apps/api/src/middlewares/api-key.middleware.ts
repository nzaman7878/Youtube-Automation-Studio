import crypto from 'node:crypto';
import { type NextFunction, type Request, type Response } from 'express';
import { UserRole, type WorkspaceKeyScope } from '@yt-studio/shared';
import { ForbiddenError, NotFoundError, UnauthorizedError } from '../errors/app-error.js';
import {
  apiKeyRepository,
  type IApiKeyRepository,
} from '../repositories/api-key.repository.js';
import {
  workspaceRepository,
  type IWorkspaceRepository,
} from '../repositories/workspace.repository.js';
import { type AuthenticatedRequest } from './auth.middleware.js';

export interface ApiKeyContext {
  keyId: string;
  keyPrefix: string;
  workspaceId: string;
  role: UserRole;
  scopes: WorkspaceKeyScope[];
  actorUserId?: string;
}

export interface ApiKeyAuthenticatedRequest extends AuthenticatedRequest {
  apiKeyContext?: ApiKeyContext;
}

export function hashApiKeyToken(plaintextKey: string): string {
  return crypto.createHash('sha256').update(plaintextKey, 'utf8').digest('hex');
}

export function extractRawApiKey(req: Request): string | undefined {
  const headerApiKey = req.headers['x-api-key'];
  if (typeof headerApiKey === 'string' && headerApiKey.trim().length > 0) {
    return headerApiKey.trim();
  }

  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string') {
    const trimmed = authHeader.trim();
    if (trimmed.toLowerCase().startsWith('bearer ')) {
      const token = trimmed.slice(7).trim();
      if (token.length > 0) {
        return token;
      }
    }
  }
  return undefined;
}

export function createAuthenticateApiKey(deps?: {
  apiKeyRepo?: IApiKeyRepository;
  workspaceRepo?: IWorkspaceRepository;
  nowProvider?: () => Date;
}) {
  const apiKeyRepo = deps?.apiKeyRepo ?? apiKeyRepository;
  const workspaceRepo = deps?.workspaceRepo ?? workspaceRepository;
  const nowProvider = deps?.nowProvider ?? (() => new Date());

  return async (
    req: Request,
    _res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const rawKey = extractRawApiKey(req);
      if (!rawKey) {
        throw new UnauthorizedError(
          'Missing workspace API key (pass x-api-key or Authorization: Bearer ytk_live_...)',
        );
      }

      const keyHash = hashApiKeyToken(rawKey);
      const keyDoc = await apiKeyRepo.findActiveByHash(keyHash);
      if (!keyDoc || keyDoc.revokedAt) {
        throw new UnauthorizedError('Invalid or revoked workspace API key');
      }

      if (
        keyDoc.expiresAt &&
        keyDoc.expiresAt.getTime() <= nowProvider().getTime()
      ) {
        throw new UnauthorizedError('Workspace API key has expired');
      }

      const headerWorkspaceId = req.headers['x-workspace-id'];
      if (
        typeof headerWorkspaceId === 'string' &&
        headerWorkspaceId.trim().length > 0 &&
        headerWorkspaceId.trim() !== keyDoc.workspaceId
      ) {
        throw new ForbiddenError(
          'API key is not authorized for the requested workspace',
        );
      }

      const workspace = await workspaceRepo.findById(keyDoc.workspaceId);
      if (!workspace) {
        throw new NotFoundError('Workspace for API key not found');
      }

      let effectiveRole = UserRole.EDITOR;
      if (keyDoc.createdByUserId) {
        const member = workspace.members.find(
          (m) => m.userId === keyDoc.createdByUserId,
        );
        if (!member) {
          throw new ForbiddenError(
            'API key creator is no longer an active member of this workspace',
          );
        }
        effectiveRole = member.role;
      }

      const keyId = String(keyDoc._id);
      if (apiKeyRepo.touchLastUsed) {
        await apiKeyRepo.touchLastUsed(keyId);
      }

      const apiReq = req as ApiKeyAuthenticatedRequest;
      apiReq.apiKeyContext = {
        keyId,
        keyPrefix: keyDoc.keyPrefix,
        workspaceId: keyDoc.workspaceId,
        role: effectiveRole,
        scopes: [...keyDoc.scopes],
        ...(keyDoc.createdByUserId ? { actorUserId: keyDoc.createdByUserId } : {}),
      };
      apiReq.workspaceContext = {
        workspaceId: keyDoc.workspaceId,
        role: effectiveRole,
      };
      apiReq.authUser = {
        id: keyDoc.createdByUserId ?? `api-key:${keyId}`,
        email: 'api-key@ytstudio.local',
        role: effectiveRole,
      };

      next();
    } catch (err) {
      next(err);
    }
  };
}

export const authenticateApiKey = createAuthenticateApiKey();

export function requireApiKeyScope(...requiredScopes: WorkspaceKeyScope[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const apiReq = req as ApiKeyAuthenticatedRequest;
    if (!apiReq.apiKeyContext) {
      next(new UnauthorizedError('API key authentication required'));
      return;
    }

    const missing = requiredScopes.filter(
      (scope) => !apiReq.apiKeyContext?.scopes.includes(scope),
    );
    if (missing.length > 0) {
      next(
        new ForbiddenError(
          `API key missing required scope(s): ${missing.join(', ')}`,
        ),
      );
      return;
    }

    next();
  };
}

export function requireAnyApiKeyScope(...allowedScopes: WorkspaceKeyScope[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const apiReq = req as ApiKeyAuthenticatedRequest;
    if (!apiReq.apiKeyContext) {
      next(new UnauthorizedError('API key authentication required'));
      return;
    }

    const granted = allowedScopes.some((scope) =>
      apiReq.apiKeyContext?.scopes.includes(scope),
    );
    if (!granted) {
      next(
        new ForbiddenError(
          `API key requires at least one scope from: ${allowedScopes.join(', ')}`,
        ),
      );
      return;
    }

    next();
  };
}
