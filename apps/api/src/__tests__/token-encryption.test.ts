import crypto from 'node:crypto';
import { describe, it, expect } from 'vitest';
import { EncryptedTokenSchema } from '@yt-studio/shared';
import {
  TokenEncryptionService,
  tokenEncryptionService,
} from '../services/token-encryption.service.js';
import { TokenDecryptionError } from '../errors/app-error.js';

describe('Phase 24: AES-256-GCM Token Encryption Service', () => {
  const keyA = crypto.randomBytes(32).toString('hex');
  const keyB = crypto.randomBytes(32).toString('hex');

  it('validates primary and fallback key formats strictly (64 hex chars / 256-bit)', () => {
    expect(() => new TokenEncryptionService('too-short')).toThrowError(/64 hexadecimal/i);
    expect(() => new TokenEncryptionService('z'.repeat(64))).toThrowError(/64 hexadecimal/i);
    expect(() => new TokenEncryptionService(keyA, ['bad-fallback'])).toThrowError(
      /fallback\[0\]/i,
    );
    expect(() => new TokenEncryptionService(keyA)).not.toThrowError();
  });

  it('encrypts with unique per-call random IVs and conforms to EncryptedTokenSchema', () => {
    const secret = 'ya29.a0AfH6SM_test_google_oauth_access_token_xyz';

    const enc1 = tokenEncryptionService.encrypt(secret);
    const enc2 = tokenEncryptionService.encrypt(secret);

    expect(EncryptedTokenSchema.safeParse(enc1).success).toBe(true);
    expect(EncryptedTokenSchema.safeParse(enc2).success).toBe(true);
    expect(enc1.iv).toHaveLength(24);
    expect(enc1.tag).toHaveLength(32);
    expect(enc1.iv).not.toBe(enc2.iv);
    expect(enc1.ciphertext).not.toBe(enc2.ciphertext);

    expect(tokenEncryptionService.decrypt(enc1)).toBe(secret);
    expect(tokenEncryptionService.decrypt(enc2)).toBe(secret);
  });

  it('rejects empty plaintext and detects ciphertext, IV, or auth tag tampering', () => {
    expect(() => tokenEncryptionService.encrypt('')).toThrowError();

    const encrypted = tokenEncryptionService.encrypt('1//0g_refresh_token_secret');

    // Tamper ciphertext byte
    const tamperedCipher = `${encrypted.ciphertext.slice(0, -2)}${
      encrypted.ciphertext.endsWith('00') ? 'ff' : '00'
    }`;
    expect(() =>
      tokenEncryptionService.decrypt({ ...encrypted, ciphertext: tamperedCipher }),
    ).toThrowError(TokenDecryptionError);

    // Tamper GCM auth tag
    const tamperedTag = `${encrypted.tag.slice(0, -2)}${encrypted.tag.endsWith('00') ? 'ff' : '00'}`;
    expect(() =>
      tokenEncryptionService.decrypt({ ...encrypted, tag: tamperedTag }),
    ).toThrowError(TokenDecryptionError);

    // Tamper IV
    const tamperedIv = `${encrypted.iv.slice(0, -2)}${encrypted.iv.endsWith('00') ? 'ff' : '00'}`;
    expect(() =>
      tokenEncryptionService.decrypt({ ...encrypted, iv: tamperedIv }),
    ).toThrowError(TokenDecryptionError);
  });

  it('binds ciphertext to AAD context and separates OAuth access/refresh token pairs', () => {
    const service = new TokenEncryptionService(keyA);
    const contextA = 'ws:workspace-1:ch:UC1234567890123456789012';
    const contextB = 'ws:workspace-2:ch:UC1234567890123456789012';

    const encryptedPair = service.encryptTokenPair(
      {
        accessToken: 'access-secret-1',
        refreshToken: 'refresh-secret-1',
      },
      contextA,
    );

    const decryptedPair = service.decryptTokenPair(encryptedPair, contextA);
    expect(decryptedPair).toEqual({
      accessToken: 'access-secret-1',
      refreshToken: 'refresh-secret-1',
    });

    // Reject cross-workspace AAD transplant
    expect(() => service.decryptTokenPair(encryptedPair, contextB)).toThrowError(
      TokenDecryptionError,
    );

    // Reject swapping access and refresh encrypted tokens
    expect(() =>
      service.decryptTokenPair(
        {
          accessTokenEncrypted: encryptedPair.refreshTokenEncrypted,
          refreshTokenEncrypted: encryptedPair.accessTokenEncrypted,
        },
        contextA,
      ),
    ).toThrowError(TokenDecryptionError);
  });

  it('supports zero-downtime key rotation via fallback keys and reencrypt()', () => {
    const oldService = new TokenEncryptionService(keyA);
    const legacyEncrypted = oldService.encrypt('1//legacy-refresh-token', 'ws:1');

    // Rotated service: keyB primary, keyA fallback
    const rotatedService = new TokenEncryptionService(keyB, [keyA]);
    expect(rotatedService.decrypt(legacyEncrypted, 'ws:1')).toBe('1//legacy-refresh-token');

    // Re-encrypt under keyB cleanly
    const upgraded = rotatedService.reencrypt(legacyEncrypted, 'ws:1');
    expect(upgraded.iv).not.toBe(legacyEncrypted.iv);

    // Pure keyB-only service without keyA fallback now decrypts upgraded payload and rejects legacy
    const newOnlyService = new TokenEncryptionService(keyB);
    expect(newOnlyService.decrypt(upgraded, 'ws:1')).toBe('1//legacy-refresh-token');
    expect(() => newOnlyService.decrypt(legacyEncrypted, 'ws:1')).toThrowError(
      TokenDecryptionError,
    );
  });
});
