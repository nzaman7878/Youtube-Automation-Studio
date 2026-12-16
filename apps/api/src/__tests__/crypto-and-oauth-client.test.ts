import jwt from 'jsonwebtoken';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { UserRole } from '@yt-studio/shared';
import { config } from '../config.js';
import { BadRequestError, OAuthTokenRevokedError, UnauthorizedError } from '../errors/app-error.js';
import {
  GoogleOAuthClient,
  resolveGoogleOAuthClientConfig,
} from '../services/google-oauth.client.js';
import {
  hashToken,
  parseDurationToMs,
  signAccessToken,
  signRefreshToken,
  verifyAccessToken,
  verifyRefreshToken,
} from '../utils/jwt.js';
import { verifyPassword } from '../utils/password.js';

describe('@yt-studio/api crypto utilities & GoogleOAuthClient', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('validates JWT token types, signatures, durations, and rejects malformed/wrong-type tokens', () => {
    const access = signAccessToken({ sub: 'u1', email: 'u1@example.com', role: UserRole.OWNER });
    const refresh = signRefreshToken({ sub: 'u1', familyId: 'fam1', jti: 'jti1' });

    expect(verifyAccessToken(access)).toMatchObject({ sub: 'u1', type: 'access' });
    expect(verifyRefreshToken(refresh)).toMatchObject({ sub: 'u1', familyId: 'fam1', type: 'refresh' });

    const wrongTypeAccess = jwt.sign(
      { sub: 'u1', type: 'refresh' },
      config.JWT_ACCESS_SECRET,
      { algorithm: 'HS256' },
    );
    expect(() => verifyAccessToken(wrongTypeAccess)).toThrow(UnauthorizedError);
    expect(() => verifyAccessToken('not.a.jwt')).toThrow(UnauthorizedError);

    const wrongTypeRefresh = jwt.sign(
      { sub: 'u1', familyId: 'fam1', type: 'access' },
      config.JWT_REFRESH_SECRET,
      { algorithm: 'HS256' },
    );
    expect(() => verifyRefreshToken(wrongTypeRefresh)).toThrow(UnauthorizedError);
    expect(() => verifyRefreshToken('bad-token')).toThrow(UnauthorizedError);

    expect(hashToken('token-abc')).toHaveLength(64);
    expect(parseDurationToMs('30s')).toBe(30_000);
    expect(parseDurationToMs('15m')).toBe(900_000);
    expect(parseDurationToMs('2h')).toBe(7_200_000);
    expect(parseDurationToMs('7d')).toBe(604_800_000);
    expect(parseDurationToMs('invalid')).toBe(7 * 24 * 60 * 60 * 1000);
  });

  it('rejects malformed password hashes cleanly in verifyPassword', async () => {
    await expect(verifyPassword('pw', 'missing-colon')).resolves.toBe(false);
    await expect(verifyPassword('pw', ':onlyhash')).resolves.toBe(false);
    await expect(verifyPassword('pw', 'saltonly:')).resolves.toBe(false);
    await expect(verifyPassword('pw', 'aabbccdd:deadbeef')).resolves.toBe(false);
  });

  it('builds Google OAuth URLs, exchanges/refreshes/revokes tokens, and fetches channels cleanly', async () => {
    const client = new GoogleOAuthClient();
    const authUrl = client.buildAuthorizationUrl({
      clientId: 'cid-1',
      redirectUri: 'https://studio.local/cb',
      state: 'st-1',
    });
    expect(authUrl).toContain('accounts.google.com/o/oauth2/v2/auth');
    expect(authUrl).toContain('state=st-1');

    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes('oauth2.googleapis.com/token')) {
        return new Response(
          JSON.stringify({
            access_token: 'ya29.access',
            refresh_token: '1//refresh',
            expires_in: 3599,
            scope: 'scope.a scope.b',
          }),
          { status: 200 },
        );
      }
      if (url.includes('oauth2.googleapis.com/revoke')) {
        return new Response('', { status: 200 });
      }
      return new Response(
        JSON.stringify({
          items: [
            {
              id: 'UC_123',
              snippet: {
                title: 'AI Lab',
                description: 'Tech',
                thumbnails: { high: { url: 'https://img/high.jpg' } },
              },
              statistics: { subscriberCount: '100', videoCount: '5', viewCount: '2000' },
              contentDetails: { relatedPlaylists: { uploads: 'UU_123' } },
            },
          ],
        }),
        { status: 200 },
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    const exchanged = await client.exchangeAuthorizationCode({
      code: 'auth-code',
      redirectUri: 'https://studio.local/cb',
      clientId: 'cid-1',
      clientSecret: 'sec-1',
    });
    expect(exchanged).toEqual({
      accessToken: 'ya29.access',
      refreshToken: '1//refresh',
      expiresInSeconds: 3599,
      scopes: ['scope.a', 'scope.b'],
    });

    const refreshed = await client.refreshAccessToken({
      refreshToken: '1//refresh',
      clientId: 'cid-1',
      clientSecret: 'sec-1',
    });
    expect(refreshed.accessToken).toBe('ya29.access');

    await expect(client.revokeToken('ya29.access')).resolves.toEqual({ revoked: true });

    const channels = await client.fetchAuthorizedChannels('ya29.access');
    expect(channels).toHaveLength(1);
    expect(channels[0]).toMatchObject({
      youtubeChannelId: 'UC_123',
      title: 'AI Lab',
      subscriberCount: 100,
      uploadsPlaylistId: 'UU_123',
    });

    // Error paths: invalid_grant, bad request, revoke invalid_token & failure, channel error
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: 'invalid_grant', error_description: 'Revoked' }), {
          status: 400,
        }),
      ),
    );
    await expect(
      client.refreshAccessToken({ refreshToken: 'r', clientId: 'c', clientSecret: 's' }),
    ).rejects.toThrow(OAuthTokenRevokedError);

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: 'invalid_token' }), { status: 400 })),
    );
    await expect(client.revokeToken('tok')).resolves.toEqual({ revoked: true });

    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve(
          new Response(JSON.stringify({ error: { message: 'server_error' } }), { status: 500 }),
        ),
      ),
    );
    await expect(client.revokeToken('tok')).resolves.toEqual({ revoked: false });
    await expect(client.fetchAuthorizedChannels('tok')).rejects.toThrow(BadRequestError);

    expect(resolveGoogleOAuthClientConfig().redirectUri.length).toBeGreaterThan(0);
  });
});
