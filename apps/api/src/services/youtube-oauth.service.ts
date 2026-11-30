import crypto from 'node:crypto';
import mongoose from 'mongoose';
import {
  AuditAction,
  AuditTarget,
  YOUTUBE_OAUTH_SCOPES,
  getWorkspaceChannelLimit,
} from '@yt-studio/shared';
import { config } from '../config.js';
import { BadRequestError, ForbiddenError, NotFoundError } from '../errors/app-error.js';
import {
  channelRepository,
  type IChannelRepository,
} from '../repositories/channel.repository.js';
import {
  WorkspaceRepository,
  workspaceRepository,
  type IWorkspaceRepository,
} from '../repositories/workspace.repository.js';
import { auditService, type IAuditService } from './audit.service.js';
import {
  googleOAuthClient,
  resolveGoogleOAuthClientConfig,
  type IGoogleOAuthClient,
} from './google-oauth.client.js';
import {
  getDefaultRateLimitStore,
  type IRateLimitStore,
} from './rate-limit-store.js';
import {
  tokenEncryptionService,
  type ITokenEncryptionService,
} from './token-encryption.service.js';
import { logger } from '../logger/index.js';

const STATE_TTL_MS = 10 * 60 * 1000;

export interface OAuthClientSettings {
  clientId?: string;
  clientSecret?: string;
  redirectUri: string;
}

interface SignedStatePayload {
  workspaceId: string;
  userId: string;
  redirectUri: string;
  nonce: string;
  iat: number;
  exp: number;
}

export interface InitiateConnectResult {
  authorizationUrl: string;
  state: string;
  expiresAt: string;
  scopes: readonly string[];
}

export interface ConnectCallbackInput {
  code?: string;
  state?: string;
  error?: string;
  errorDescription?: string;
  expectedWorkspaceId?: string;
  expectedUserId?: string;
  ipAddress?: string;
  userAgent?: string;
}

export function getCurrentPacificDateString(now: Date = new Date()): string {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Los_Angeles',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return formatter.format(now);
}

/**
 * Orchestrates YouTube OAuth 2.0 connection URL generation, anti-CSRF state verification,
 * authorization code exchange, encrypted credential vault persistence, and audit logging.
 */
export class YouTubeOAuthService {
  private readonly channelRepo: IChannelRepository;
  private readonly oauthClient: IGoogleOAuthClient;
  private readonly encryption: ITokenEncryptionService;
  private readonly audit: IAuditService;
  private readonly storeProvider: () => IRateLimitStore;
  private readonly stateSecret: string;
  private readonly oauthSettingsProvider: () => OAuthClientSettings;
  private readonly workspaceRepo: IWorkspaceRepository;

  constructor(
    channelRepo: IChannelRepository = channelRepository,
    oauthClient: IGoogleOAuthClient = googleOAuthClient,
    encryption: ITokenEncryptionService = tokenEncryptionService,
    audit: IAuditService = auditService,
    storeOrProvider: IRateLimitStore | (() => IRateLimitStore) = getDefaultRateLimitStore,
    stateSecret: string = config.JWT_ACCESS_SECRET,
    oauthSettings?: OAuthClientSettings,
    workspaceRepo: IWorkspaceRepository = workspaceRepository,
  ) {
    this.channelRepo = channelRepo;
    this.oauthClient = oauthClient;
    this.encryption = encryption;
    this.audit = audit;
    this.storeProvider =
      typeof storeOrProvider === 'function' ? storeOrProvider : () => storeOrProvider;
    this.stateSecret = stateSecret;
    this.oauthSettingsProvider = oauthSettings
      ? () => oauthSettings
      : resolveGoogleOAuthClientConfig;
    this.workspaceRepo = workspaceRepo;
  }

