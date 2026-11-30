import { AuditAction, AuditTarget } from '@yt-studio/shared';
import {
  BadRequestError,
  NotFoundError,
  OAuthTokenRevokedError,
} from '../errors/app-error.js';
import { logger } from '../logger/index.js';
import {
  channelRepository,
  type IChannelRepository,
} from '../repositories/channel.repository.js';
import { auditService, type IAuditService } from './audit.service.js';
import {
  googleOAuthClient,
  resolveGoogleOAuthClientConfig,
  type IGoogleOAuthClient,
} from './google-oauth.client.js';
import {
  tokenEncryptionService,
  type ITokenEncryptionService,
} from './token-encryption.service.js';
import { type OAuthClientSettings } from './youtube-oauth.service.js';
import { type WorkspaceAuditContext } from './workspace.service.js';

const DEFAULT_EXPIRY_BUFFER_MS = 5 * 60 * 1000;

export interface AccessTokenResolution {
  accessToken: string;
  expiresAt: Date;
  refreshed: boolean;
}

export interface RevokeChannelTokensResult {
  upstreamRevoked: boolean;
}

export interface IChannelTokenService {
  getValidAccessToken(
    workspaceId: string,
    channelId: string,
    options?: {
      forceRefresh?: boolean;
      expiryBufferMs?: number;
      nowMs?: number;
      auditMeta?: WorkspaceAuditContext;
    },
  ): Promise<AccessTokenResolution>;
  handleUpstreamAuthFailure(
    workspaceId: string,
    channelId: string,
    reason?: string,
    auditMeta?: WorkspaceAuditContext,
  ): Promise<never>;
  revokeChannelTokens(workspaceId: string, channelId: string): Promise<RevokeChannelTokensResult>;
}

/**
 * Manages decrypted access token retrieval, proactive single-flight OAuth token refresh,
 * upstream `invalid_grant` revocation detection, and Google token revocation on disconnect.
 */
export class ChannelTokenService implements IChannelTokenService {
  private readonly channelRepo: IChannelRepository;
  private readonly oauthClient: IGoogleOAuthClient;
  private readonly encryption: ITokenEncryptionService;
  private readonly audit: IAuditService;
  private readonly oauthSettingsProvider: () => OAuthClientSettings;
  private readonly inFlightRefreshes = new Map<string, Promise<AccessTokenResolution>>();

  constructor(
    channelRepo: IChannelRepository = channelRepository,
    oauthClient: IGoogleOAuthClient = googleOAuthClient,
    encryption: ITokenEncryptionService = tokenEncryptionService,
    audit: IAuditService = auditService,
    oauthSettings?: OAuthClientSettings,
  ) {
    this.channelRepo = channelRepo;
    this.oauthClient = oauthClient;
    this.encryption = encryption;
    this.audit = audit;
    this.oauthSettingsProvider = oauthSettings
      ? () => oauthSettings
      : resolveGoogleOAuthClientConfig;
  }

  private requireClientCredentials(): { clientId: string; clientSecret: string } {
    const settings = this.oauthSettingsProvider();
    if (!settings.clientId || !settings.clientSecret) {
      throw new BadRequestError(
        'Google OAuth credentials (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET) are not configured',
        { code: 'GOOGLE_OAUTH_NOT_CONFIGURED' },
      );
    }
    return {
      clientId: settings.clientId,
      clientSecret: settings.clientSecret,
    };
  }

  public async getValidAccessToken(
    workspaceId: string,
    channelId: string,
    options: {
      forceRefresh?: boolean;
      expiryBufferMs?: number;
      nowMs?: number;
      auditMeta?: WorkspaceAuditContext;
    } = {},
  ): Promise<AccessTokenResolution> {
    const channel = await this.channelRepo.findByIdInWorkspaceWithCredentials(
      workspaceId,
      channelId,
    );
    if (!channel) {
      throw new NotFoundError('Channel not found in this workspace');
    }

    const nowMs = options.nowMs ?? Date.now();
    const bufferMs = options.expiryBufferMs ?? DEFAULT_EXPIRY_BUFFER_MS;
    const expiresAtMs = new Date(channel.credentials.tokenExpiresAt).getTime();
    const aadContext = `ws:${workspaceId}:ch:${channel.youtubeChannelId}`;

    if (!options.forceRefresh && channel.isActive && expiresAtMs - nowMs > bufferMs) {
      const accessToken = this.encryption.decrypt(
        channel.credentials.accessTokenEncrypted,
        `${aadContext}:access`,
      );
      return {
        accessToken,
        expiresAt: new Date(expiresAtMs),
        refreshed: false,
      };
    }

    const lockKey = `${workspaceId}:${channelId}`;
    const existingRefresh = this.inFlightRefreshes.get(lockKey);
    if (existingRefresh) {
      return existingRefresh;
    }

    const refreshPromise = this.performRefresh(
      workspaceId,
      channelId,
      channel.youtubeChannelId,
      nowMs,
      options.auditMeta,
    ).finally(() => {
      this.inFlightRefreshes.delete(lockKey);
    });

    this.inFlightRefreshes.set(lockKey, refreshPromise);
    return refreshPromise;
  }

