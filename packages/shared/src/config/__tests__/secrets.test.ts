import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  assertProductionSecrets,
  ConfigValidationError,
  loadConfig,
  resolveSecretFiles,
  validateConfig,
} from '../index.js';

describe('Production Secrets & *_FILE Resolution (Phase 105)', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  function createTempSecretFile(name: string, content: string): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yt-studio-secrets-'));
    tempDirs.push(dir);
    const filePath = path.join(dir, name);
    fs.writeFileSync(filePath, content, 'utf8');
    return filePath;
  }

  it('resolves *_FILE secret mounts and trims trailing newlines', () => {
    const jwtFile = createTempSecretFile(
      'jwt_access_secret.txt',
      'prod_super_secure_jwt_access_secret_32_plus_chars\r\n',
    );
    const result = resolveSecretFiles({
      JWT_ACCESS_SECRET_FILE: jwtFile,
    });

    expect(result.missingSecretFiles).toEqual([]);
    expect(result.env.JWT_ACCESS_SECRET).toBe('prod_super_secure_jwt_access_secret_32_plus_chars');
  });

  it('gives explicit env vars precedence over *_FILE mounts', () => {
    const jwtFile = createTempSecretFile(
      'jwt_access_secret.txt',
      'file_secret_value_should_not_override_explicit_env',
    );
    const result = resolveSecretFiles({
      JWT_ACCESS_SECRET: 'explicit_env_secret_value_at_least_32_chars',
      JWT_ACCESS_SECRET_FILE: jwtFile,
    });

    expect(result.env.JWT_ACCESS_SECRET).toBe('explicit_env_secret_value_at_least_32_chars');
  });

  it('reports unreadable *_FILE paths and throws ConfigValidationError in loadConfig', () => {
    const missingPath = path.join(os.tmpdir(), 'nonexistent-secret-123456.txt');
    const prevFileEnv = process.env.JWT_ACCESS_SECRET_FILE;
    const prevDirectEnv = process.env.JWT_ACCESS_SECRET;

    process.env.JWT_ACCESS_SECRET_FILE = missingPath;
    delete process.env.JWT_ACCESS_SECRET;

    try {
      expect(() => loadConfig()).toThrowError(ConfigValidationError);
    } finally {
      if (prevFileEnv === undefined) {
        delete process.env.JWT_ACCESS_SECRET_FILE;
      } else {
        process.env.JWT_ACCESS_SECRET_FILE = prevFileEnv;
      }
      if (prevDirectEnv !== undefined) {
        process.env.JWT_ACCESS_SECRET = prevDirectEnv;
      }
    }
  });

  it('assertProductionSecrets rejects development defaults & wildcard CORS in production', () => {
    const unsafeProd = validateConfig({
      NODE_ENV: 'production',
      CORS_ORIGIN: '*',
      N8N_API_KEY: 'prod_n8n_api_key_with_high_entropy_32_chars',
      N8N_ENCRYPTION_KEY: 'prod_n8n_encryption_key_min_32_chars_long',
      N8N_WEBHOOK_SECRET: 'prod_n8n_webhook_hmac_secret_min_32_chars',
      N8N_BASIC_AUTH_PASSWORD: 'prod_strong_basic_password_456',
    });

    expect(() => assertProductionSecrets(unsafeProd)).toThrowError(ConfigValidationError);

    const safeProd = validateConfig({
      NODE_ENV: 'production',
      CORS_ORIGIN: 'https://studio.example.com',
      JWT_ACCESS_SECRET: 'prod_jwt_access_secret_min_32_characters_entropy_1',
      JWT_REFRESH_SECRET: 'prod_jwt_refresh_secret_min_32_characters_entropy_2',
      TOKEN_ENCRYPTION_KEY_HEX: 'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210',
      REDIS_PASSWORD: 'prod_strong_redis_password_789',
      N8N_API_KEY: 'prod_n8n_api_key_with_high_entropy_32_chars',
      N8N_ENCRYPTION_KEY: 'prod_n8n_encryption_key_min_32_chars_long',
      N8N_WEBHOOK_SECRET: 'prod_n8n_webhook_hmac_secret_min_32_chars',
      N8N_BASIC_AUTH_PASSWORD: 'prod_strong_basic_password_456',
    });

    expect(assertProductionSecrets(safeProd).NODE_ENV).toBe('production');
  });
});