  private requireOAuthSettings(): { clientId: string; clientSecret: string; redirectUri: string } {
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
      redirectUri: settings.redirectUri,
    };
  }

  private signState(payload: SignedStatePayload): string {
    const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    const signature = crypto
      .createHmac('sha256', this.stateSecret)
      .update(encodedPayload)
      .digest('base64url');
    return `${encodedPayload}.${signature}`;
  }

  private verifyState(stateToken: string, now: number = Date.now()): SignedStatePayload {
    const parts = stateToken.split('.');
    if (parts.length !== 2 || !parts[0] || !parts[1]) {
      throw new BadRequestError('Invalid OAuth state parameter');
    }

    const [encodedPayload, providedSig] = parts;
    const expectedSig = crypto
      .createHmac('sha256', this.stateSecret)
      .update(encodedPayload)
      .digest('base64url');

    const providedBuf = Buffer.from(providedSig, 'utf8');
    const expectedBuf = Buffer.from(expectedSig, 'utf8');
    if (providedBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(providedBuf, expectedBuf)) {
      throw new BadRequestError('Invalid or tampered OAuth state signature');
    }

    let decoded: SignedStatePayload;
    try {
      decoded = JSON.parse(
        Buffer.from(encodedPayload, 'base64url').toString('utf8'),
      ) as SignedStatePayload;
    } catch {
      throw new BadRequestError('Malformed OAuth state payload');
    }

    if (
      !decoded.workspaceId ||
      !decoded.userId ||
      !decoded.redirectUri ||
      !decoded.nonce ||
      typeof decoded.exp !== 'number'
    ) {
      throw new BadRequestError('Incomplete OAuth state payload');
    }

    if (decoded.exp <= now) {
      throw new BadRequestError('OAuth state parameter has expired; please restart channel connection');
    }

    return decoded;
  }

  public initiateConnect(
    workspaceId: string,
    userId: string,
    customRedirectUri?: string,
    now: number = Date.now(),
  ): InitiateConnectResult {
    const settings = this.requireOAuthSettings();
    const redirectUri = customRedirectUri?.trim() || settings.redirectUri;
    const expiresAtMs = now + STATE_TTL_MS;

    const state = this.signState({
      workspaceId,
      userId,
      redirectUri,
      nonce: crypto.randomBytes(16).toString('hex'),
      iat: now,
      exp: expiresAtMs,
    });

    const authorizationUrl = this.oauthClient.buildAuthorizationUrl({
      clientId: settings.clientId,
      redirectUri,
      state,
      scopes: YOUTUBE_OAUTH_SCOPES,
    });

    return {
      authorizationUrl,
      state,
      expiresAt: new Date(expiresAtMs).toISOString(),
      scopes: YOUTUBE_OAUTH_SCOPES,
    };
  }

  public async handleCallback(input: ConnectCallbackInput): Promise<{ channel: Record<string, unknown> }> {
    if (input.error) {
      throw new ForbiddenError(
        `Google OAuth authorization denied: ${input.errorDescription ?? input.error}`,
        { oauthError: input.error },
        'OAUTH_AUTHORIZATION_DENIED',
      );
    }

    if (!input.code || !input.state) {
      throw new BadRequestError('Both OAuth authorization code and state are required');
    }

    const statePayload = this.verifyState(input.state);

    if (input.expectedWorkspaceId && statePayload.workspaceId !== input.expectedWorkspaceId) {
      throw new ForbiddenError('OAuth state does not match active workspace');
    }
    if (input.expectedUserId && statePayload.userId !== input.expectedUserId) {
      throw new ForbiddenError('OAuth state does not belong to the authenticated user');
    }

    // Consume single-use OAuth state nonce before performing token exchange
    const nonceResult = await this.storeProvider().consumeSlidingWindow(
      `oauth:state-nonce:${statePayload.nonce}`,
      STATE_TTL_MS,
      1,
    );
    if (!nonceResult.allowed) {
      throw new BadRequestError('OAuth state token has already been used');
    }

    const settings = this.requireOAuthSettings();
    const tokens = await this.oauthClient.exchangeAuthorizationCode({
      code: input.code,
      redirectUri: statePayload.redirectUri,
      clientId: settings.clientId,
      clientSecret: settings.clientSecret,
    });

    const channels = await this.oauthClient.fetchAuthorizedChannels(tokens.accessToken);
    const primaryChannel = channels[0];
    if (!primaryChannel) {
      throw new BadRequestError(
        'No YouTube channel found on this Google account. Create a YouTube channel before connecting.',
      );
    }

    const existing = await this.channelRepo.findByWorkspaceAndYoutubeId(
      statePayload.workspaceId,
      primaryChannel.youtubeChannelId,
      true,
    );

    const workspaceChannels = await this.channelRepo.listByWorkspace(
      statePayload.workspaceId,
      true,
    );

    if (!existing) {
      const canQueryWorkspace =
        !(this.workspaceRepo instanceof WorkspaceRepository) ||
        mongoose.connection.readyState === 1;

      if (canQueryWorkspace) {
        const workspace = await this.workspaceRepo.findById(statePayload.workspaceId);
        if (!workspace) {
          throw new NotFoundError('Workspace not found');
        }
        const tierLimit = getWorkspaceChannelLimit(workspace.tier);
        if (workspaceChannels.length >= tierLimit) {
          throw new ForbiddenError(
            `Workspace tier '${workspace.tier}' allows at most ${tierLimit} connected channel(s)`,
            {
              tier: workspace.tier,
              limit: tierLimit,
              currentCount: workspaceChannels.length,
            },
            'CHANNEL_LIMIT_REACHED',
          );
        }
      }
    }

    const shouldBeDefault = existing
      ? existing.isDefault
      : workspaceChannels.every((ch) => !ch.isDefault);

    const aadContext = `ws:${statePayload.workspaceId}:ch:${primaryChannel.youtubeChannelId}`;
    const accessTokenEncrypted = this.encryption.encrypt(tokens.accessToken, `${aadContext}:access`);

    const refreshTokenEncrypted = tokens.refreshToken
      ? this.encryption.encrypt(tokens.refreshToken, `${aadContext}:refresh`)
      : existing?.credentials?.refreshTokenEncrypted;

    if (!refreshTokenEncrypted) {
      throw new BadRequestError(
        'Google did not return an offline refresh token. Please revoke prior app access or retry with consent.',
      );
    }

    const tokenExpiresAt = new Date(Date.now() + tokens.expiresInSeconds * 1000);
    const savedChannel = await this.channelRepo.upsertConnectedChannel({
      workspaceId: statePayload.workspaceId,
      youtubeChannelId: primaryChannel.youtubeChannelId,
      uploadsPlaylistId: primaryChannel.uploadsPlaylistId,
      metadata: {
        title: primaryChannel.title,
        description: primaryChannel.description,
        customUrl: primaryChannel.customUrl,
        thumbnailUrl: primaryChannel.thumbnailUrl,
        subscriberCount: primaryChannel.subscriberCount,
        videoCount: primaryChannel.videoCount,
        viewCount: primaryChannel.viewCount,
        defaultLanguage: primaryChannel.defaultLanguage ?? 'en',
        country: primaryChannel.country,
      },
      quotaBudget: {
        allocatedDailyUnits: 10000,
        usedTodayUnits: existing?.quotaBudget?.usedTodayUnits ?? 0,
        lastResetDatePst:
          existing?.quotaBudget?.lastResetDatePst ?? getCurrentPacificDateString(),
      },
      credentials: {
        accessTokenEncrypted,
        refreshTokenEncrypted,
        tokenExpiresAt,
        scopes: tokens.scopes,
      },
      syncStatus: 'IDLE',
      isDefault: shouldBeDefault,
    });

    const dto = savedChannel.toJSON() as Record<string, unknown>;
    logger.info(
      {
        workspaceId: statePayload.workspaceId,
        channelId: dto['id'],
        youtubeChannelId: primaryChannel.youtubeChannelId,
      },
      'YouTube channel connected via OAuth 2.0',
    );

    await this.audit.recordSafe({
      workspaceId: statePayload.workspaceId,
      userId: statePayload.userId,
      action: AuditAction.CONNECT,
      targetType: AuditTarget.CHANNEL,
      targetId: primaryChannel.youtubeChannelId,
      ipAddress: input.ipAddress,
      userAgent: input.userAgent,
      newState: {
        channelId: dto['id'],
        title: primaryChannel.title,
        scopes: tokens.scopes,
      },
    });

    return { channel: dto };
  }
}

export const youTubeOAuthService = new YouTubeOAuthService();