  private async performRefresh(
    workspaceId: string,
    channelId: string,
    youtubeChannelId: string,
    nowMs: number,
    auditMeta: WorkspaceAuditContext = {},
  ): Promise<AccessTokenResolution> {
    const channel = await this.channelRepo.findByIdInWorkspaceWithCredentials(
      workspaceId,
      channelId,
    );
    if (!channel) {
      throw new NotFoundError('Channel not found in this workspace');
    }

    const aadContext = `ws:${workspaceId}:ch:${youtubeChannelId}`;
    const refreshToken = this.encryption.decrypt(
      channel.credentials.refreshTokenEncrypted,
      `${aadContext}:refresh`,
    );
    const { clientId, clientSecret } = this.requireClientCredentials();

    try {
      const refreshed = await this.oauthClient.refreshAccessToken({
        refreshToken,
        clientId,
        clientSecret,
      });

      const nextAccessEncrypted = this.encryption.encrypt(
        refreshed.accessToken,
        `${aadContext}:access`,
      );
      const nextRefreshEncrypted = refreshed.refreshToken
        ? this.encryption.encrypt(refreshed.refreshToken, `${aadContext}:refresh`)
        : channel.credentials.refreshTokenEncrypted;

      const nextExpiresAt = new Date(nowMs + refreshed.expiresInSeconds * 1000);

      await this.channelRepo.updateChannelCredentials(
        workspaceId,
        channelId,
        {
          accessTokenEncrypted: nextAccessEncrypted,
          refreshTokenEncrypted: nextRefreshEncrypted,
          tokenExpiresAt: nextExpiresAt,
          scopes: refreshed.scopes.length > 0 ? refreshed.scopes : channel.credentials.scopes,
        },
        'IDLE',
      );

      await this.audit.recordSafe({
        workspaceId,
        userId: auditMeta.actorUserId,
        action: AuditAction.UPDATE,
        targetType: AuditTarget.CHANNEL,
        targetId: youtubeChannelId,
        ipAddress: auditMeta.ipAddress,
        userAgent: auditMeta.userAgent,
        metadata: {
          event: 'OAUTH_TOKEN_REFRESHED',
          channelId,
          expiresAt: nextExpiresAt.toISOString(),
        },
      });

      return {
        accessToken: refreshed.accessToken,
        expiresAt: nextExpiresAt,
        refreshed: true,
      };
    } catch (err) {
      if (err instanceof OAuthTokenRevokedError) {
        return this.handleUpstreamAuthFailure(
          workspaceId,
          channelId,
          err.message,
          auditMeta,
        );
      }
      throw err;
    }
  }

  public async handleUpstreamAuthFailure(
    workspaceId: string,
    channelId: string,
    reason = 'Upstream OAuth grant revoked',
    auditMeta: WorkspaceAuditContext = {},
  ): Promise<never> {
    const channel = await this.channelRepo.markChannelAuthError(workspaceId, channelId, false);
    const targetId = channel?.youtubeChannelId ?? channelId;

    logger.warn(
      { workspaceId, channelId, youtubeChannelId: targetId },
      'YouTube channel OAuth authorization revoked or expired; channel marked ERROR/inactive',
    );

    await this.audit.recordSafe({
      workspaceId,
      userId: auditMeta.actorUserId,
      action: AuditAction.DISCONNECT,
      targetType: AuditTarget.CHANNEL,
      targetId,
      ipAddress: auditMeta.ipAddress,
      userAgent: auditMeta.userAgent,
      metadata: {
        event: 'OAUTH_TOKEN_REVOKED',
        channelId,
        reason,
      },
    });

    throw new OAuthTokenRevokedError(reason, { channelId, youtubeChannelId: targetId });
  }

  public async revokeChannelTokens(
    workspaceId: string,
    channelId: string,
  ): Promise<RevokeChannelTokensResult> {
    const channel = await this.channelRepo.findByIdInWorkspaceWithCredentials(
      workspaceId,
      channelId,
    );
    if (!channel) {
      return { upstreamRevoked: false };
    }

    const aadContext = `ws:${workspaceId}:ch:${channel.youtubeChannelId}`;
    try {
      const refreshToken = this.encryption.decrypt(
        channel.credentials.refreshTokenEncrypted,
        `${aadContext}:refresh`,
      );
      const res = await this.oauthClient.revokeToken(refreshToken);
      return { upstreamRevoked: res.revoked };
    } catch (err) {
      logger.warn(
        { err, workspaceId, channelId },
        'Upstream Google OAuth revocation failed; proceeding with local channel disconnect',
      );
      return { upstreamRevoked: false };
    }
  }
}

export const channelTokenService = new ChannelTokenService();
