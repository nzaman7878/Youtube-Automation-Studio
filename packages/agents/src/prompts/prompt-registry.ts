import {
  renderPromptString,
  type AgentType,
  type LlmProvider,
  type PromptResponseFormat,
  type PromptVariable,
  type PromptVariableValues,
  type PromptVersion,
} from '@yt-studio/shared';
import {
  DEFAULT_AGENT_PROMPTS,
  type BuiltinPromptDefinition,
} from './default-prompts.js';

export interface RenderedPromptPayload {
  key: string;
  version: number;
  agentType: AgentType;
  source: 'builtin' | 'workspace';
  systemPrompt: string;
  userPrompt: string;
  preferredProvider?: LlmProvider;
  preferredModel?: string;
  temperature: number;
  maxTokens: number;
  responseFormat: PromptResponseFormat;
}

interface StoredPromptEntry {
  key: string;
  name: string;
  description?: string;
  agentType: AgentType;
  activeVersion: number;
  versions: PromptVersion[];
}

function toVersionEntry(def: BuiltinPromptDefinition): PromptVersion {
  return {
    version: def.version,
    systemPrompt: def.systemPrompt,
    userPromptTemplate: def.userPromptTemplate,
    variables: def.variables,
    preferredProvider: def.preferredProvider,
    preferredModel: def.preferredModel,
    temperature: def.temperature,
    maxTokens: def.maxTokens,
    responseFormat: def.responseFormat,
    changelog: 'Builtin seed version',
    status: 'ACTIVE',
    createdAt: new Date(0),
  };
}

/**
 * Renders both system and user templates together and throws if any required variable is missing.
 */
export function renderPromptPair(params: {
  key: string;
  agentType: AgentType;
  source: 'builtin' | 'workspace';
  versionEntry: PromptVersion;
  variables?: PromptVariableValues;
}): RenderedPromptPayload {
  const sys = renderPromptString(
    params.versionEntry.systemPrompt,
    params.variables,
    params.versionEntry.variables,
  );
  const usr = renderPromptString(
    params.versionEntry.userPromptTemplate,
    params.variables,
    params.versionEntry.variables,
  );

  const missing = Array.from(
    new Set([...sys.missingRequired, ...usr.missingRequired]),
  );
  if (missing.length > 0) {
    throw new Error(
      `Missing required prompt variable(s) for '${params.key}' v${params.versionEntry.version}: ${missing.join(', ')}`,
    );
  }

  return {
    key: params.key,
    version: params.versionEntry.version,
    agentType: params.agentType,
    source: params.source,
    systemPrompt: sys.rendered,
    userPrompt: usr.rendered,
    preferredProvider: params.versionEntry.preferredProvider,
    preferredModel: params.versionEntry.preferredModel,
    temperature: params.versionEntry.temperature,
    maxTokens: params.versionEntry.maxTokens,
    responseFormat: params.versionEntry.responseFormat,
  };
}

/**
 * In-memory versioned prompt registry pre-loaded with default agent prompt definitions.
 */
export class InMemoryPromptRegistry {
  private readonly templates = new Map<string, StoredPromptEntry>();

  constructor(seedDefaults = true) {
    if (seedDefaults) {
      for (const def of DEFAULT_AGENT_PROMPTS) {
        this.registerBuiltin(def);
      }
    }
  }

  public registerBuiltin(def: BuiltinPromptDefinition): void {
    this.templates.set(def.key, {
      key: def.key,
      name: def.name,
      description: def.description,
      agentType: def.agentType,
      activeVersion: def.version,
      versions: [toVersionEntry(def)],
    });
  }

  public addVersion(
    key: string,
    patch: {
      systemPrompt?: string;
      userPromptTemplate?: string;
      variables?: PromptVariable[];
      preferredProvider?: LlmProvider;
      preferredModel?: string;
      temperature?: number;
      maxTokens?: number;
      responseFormat?: PromptResponseFormat;
      changelog?: string;
      activateImmediately?: boolean;
    },
  ): PromptVersion {
    const existing = this.templates.get(key);
    if (!existing) {
      throw new Error(`Prompt key '${key}' not found in registry`);
    }

    const prev =
      existing.versions.find((v) => v.version === existing.activeVersion) ??
      existing.versions[existing.versions.length - 1]!;
    const nextNum =
      existing.versions.reduce((max, v) => Math.max(max, v.version), 0) + 1;
    const activate = Boolean(patch.activateImmediately);

    if (activate) {
      for (const v of existing.versions) {
        if (v.status === 'ACTIVE') v.status = 'ARCHIVED';
      }
      existing.activeVersion = nextNum;
    }

    const nextVersion: PromptVersion = {
      version: nextNum,
      systemPrompt: patch.systemPrompt ?? prev.systemPrompt,
      userPromptTemplate: patch.userPromptTemplate ?? prev.userPromptTemplate,
      variables: patch.variables ?? prev.variables,
      preferredProvider: patch.preferredProvider ?? prev.preferredProvider,
      preferredModel: patch.preferredModel ?? prev.preferredModel,
      temperature: patch.temperature ?? prev.temperature,
      maxTokens: patch.maxTokens ?? prev.maxTokens,
      responseFormat: patch.responseFormat ?? prev.responseFormat,
      changelog: patch.changelog,
      status: activate ? 'ACTIVE' : 'DRAFT',
      createdAt: new Date(),
    };
    existing.versions.push(nextVersion);
    return nextVersion;
  }

  public activateVersion(key: string, version: number): PromptVersion {
    const existing = this.templates.get(key);
    if (!existing) {
      throw new Error(`Prompt key '${key}' not found in registry`);
    }
    const target = existing.versions.find((v) => v.version === version);
    if (!target) {
      throw new Error(`Version ${version} not found for prompt '${key}'`);
    }

    for (const v of existing.versions) {
      if (v.status === 'ACTIVE') v.status = 'ARCHIVED';
    }
    target.status = 'ACTIVE';
    existing.activeVersion = version;
    return target;
  }

  public resolve(
    key: string,
    version?: number,
  ): { agentType: AgentType; versionEntry: PromptVersion } {
    const existing = this.templates.get(key);
    if (!existing) {
      throw new Error(`Prompt key '${key}' not registered`);
    }
    const targetVer = version ?? existing.activeVersion;
    const versionEntry = existing.versions.find((v) => v.version === targetVer);
    if (!versionEntry) {
      throw new Error(`Version ${targetVer} not found for prompt '${key}'`);
    }
    return { agentType: existing.agentType, versionEntry };
  }

  public render(
    key: string,
    variables: PromptVariableValues = {},
    version?: number,
  ): RenderedPromptPayload {
    const { agentType, versionEntry } = this.resolve(key, version);
    return renderPromptPair({
      key,
      agentType,
      source: 'builtin',
      versionEntry,
      variables,
    });
  }

  public listKeys(): string[] {
    return Array.from(this.templates.keys());
  }
}

export const defaultPromptRegistry = new InMemoryPromptRegistry(true);
