import crypto from 'node:crypto';
import { EncryptedTokenSchema, type EncryptedToken } from '@yt-studio/shared';
import { config } from '../config.js';
import { BadRequestError, TokenDecryptionError } from '../errors/app-error.js';

const ALGORITHM = 'aes-256-gcm';
const IV_BYTE_LENGTH = 12; // 96-bit NIST-recommended GCM nonce
const KEY_BYTE_LENGTH = 32; // 256-bit key
const AUTH_TAG_BYTE_LENGTH = 16; // 128-bit GCM authentication tag
const HEX_KEY_REGEX = /^[0-9a-fA-F]{64}$/;
const HEX_STRING_REGEX = /^[0-9a-fA-F]+$/;

export interface OAuthTokenPair {
  accessToken: string;
  refreshToken: string;
}

export interface EncryptedOAuthTokenPair {
  accessTokenEncrypted: EncryptedToken;
  refreshTokenEncrypted: EncryptedToken;
}

export interface ITokenEncryptionService {
  encrypt(plaintext: string, aad?: string): EncryptedToken;
  decrypt(payload: EncryptedToken, aad?: string): string;
  reencrypt(payload: EncryptedToken, aad?: string): EncryptedToken;
  encryptTokenPair(pair: OAuthTokenPair, aadContext?: string): EncryptedOAuthTokenPair;
  decryptTokenPair(pair: EncryptedOAuthTokenPair, aadContext?: string): OAuthTokenPair;
}

function parseHexKey(keyHex: string, label = 'primary'): Buffer {
  if (!HEX_KEY_REGEX.test(keyHex)) {
    throw new Error(
      `Invalid AES-256-GCM ${label} key: expected exactly 64 hexadecimal characters (256 bits)`,
    );
  }
  const key = Buffer.from(keyHex, 'hex');
  if (key.length !== KEY_BYTE_LENGTH) {
    throw new Error(`Invalid AES-256-GCM ${label} key length`);
  }
  return key;
}

/**
 * Authenticated AES-256-GCM encryption service for OAuth tokens and sensitive third-party credentials.
 * Generates a fresh 96-bit random IV per encryption, supports optional AAD binding and key rotation,
 * and conforms strictly to `EncryptedTokenSchema`.
 */
export class TokenEncryptionService implements ITokenEncryptionService {
  private readonly primaryKey: Buffer;
  private readonly decryptionKeys: Buffer[];

  constructor(
    primaryKeyHex: string = config.TOKEN_ENCRYPTION_KEY_HEX,
    fallbackKeysHex: string[] = [],
  ) {
    this.primaryKey = parseHexKey(primaryKeyHex, 'primary');
    const fallbacks = fallbackKeysHex.map((k, idx) => parseHexKey(k, `fallback[${idx}]`));
    this.decryptionKeys = [this.primaryKey, ...fallbacks];
  }

  public encrypt(plaintext: string, aad?: string): EncryptedToken {
    if (typeof plaintext !== 'string' || plaintext.length === 0) {
      throw new BadRequestError('Plaintext token to encrypt must be a non-empty string');
    }

    const iv = crypto.randomBytes(IV_BYTE_LENGTH);
    const cipher = crypto.createCipheriv(ALGORITHM, this.primaryKey, iv, {
      authTagLength: AUTH_TAG_BYTE_LENGTH,
    });

    if (aad !== undefined && aad.length > 0) {
      cipher.setAAD(Buffer.from(aad, 'utf8'));
    }

    const encryptedBuf = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();

    return EncryptedTokenSchema.parse({
      iv: iv.toString('hex'),
      ciphertext: encryptedBuf.toString('hex'),
      tag: tag.toString('hex'),
      encryptedAt: new Date(),
    });
  }

  public decrypt(payload: EncryptedToken, aad?: string): string {
    const parsed = EncryptedTokenSchema.safeParse({
      iv: payload.iv,
      ciphertext: payload.ciphertext,
      tag: payload.tag,
      encryptedAt:
        payload.encryptedAt instanceof Date
          ? payload.encryptedAt
          : new Date(payload.encryptedAt),
    });

    if (!parsed.success) {
      throw new TokenDecryptionError('Malformed encrypted token payload');
    }

    const { iv: ivHex, ciphertext: cipherHex, tag: tagHex } = parsed.data;
    if (
      !HEX_STRING_REGEX.test(ivHex) ||
      !HEX_STRING_REGEX.test(cipherHex) ||
      !HEX_STRING_REGEX.test(tagHex)
    ) {
      throw new TokenDecryptionError('Encrypted token payload must use valid hexadecimal encoding');
    }

    const iv = Buffer.from(ivHex, 'hex');
    const ciphertext = Buffer.from(cipherHex, 'hex');
    const tag = Buffer.from(tagHex, 'hex');

    if (iv.length !== IV_BYTE_LENGTH || tag.length !== AUTH_TAG_BYTE_LENGTH) {
      throw new TokenDecryptionError('Invalid encrypted token IV or authentication tag length');
    }

    for (const key of this.decryptionKeys) {
      try {
        const decipher = crypto.createDecipheriv(ALGORITHM, key, iv, {
          authTagLength: AUTH_TAG_BYTE_LENGTH,
        });
        if (aad !== undefined && aad.length > 0) {
          decipher.setAAD(Buffer.from(aad, 'utf8'));
        }
        decipher.setAuthTag(tag);
        const decryptedBuf = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
        return decryptedBuf.toString('utf8');
      } catch {
        // Try next fallback key on rotation before raising sanitized failure
      }
    }

    throw new TokenDecryptionError('Failed to verify or decrypt token payload');
  }

  public reencrypt(payload: EncryptedToken, aad?: string): EncryptedToken {
    const plaintext = this.decrypt(payload, aad);
    return this.encrypt(plaintext, aad);
  }

  public encryptTokenPair(pair: OAuthTokenPair, aadContext?: string): EncryptedOAuthTokenPair {
    const accessAad = aadContext ? `${aadContext}:access` : 'oauth:access';
    const refreshAad = aadContext ? `${aadContext}:refresh` : 'oauth:refresh';

    return {
      accessTokenEncrypted: this.encrypt(pair.accessToken, accessAad),
      refreshTokenEncrypted: this.encrypt(pair.refreshToken, refreshAad),
    };
  }

  public decryptTokenPair(pair: EncryptedOAuthTokenPair, aadContext?: string): OAuthTokenPair {
    const accessAad = aadContext ? `${aadContext}:access` : 'oauth:access';
    const refreshAad = aadContext ? `${aadContext}:refresh` : 'oauth:refresh';

    return {
      accessToken: this.decrypt(pair.accessTokenEncrypted, accessAad),
      refreshToken: this.decrypt(pair.refreshTokenEncrypted, refreshAad),
    };
  }
}

export const tokenEncryptionService = new TokenEncryptionService();
