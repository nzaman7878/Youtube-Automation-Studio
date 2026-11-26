import mongoose from 'mongoose';
import { type AuditLogQueryInput } from '@yt-studio/shared';
import { logger } from '../logger/index.js';
import {
  AuditLogRepository,
  auditLogRepository,
  type AuditLogPage,
  type CreateAuditLogRecord,
  type IAuditLogRepository,
} from '../repositories/audit-log.repository.js';

const SENSITIVE_KEY_PATTERN =
  /^(password|passwordHash|token|tokenHash|accessToken|refreshToken|secret|apiKey|authorization|cookie|encryptionKey|iv|ciphertext|tag|accessTokenEncrypted|refreshTokenEncrypted)$/i;

/**
 * Recursively scrubs sensitive credential fields before writing audit state diffs or metadata.
 */
export function sanitizeAuditPayload(
  input?: Record<string, unknown>,
  depth = 0,
): Record<string, unknown> | undefined {
  if (!input || depth > 6) {
    return input;
  }

  const sanitized: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    if (SENSITIVE_KEY_PATTERN.test(key)) {
      sanitized[key] = '[REDACTED]';
      continue;
    }

    if (Array.isArray(value)) {
      sanitized[key] = value.map((item) =>
        item && typeof item === 'object' && !(item instanceof Date)
          ? sanitizeAuditPayload(item as Record<string, unknown>, depth + 1)
          : item,
      );
      continue;
    }

    if (value && typeof value === 'object' && !(value instanceof Date)) {
      sanitized[key] = sanitizeAuditPayload(value as Record<string, unknown>, depth + 1);
      continue;
    }

    sanitized[key] = value;
  }

  return sanitized;
}

export interface AuditLogListResult {
  items: Array<Record<string, unknown>>;
  pagination: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  };
}

export interface IAuditService {
  record(input: CreateAuditLogRecord): Promise<Record<string, unknown>>;
  recordSafe(input: CreateAuditLogRecord): Promise<Record<string, unknown> | null>;
  listWorkspaceLogs(workspaceId: string, query?: AuditLogQueryInput): Promise<AuditLogListResult>;
}

export class AuditService implements IAuditService {
  private readonly repo: IAuditLogRepository;

  constructor(repo: IAuditLogRepository = auditLogRepository) {
    this.repo = repo;
  }

  public async record(input: CreateAuditLogRecord): Promise<Record<string, unknown>> {
    const created = await this.repo.createEntry({
      ...input,
      previousState: sanitizeAuditPayload(input.previousState),
      newState: sanitizeAuditPayload(input.newState),
      metadata: sanitizeAuditPayload(input.metadata),
    });
    return created.toJSON() as Record<string, unknown>;
  }

  /**
   * Non-blocking audit persistence helper.
   * When using the default Mongoose repository without a connected MongoDB session (e.g. unit tests),
   * skips Mongoose buffering so primary auth/workspace operations remain fast and deterministic.
   */
  public async recordSafe(input: CreateAuditLogRecord): Promise<Record<string, unknown> | null> {
    if (this.repo instanceof AuditLogRepository && mongoose.connection.readyState !== 1) {
      logger.debug(
        { action: input.action, targetType: input.targetType, targetId: input.targetId },
        'Skipping Mongo audit persistence because database connection is inactive',
      );
      return null;
    }

    try {
      return await this.record(input);
    } catch (err) {
      logger.warn(
        { err, action: input.action, targetType: input.targetType, targetId: input.targetId },
        'Non-fatal failure recording audit log entry',
      );
      return null;
    }
  }

  public async listWorkspaceLogs(
    workspaceId: string,
    query: AuditLogQueryInput = { page: 1, limit: 20 },
  ): Promise<AuditLogListResult> {
    const result: AuditLogPage = await this.repo.findManyByWorkspace(workspaceId, query);
    return {
      items: result.data.map((doc) => doc.toJSON() as Record<string, unknown>),
      pagination: {
        total: result.total,
        page: result.page,
        limit: result.limit,
        totalPages: result.totalPages,
      },
    };
  }
}

export const auditService = new AuditService();
