import fs from 'node:fs';
import type { AppConfig } from './env.schema.js';

const DEV_JWT_ACCESS_SECRET = 'dev_jwt_access_secret_min_32_characters_random_key_1';
const DEV_JWT_REFRESH_SECRET = 'dev_jwt_refresh_secret_min_32_characters_random_key_2';
const DEV_TOKEN_ENCRYPTION_KEY_HEX =
  '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const DEV_REDIS_PASSWORD = 'redis_dev_secret_456';

export interface SecretResolutionResult {
  env: Record<string, string | undefined>;
  missingSecretFiles: Array<{ envKey: string; filePath: string }>;
}

/**
 * Resolves Docker/Kubernetes `*_FILE` secret mounts into plain environment keys.
 * Explicit environment variables take precedence over `*_FILE` references.
 */
export function resolveSecretFiles(
  rawEnv: Record<string, string | undefined>,
): SecretResolutionResult {
  const resolved: Record<string, string | undefined> = { ...rawEnv };
  const missingSecretFiles: Array<{ envKey: string; filePath: string }> = [];

  for (const [key, value] of Object.entries(rawEnv)) {
    if (!key.endsWith('_FILE') || !value || value.trim().length === 0) {
      continue;
    }

    const targetKey = key.slice(0, -'_FILE'.length);
    if (resolved[targetKey] && resolved[targetKey]!.trim().length > 0) {
      continue;
    }

    const filePath = value.trim();
    try {
      const secretValue = fs.readFileSync(filePath, 'utf8').replace(/\r?\n$/, '');
      resolved[targetKey] = secretValue;
    } catch {
      missingSecretFiles.push({ envKey: key, filePath });
    }
  }

  return { env: resolved, missingSecretFiles };
}

/**
 * Collects production secret hygiene issues (dev defaults or wildcard CORS)
 * without breaking development/test environments.
 */
export function findProductionSecretIssues(config: AppConfig): Record<string, string[]> {
  if (config.NODE_ENV !== 'production') {
    return {};
  }

  const issues: Record<string, string[]> = {};
  const addIssue = (key: string, message: string) => {
    if (!issues[key]) {
      issues[key] = [];
    }
    issues[key].push(message);
  };

  if (config.JWT_ACCESS_SECRET === DEV_JWT_ACCESS_SECRET) {
    addIssue('JWT_ACCESS_SECRET', 'JWT_ACCESS_SECRET must override the development default in production');
  }
  if (config.JWT_REFRESH_SECRET === DEV_JWT_REFRESH_SECRET) {
    addIssue('JWT_REFRESH_SECRET', 'JWT_REFRESH_SECRET must override the development default in production');
  }
  if (config.TOKEN_ENCRYPTION_KEY_HEX === DEV_TOKEN_ENCRYPTION_KEY_HEX) {
    addIssue(
      'TOKEN_ENCRYPTION_KEY_HEX',
      'TOKEN_ENCRYPTION_KEY_HEX must override the development default in production',
    );
  }
  if (!config.REDIS_PASSWORD || config.REDIS_PASSWORD === DEV_REDIS_PASSWORD) {
    addIssue('REDIS_PASSWORD', 'REDIS_PASSWORD must override the development default in production');
  }
  if (config.CORS_ORIGIN.trim() === '*') {
    addIssue('CORS_ORIGIN', 'CORS_ORIGIN wildcard (*) is forbidden in production');
  }

  return issues;
}
