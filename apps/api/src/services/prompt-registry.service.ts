import {
  AuditAction,
  AuditTarget,
  inferPromptVariables,
  type CreatePromptTemplateInput,
  type CreatePromptVersionInput,
  type ListPromptTemplatesQueryInput,
  type PromptVersion,
  type RenderPromptInput,
} from '@yt-studio/shared';
import {
  DEFAULT_AGENT_PROMPTS,
  defaultPromptRegistry,
  renderPromptPair,
  type RenderedPromptPayload,
} from '@yt-studio/agents';
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
} from '../errors/app-error.js';
import { type IPromptTemplateDocument } from '../models/prompt-template.model.js';
import {
  promptTemplateRepository,
  type IPromptTemplateRepository,
} from '../repositories/prompt-template.repository.js';
import { auditService, type IAuditService } from './audit.service.js';
import { type WorkspaceAuditContext } from './workspace.service.js';

export type SerializedPromptTemplate = Record<string, unknown>;

function serializeTemplate(doc: IPromptTemplateDocument): SerializedPromptTemplate {
  return (typeof doc.toJSON === 'function' ? doc.toJSON() : doc) as SerializedPromptTemplate;
}

function isObjectIdHex(value: string): boolean {
  return /^[a-f0-9]{24}$/i.test(value);
}

export class PromptRegistryService {
  private readonly repo: IPromptTemplateRepository;
  private readonly audit: IAuditService;
  private readonly nowProvider: () => Date;

  constructor(deps?: {
    repo?: IPromptTemplateRepository;
    audit?: IAuditService;
    nowProvider?: () => Date;
  }) {
    this.repo = deps?.repo ?? promptTemplateRepository;
    this.audit = deps?.audit ?? auditService;
    this.nowProvider = deps?.nowProvider ?? (() => new Date());
  }

  private async resolveTemplateDoc(
    workspaceId: string,
    keyOrId: string,
  ): Promise<IPromptTemplateDocument | null> {
    if (isObjectIdHex(keyOrId)) {
      const byId = await this.repo.findByIdInWorkspace(workspaceId, keyOrId);
      if (byId) return byId;
    }
    return this.repo.findByKeyInWorkspace(workspaceId, keyOrId);
  }

  public async createPrompt(
    workspaceId: string,
    input: CreatePromptTemplateInput,
    auditContext?: WorkspaceAuditContext,
  ): Promise<SerializedPromptTemplate> {
    const existing = await this.repo.findByKeyInWorkspace(workspaceId, input.key);
    if (existing) {
      throw new ConflictError(`Prompt template key '${input.key}' already exists in workspace`);
    }

    const variables =
      input.variables && input.variables.length > 0
        ? input.variables
        : inferPromptVariables(input.systemPrompt, input.userPromptTemplate);

    const activate = input.activateImmediately ?? true;
    const initialVersion: PromptVersion = {
      version: 1,
      systemPrompt: input.systemPrompt,
      userPromptTemplate: input.userPromptTemplate,
      variables,
      preferredProvider: input.preferredProvider,
      preferredModel: input.preferredModel,
      temperature: input.temperature ?? 0.4,
      maxTokens: input.maxTokens ?? 2048,
      responseFormat: input.responseFormat ?? 'json',
      changelog: input.changelog ?? 'Initial version',
      status: activate ? 'ACTIVE' : 'DRAFT',
      createdByUserId: auditContext?.actorUserId,
      createdAt: this.nowProvider(),
    };

    const created = await this.repo.createTemplate({
      workspaceId,
      key: input.key,
      name: input.name,
      description: input.description,
      agentType: input.agentType,
      activeVersion: activate ? 1 : 0,
      latestVersion: 1,
      versions: [initialVersion],
    });

    await this.audit.recordSafe({
      workspaceId,
      userId: auditContext?.actorUserId,
      action: AuditAction.CREATE,
      targetType: AuditTarget.WORKFLOW,
      targetId: String(created._id),
      ipAddress: auditContext?.ipAddress,
      userAgent: auditContext?.userAgent,
      newState: {
        key: created.key,
        agentType: created.agentType,
        activeVersion: created.activeVersion,
        latestVersion: created.latestVersion,
      },
      metadata: { event: 'PROMPT_TEMPLATE_CREATED' },
    });

    return serializeTemplate(created);
  }

