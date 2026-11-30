import { YOUTUBE_OAUTH_SCOPES } from '@yt-studio/shared';
import { config } from '../config.js';
import { BadRequestError } from '../errors/app-error.js';

export interface GoogleTokenExchangeResponse {
  accessToken: string;
  refreshToken?: string;
  expiresInSeconds: number;
  scopes: string[];
}

export interface DiscoveredYouTubeChannel {
  youtubeChannelId: string;
  title: string;
  description: string;
  customUrl?: string;
  thumbnailUrl?: string;
  country?: string;
  defaultLanguage?: string;
  subscriberCount: number;
  videoCount: number;
  viewCount: number;
  uploadsPlaylistId?: string;
}

export interface IGoogleOAuthClient {
  buildAuthorizationUrl(params: {
    clientId: string;
    redirectUri: string;
    state: string;
    scopes?: readonly string[];
  }): string;
  exchangeAuthorizationCode(params: {
    code: string;
    redirectUri: string;
    clientId: string;
    clientSecret: string;
  }): Promise<GoogleTokenExchangeResponse>;
  fetchAuthorizedChannels(accessToken: string): Promise<DiscoveredYouTubeChannel[]>;
}

interface RawGoogleTokenJson {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string;
  error?: string;
  error_description?: string;
}

interface RawYouTubeChannelsListJson {
  items?: Array<{
    id?: string;
    snippet?: {
      title?: string;
      description?: string;
      customUrl?: string;
      country?: string;
      defaultLanguage?: string;
      thumbnails?: {
        high?: { url?: string };
        medium?: { url?: string };
        default?: { url?: string };
      };
    };
    statistics?: {
      subscriberCount?: string;
      videoCount?: string;
      viewCount?: string;
    };
    contentDetails?: {
      relatedPlaylists?: {
        uploads?: string;
      };
    };
  }>;
  error?: {
    message?: string;
  };
}

/**
 * Native Node fetch adapter for Google OAuth 2.0 and YouTube Data API v3 (`channels.list`).
 */
export class GoogleOAuthClient implements IGoogleOAuthClient {
  public buildAuthorizationUrl(params: {
    clientId: string;
    redirectUri: string;
    state: string;
    scopes?: readonly string[];
  }): string {
    const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    url.searchParams.set('client_id', params.clientId);
    url.searchParams.set('redirect_uri', params.redirectUri);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('scope', (params.scopes ?? YOUTUBE_OAUTH_SCOPES).join(' '));
    url.searchParams.set('access_type', 'offline');
    url.searchParams.set('prompt', 'consent');
    url.searchParams.set('include_granted_scopes', 'true');
    url.searchParams.set('state', params.state);
    return url.toString();
  }

  public async exchangeAuthorizationCode(params: {
    code: string;
    redirectUri: string;
    clientId: string;
    clientSecret: string;
  }): Promise<GoogleTokenExchangeResponse> {
    const body = new URLSearchParams({
      code: params.code,
      client_id: params.clientId,
      client_secret: params.clientSecret,
      redirect_uri: params.redirectUri,
      grant_type: 'authorization_code',
    });

    const response = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: body.toString(),
    });

    const json = (await response.json()) as RawGoogleTokenJson;
    if (!response.ok || !json.access_token) {
      throw new BadRequestError(
        json.error_description ?? json.error ?? 'Failed to exchange Google OAuth authorization code',
      );
    }

    const scopes =
      typeof json.scope === 'string' && json.scope.trim().length > 0
        ? json.scope.trim().split(/\s+/)
        : [...YOUTUBE_OAUTH_SCOPES];

    return {
      accessToken: json.access_token,
      refreshToken: json.refresh_token,
      expiresInSeconds: typeof json.expires_in === 'number' ? json.expires_in : 3600,
      scopes,
    };
  }

  public async fetchAuthorizedChannels(accessToken: string): Promise<DiscoveredYouTubeChannel[]> {
    const url = new URL('https://www.googleapis.com/youtube/v3/channels');
    url.searchParams.set('part', 'snippet,statistics,contentDetails');
    url.searchParams.set('mine', 'true');

    const response = await fetch(url.toString(), {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
      },
    });

    const json = (await response.json()) as RawYouTubeChannelsListJson;
    if (!response.ok || json.error) {
      throw new BadRequestError(
        json.error?.message ?? 'Failed to fetch YouTube channel profile for OAuth token',
      );
    }

    return (json.items ?? [])
      .filter((item): item is NonNullable<typeof item> & { id: string } => Boolean(item.id))
      .map((item) => {
        const snippet = item.snippet ?? {};
        const stats = item.statistics ?? {};
        const thumbs = snippet.thumbnails;
        const thumbnailUrl =
          thumbs?.high?.url ?? thumbs?.medium?.url ?? thumbs?.default?.url;

        return {
          youtubeChannelId: item.id,
          title: snippet.title ?? 'Untitled YouTube Channel',
          description: snippet.description ?? '',
          customUrl: snippet.customUrl,
          thumbnailUrl,
          country: snippet.country,
          defaultLanguage: snippet.defaultLanguage ?? 'en',
          subscriberCount: Number(stats.subscriberCount ?? 0) || 0,
          videoCount: Number(stats.videoCount ?? 0) || 0,
          viewCount: Number(stats.viewCount ?? 0) || 0,
          uploadsPlaylistId: item.contentDetails?.relatedPlaylists?.uploads,
        };
      });
  }
}

export function resolveGoogleOAuthClientConfig() {
  const clientId = config.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = config.GOOGLE_CLIENT_SECRET?.trim();
  const redirectUri = config.GOOGLE_REDIRECT_URI.trim();
  return { clientId, clientSecret, redirectUri };
}

export const googleOAuthClient = new GoogleOAuthClient();
