import { type QueryFilter } from 'mongoose';
import { type AuditAction, type AuditTarget } from '@yt-studio/shared';
import { AuditLogModel, type IAuditLogDocument } from '../models/audit-log.model.js';

export interface CreateAuditLogRecord {
  workspaceId?: string;
  userId?: string;
  action: AuditAction;
  targetType: AuditTarget;
  targetId: string;
  ipAddress?: string;
  userAgent?: string;
  previousState?: Record<string, unknown>;
  newState?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
}

export interface AuditLogFilter {
  action?: AuditAction;
  targetType?: AuditTarget;
  targetId?: string;
  userId?: string;
  from?: Date;
  to?: Date;
  page?: number;
  limit?: number;
}

export interface AuditLogPage {
  data: IAuditLogDocument[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface IAuditLogRepository {
  createEntry(data: CreateAuditLogRecord): Promise<IAuditLogDocument>;
  findById(id: string): Promise<IAuditLogDocument | null>;
  findManyByWorkspace(workspaceId: string, filter?: AuditLogFilter): Promise<AuditLogPage>;
}

/**
 * Strictly append-only repository for immutable audit log entries.
 */
export class AuditLogRepository implements IAuditLogRepository {
  public async createEntry(data: CreateAuditLogRecord): Promise<IAuditLogDocument> {
    const doc = new AuditLogModel(data);
    return doc.save();
  }

  public async findById(id: string): Promise<IAuditLogDocument | null> {
    return AuditLogModel.findById(id).exec();
  }

  public async findManyByWorkspace(
    workspaceId: string,
    filter: AuditLogFilter = {},
  ): Promise<AuditLogPage> {
    const page = Math.max(1, filter.page ?? 1);
    const limit = Math.max(1, Math.min(100, filter.limit ?? 20));
    const skip = (page - 1) * limit;

    const query: QueryFilter<IAuditLogDocument> = { workspaceId };
    if (filter.action) query.action = filter.action;
    if (filter.targetType) query.targetType = filter.targetType;
    if (filter.targetId) query.targetId = filter.targetId;
    if (filter.userId) query.userId = filter.userId;

    if (filter.from || filter.to) {
      const range: Record<string, Date> = {};
      if (filter.from) range.$gte = filter.from;
      if (filter.to) range.$lte = filter.to;
      query.createdAt = range;
    }

    const [data, total] = await Promise.all([
      AuditLogModel.find(query).sort({ createdAt: -1 }).skip(skip).limit(limit).exec(),
      AuditLogModel.countDocuments(query).exec(),
    ]);

    return {
      data,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }
}

export const auditLogRepository = new AuditLogRepository();
