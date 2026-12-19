import { EnvSchema, type AppConfig } from './env.schema.js';
import { findProductionSecretIssues, resolveSecretFiles } from './secrets.js';
export * from './env.schema.js';
export * from './queues.js';
export * from './secrets.js';
import { ZodError } from 'zod';

export class ConfigValidationError extends Error {
  public readonly issues: Record<string, string[]>;

  constructor(issues: Record<string, string[]>) {
    const formatted = Object.entries(issues)
      .map(([key, msgs]) => `  • ${key}: ${msgs.join(', ')}`)
      .join('\n');
    super(`Application Configuration Validation Failed:\n${formatted}`);
    this.name = 'ConfigValidationError';
    this.issues = issues;
  }
}

/**
 * Validates a dictionary of environment variables against EnvSchema.
 * Throws a formatted ConfigValidationError if validation fails.
 */
export function validateConfig(rawEnv: Record<string, string | undefined>): AppConfig {
  const result = EnvSchema.safeParse(rawEnv);

  if (!result.success) {
    const error = result.error as ZodError;
    const issues: Record<string, string[]> = {};

    for (const issue of error.issues) {
      const path = issue.path.join('.') || 'root';
      if (!issues[path]) {
        issues[path] = [];
      }
      issues[path].push(issue.message);
    }

    throw new ConfigValidationError(issues);
  }

  return result.data;
}

/**
 * Validates that a parsed configuration contains no development default secrets
 * or wildcard CORS origins when NODE_ENV === 'production'.
 */
export function assertProductionSecrets(config: AppConfig): AppConfig {
  const issues = findProductionSecretIssues(config);
  if (Object.keys(issues).length > 0) {
    throw new ConfigValidationError(issues);
  }
  return config;
}

/**
 * Loads and validates configuration from process.env, resolving Docker/K8s
 * `*_FILE` secret mounts before schema validation.
 */
export function loadConfig(): AppConfig {
  const { env, missingSecretFiles } = resolveSecretFiles(process.env);
  if (missingSecretFiles.length > 0) {
    const issues: Record<string, string[]> = {};
    for (const item of missingSecretFiles) {
      issues[item.envKey] = [`Secret file not readable at path: ${item.filePath}`];
    }
    throw new ConfigValidationError(issues);
  }

  return validateConfig(env);
}