  public async listPrompts(
    workspaceId: string,
    query: Partial<ListPromptTemplatesQueryInput> = {},
  ): Promise<{
    prompts: SerializedPromptTemplate[];
    pagination: { total: number; page: number; limit: number; totalPages: number };
  }> {
    const page = await this.repo.listByWorkspace(workspaceId, query);
    return {
      prompts: page.data.map(serializeTemplate),
      pagination: {
        total: page.total,
        page: page.page,
        limit: page.limit,
        totalPages: page.totalPages,
      },
    };
  }

  public async getPrompt(
    workspaceId: string,
    keyOrId: string,
  ): Promise<SerializedPromptTemplate> {
    const doc = await this.resolveTemplateDoc(workspaceId, keyOrId);
    if (!doc) {
      throw new NotFoundError('Prompt template not found in workspace');
    }
    return serializeTemplate(doc);
  }

  public async addVersion(
    workspaceId: string,
    keyOrId: string,
    input: CreatePromptVersionInput,
    auditContext?: WorkspaceAuditContext,
  ): Promise<SerializedPromptTemplate> {
    const doc = await this.resolveTemplateDoc(workspaceId, keyOrId);
    if (!doc) {
      throw new NotFoundError('Prompt template not found in workspace');
    }

    const base =
      doc.versions.find((v) => v.version === doc.activeVersion) ??
      doc.versions[doc.versions.length - 1];
    if (!base) {
      throw new NotFoundError('No base prompt version found');
    }

    const nextSystem = input.systemPrompt ?? base.systemPrompt;
    const nextUser = input.userPromptTemplate ?? base.userPromptTemplate;
    const nextVariables =
      input.variables ??
      (input.systemPrompt !== undefined || input.userPromptTemplate !== undefined
        ? inferPromptVariables(nextSystem, nextUser)
        : base.variables);

    const nextNumber = doc.latestVersion + 1;
    const activate = Boolean(input.activateImmediately);

    const nextVersion: PromptVersion = {
      version: nextNumber,
      systemPrompt: nextSystem,
      userPromptTemplate: nextUser,
      variables: nextVariables,
      preferredProvider: input.preferredProvider ?? base.preferredProvider,
      preferredModel: input.preferredModel ?? base.preferredModel,
      temperature: input.temperature ?? base.temperature,
      maxTokens: input.maxTokens ?? base.maxTokens,
      responseFormat: input.responseFormat ?? base.responseFormat,
      changelog: input.changelog,
      status: activate ? 'ACTIVE' : 'DRAFT',
      createdByUserId: auditContext?.actorUserId,
      createdAt: this.nowProvider(),
    };

    const updated = await this.repo.appendVersionInWorkspace(
      workspaceId,
      String(doc._id),
      nextVersion,
      activate,
    );

    await this.audit.recordSafe({
      workspaceId,
      userId: auditContext?.actorUserId,
      action: AuditAction.UPDATE,
      targetType: AuditTarget.WORKFLOW,
      targetId: String(doc._id),
      ipAddress: auditContext?.ipAddress,
      userAgent: auditContext?.userAgent,
      previousState: { latestVersion: doc.latestVersion, activeVersion: doc.activeVersion },
      newState: {
        latestVersion: nextNumber,
        activeVersion: activate ? nextNumber : doc.activeVersion,
      },
      metadata: { event: 'PROMPT_VERSION_CREATED', changelog: input.changelog },
    });

    return serializeTemplate(updated ?? doc);
  }

