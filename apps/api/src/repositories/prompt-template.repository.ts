import { type QueryFilter } from 'mongoose';
import {
  AgentType,
  type ListPromptTemplatesQueryInput,
  type PromptVersion,
} from '@yt-studio/shared';
import { BaseRepository, type PaginatedResult } from './base.repository.js';
import {
  PromptTemplateModel,
  type IPromptTemplateDocument,
} from '../models/prompt-template.model.js';

export interface CreatePromptTemplateRecord {
  workspaceId: string;
  key: string;
  name: string;
  description?: string;
  agentType: AgentType;
  activeVersion: number;
  latestVersion: number;
  versions: PromptVersion[];
}

export interface IPromptTemplateRepository {
  createTemplate(data: CreatePromptTemplateRecord): Promise<IPromptTemplateDocument>;
  findByIdInWorkspace(
    workspaceId: string,
    templateId: string,
  ): Promise<IPromptTemplateDocument | null>;
  findByKeyInWorkspace(
    workspaceId: string,
    key: string,
  ): Promise<IPromptTemplateDocument | null>;
  listByWorkspace(
    workspaceId: string,
    query?: Partial<ListPromptTemplatesQueryInput>,
  ): Promise<PaginatedResult<IPromptTemplateDocument>>;
  appendVersionInWorkspace(
    workspaceId: string,
    templateId: string,
    versionEntry: PromptVersion,
    activate: boolean,
  ): Promise<IPromptTemplateDocument | null>;
  activateVersionInWorkspace(
    workspaceId: string,
    templateId: string,
    targetVersion: number,
  ): Promise<IPromptTemplateDocument | null>;
  softDeleteInWorkspace(
    workspaceId: string,
    templateId: string,
  ): Promise<IPromptTemplateDocument | null>;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export class PromptTemplateRepository
  extends BaseRepository<IPromptTemplateDocument>
  implements IPromptTemplateRepository
{
  constructor() {
    super(PromptTemplateModel);
  }

  public async createTemplate(
    data: CreatePromptTemplateRecord,
  ): Promise<IPromptTemplateDocument> {
    return this.create({
      ...data,
      isDeleted: false,
    });
  }

  public async findByIdInWorkspace(
    workspaceId: string,
    templateId: string,
  ): Promise<IPromptTemplateDocument | null> {
    return this.model
      .findOne({ _id: templateId, workspaceId, isDeleted: false })
      .exec();
  }

  public async findByKeyInWorkspace(
    workspaceId: string,
    key: string,
  ): Promise<IPromptTemplateDocument | null> {
    return this.model.findOne({ workspaceId, key, isDeleted: false }).exec();
  }

  public async listByWorkspace(
    workspaceId: string,
    query: Partial<ListPromptTemplatesQueryInput> = {},
  ): Promise<PaginatedResult<IPromptTemplateDocument>> {
    const filter: QueryFilter<IPromptTemplateDocument> = {
      workspaceId,
      isDeleted: false,
    };

    if (query.agentType) filter.agentType = query.agentType;
    if (query.status) {
      filter['versions.status'] = query.status;
    }
    if (query.search) {
      const pattern = new RegExp(escapeRegExp(query.search), 'i');
      filter.$or = [{ key: pattern }, { name: pattern }, { description: pattern }];
    }

    return this.findMany(filter, {
      page: query.page,
      limit: query.limit,
      sort: { updatedAt: -1, createdAt: -1 },
    });
  }

  public async appendVersionInWorkspace(
    workspaceId: string,
    templateId: string,
    versionEntry: PromptVersion,
    activate: boolean,
  ): Promise<IPromptTemplateDocument | null> {
    const existing = await this.findByIdInWorkspace(workspaceId, templateId);
    if (!existing) return null;

    if (activate) {
      for (const v of existing.versions) {
        if (v.status === 'ACTIVE') v.status = 'ARCHIVED';
      }
      existing.activeVersion = versionEntry.version;
    }

    existing.latestVersion = versionEntry.version;
    existing.versions.push(versionEntry);
    return existing.save();
  }

  public async activateVersionInWorkspace(
    workspaceId: string,
    templateId: string,
    targetVersion: number,
  ): Promise<IPromptTemplateDocument | null> {
    const existing = await this.findByIdInWorkspace(workspaceId, templateId);
    if (!existing) return null;

    const target = existing.versions.find((v) => v.version === targetVersion);
    if (!target) return null;

    for (const v of existing.versions) {
      if (v.status === 'ACTIVE') v.status = 'ARCHIVED';
    }
    target.status = 'ACTIVE';
    existing.activeVersion = targetVersion;
    return existing.save();
  }

  public async softDeleteInWorkspace(
    workspaceId: string,
    templateId: string,
  ): Promise<IPromptTemplateDocument | null> {
    const existing = await this.findByIdInWorkspace(workspaceId, templateId);
    if (!existing) return null;
    existing.isDeleted = true;
    existing.deletedAt = new Date();
    return existing.save();
  }
}

export const promptTemplateRepository = new PromptTemplateRepository();