  public async activateVersion(
    workspaceId: string,
    keyOrId: string,
    version: number,
    auditContext?: WorkspaceAuditContext,
  ): Promise<SerializedPromptTemplate> {
    const doc = await this.resolveTemplateDoc(workspaceId, keyOrId);
    if (!doc) {
      throw new NotFoundError('Prompt template not found in workspace');
    }

    if (!doc.versions.some((v) => v.version === version)) {
      throw new NotFoundError(`Prompt version v${version} not found for '${doc.key}'`);
    }

    const updated = await this.repo.activateVersionInWorkspace(
      workspaceId,
      String(doc._id),
      version,
    );

    await this.audit.recordSafe({
      workspaceId,
      userId: auditContext?.actorUserId,
      action: AuditAction.UPDATE,
      targetType: AuditTarget.WORKFLOW,
      targetId: String(doc._id),
      ipAddress: auditContext?.ipAddress,
      userAgent: auditContext?.userAgent,
      previousState: { activeVersion: doc.activeVersion },
      newState: { activeVersion: version },
      metadata: { event: 'PROMPT_VERSION_ACTIVATED', key: doc.key },
    });

    return serializeTemplate(updated ?? doc);
  }

  public async renderPrompt(
    workspaceId: string,
    keyOrId: string,
    input: Partial<RenderPromptInput> = {},
  ): Promise<RenderedPromptPayload> {
    const doc = await this.resolveTemplateDoc(workspaceId, keyOrId);
    if (doc) {
      const targetVersionNumber =
        input.version ??
        (doc.activeVersion > 0 ? doc.activeVersion : doc.latestVersion);
      const versionEntry = doc.versions.find((v) => v.version === targetVersionNumber);
      if (!versionEntry) {
        throw new NotFoundError(
          `Prompt version v${targetVersionNumber} not found for '${doc.key}'`,
        );
      }

      try {
        return renderPromptPair({
          key: doc.key,
          agentType: doc.agentType,
          source: 'workspace',
          versionEntry,
          variables: input.variables,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Prompt rendering failed';
        throw new BadRequestError(msg);
      }
    }

    try {
      return defaultPromptRegistry.render(keyOrId, input.variables, input.version);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Prompt resolution failed';
      if (msg.startsWith('Missing required prompt variable')) {
        throw new BadRequestError(msg);
      }
      throw new NotFoundError(msg);
    }
  }

  public async seedDefaultPrompts(
    workspaceId: string,
    auditContext?: WorkspaceAuditContext,
  ): Promise<SerializedPromptTemplate[]> {
    const results: SerializedPromptTemplate[] = [];
    for (const def of DEFAULT_AGENT_PROMPTS) {
      const existing = await this.repo.findByKeyInWorkspace(workspaceId, def.key);
      if (existing) {
        results.push(serializeTemplate(existing));
      } else {
        results.push(
          await this.createPrompt(
            workspaceId,
            {
              key: def.key,
              name: def.name,
              description: def.description,
              agentType: def.agentType,
              systemPrompt: def.systemPrompt,
              userPromptTemplate: def.userPromptTemplate,
              variables: def.variables,
              preferredProvider: def.preferredProvider,
              preferredModel: def.preferredModel,
              temperature: def.temperature,
              maxTokens: def.maxTokens,
              responseFormat: def.responseFormat,
              changelog: 'Builtin seed v1',
              activateImmediately: true,
            },
            auditContext,
          ),
        );
      }
    }
    return results;
  }

  public async deletePrompt(
    workspaceId: string,
    keyOrId: string,
    auditContext?: WorkspaceAuditContext,
  ): Promise<{ id: string; deleted: boolean }> {
    const doc = await this.resolveTemplateDoc(workspaceId, keyOrId);
    if (!doc) {
      throw new NotFoundError('Prompt template not found in workspace');
    }

    const templateId = String(doc._id);
    await this.repo.softDeleteInWorkspace(workspaceId, templateId);

    await this.audit.recordSafe({
      workspaceId,
      userId: auditContext?.actorUserId,
      action: AuditAction.DELETE,
      targetType: AuditTarget.WORKFLOW,
      targetId: templateId,
      ipAddress: auditContext?.ipAddress,
      userAgent: auditContext?.userAgent,
      previousState: { key: doc.key },
      metadata: { event: 'PROMPT_TEMPLATE_DELETED' },
    });

    return { id: templateId, deleted: true };
  }
}

export const promptRegistryService = new PromptRegistryService();
