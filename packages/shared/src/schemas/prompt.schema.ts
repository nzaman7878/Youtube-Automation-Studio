import { z } from 'zod';
import { LlmProviderEnum } from '../config/env.schema.js';
import { AgentTypeSchema } from './ai.schema.js';

export const PromptVersionStatusEnum = z.enum(['DRAFT', 'ACTIVE', 'ARCHIVED']);
export type PromptVersionStatus = z.infer<typeof PromptVersionStatusEnum>;

export const PromptResponseFormatEnum = z.enum(['text', 'json']);
export type PromptResponseFormat = z.infer<typeof PromptResponseFormatEnum>;

export const PromptVariableSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(/^[a-zA-Z_][a-zA-Z0-9_]*$/, 'Variable name must be alphanumeric/underscore'),
  description: z.string().trim().max(240).optional(),
  required: z.boolean().default(true),
  defaultValue: z.string().optional(),
});

export type PromptVariable = z.infer<typeof PromptVariableSchema>;

export const PromptVersionSchema = z.object({
  version: z.number().int().positive(),
  systemPrompt: z.string().min(1),
  userPromptTemplate: z.string().min(1),
  variables: z.array(PromptVariableSchema).default([]),
  preferredProvider: LlmProviderEnum.optional(),
  preferredModel: z.string().trim().min(1).max(120).optional(),
  temperature: z.number().min(0).max(2).default(0.4),
  maxTokens: z.number().int().min(1).max(65536).default(2048),
  responseFormat: PromptResponseFormatEnum.default('json'),
  changelog: z.string().trim().max(500).optional(),
  status: PromptVersionStatusEnum.default('DRAFT'),
  createdByUserId: z.string().optional(),
  createdAt: z.date(),
});

export type PromptVersion = z.infer<typeof PromptVersionSchema>;

export const PromptKeySchema = z
  .string()
  .trim()
  .min(2)
  .max(80)
  .regex(
    /^[a-z0-9][a-z0-9._-]*$/,
    'Prompt key must be lowercase alphanumeric and may include dots, dashes, or underscores',
  );

function emptyObjectDefault<T extends z.ZodTypeAny>(schema: T) {
  return z.preprocess((val) => (val === undefined ? {} : val), schema);
}

export const CreatePromptTemplateRequestSchema = z.object({
  workspaceId: z.string().trim().min(1).optional(),
  key: PromptKeySchema,
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(500).optional(),
  agentType: AgentTypeSchema,
  systemPrompt: z.string().min(1, 'systemPrompt is required'),
  userPromptTemplate: z.string().min(1, 'userPromptTemplate is required'),
  variables: z.array(PromptVariableSchema).optional(),
  preferredProvider: LlmProviderEnum.optional(),
  preferredModel: z.string().trim().min(1).max(120).optional(),
  temperature: z.number().min(0).max(2).default(0.4),
  maxTokens: z.number().int().min(1).max(65536).default(2048),
  responseFormat: PromptResponseFormatEnum.default('json'),
  changelog: z.string().trim().max(500).optional(),
  activateImmediately: z.boolean().default(true),
});

export const CreatePromptVersionRequestSchema = z
  .object({
    workspaceId: z.string().trim().min(1).optional(),
    systemPrompt: z.string().min(1).optional(),
    userPromptTemplate: z.string().min(1).optional(),
    variables: z.array(PromptVariableSchema).optional(),
    preferredProvider: LlmProviderEnum.optional(),
    preferredModel: z.string().trim().min(1).max(120).optional(),
    temperature: z.number().min(0).max(2).optional(),
    maxTokens: z.number().int().min(1).max(65536).optional(),
    responseFormat: PromptResponseFormatEnum.optional(),
    changelog: z.string().trim().max(500).optional(),
    activateImmediately: z.boolean().default(false),
  })
  .refine(
    (d) =>
      d.systemPrompt !== undefined ||
      d.userPromptTemplate !== undefined ||
      d.variables !== undefined ||
      d.preferredProvider !== undefined ||
      d.preferredModel !== undefined ||
      d.temperature !== undefined ||
      d.maxTokens !== undefined ||
      d.responseFormat !== undefined,
    { message: 'At least one prompt property must be updated for a new version' },
  );

export const ActivatePromptVersionRequestSchema = emptyObjectDefault(
  z.object({
    workspaceId: z.string().trim().min(1).optional(),
  }),
);

export const SeedPromptsRequestSchema = emptyObjectDefault(
  z.object({
    workspaceId: z.string().trim().min(1).optional(),
  }),
);

export const RenderPromptRequestSchema = emptyObjectDefault(
  z.object({
    workspaceId: z.string().trim().min(1).optional(),
    version: z.coerce.number().int().positive().optional(),
    variables: z
      .record(z.union([z.string(), z.number(), z.boolean()]))
      .default({}),
  }),
);

export const ListPromptTemplatesQuerySchema = z.object({
  agentType: AgentTypeSchema.optional(),
  status: PromptVersionStatusEnum.optional(),
  search: z.string().trim().min(1).max(120).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export type CreatePromptTemplateInput = z.infer<typeof CreatePromptTemplateRequestSchema>;
export type CreatePromptVersionInput = z.infer<typeof CreatePromptVersionRequestSchema>;
export type ActivatePromptVersionInput = z.infer<
  typeof ActivatePromptVersionRequestSchema
>;
export type SeedPromptsInput = z.infer<typeof SeedPromptsRequestSchema>;
export type RenderPromptInput = z.infer<typeof RenderPromptRequestSchema>;
export type ListPromptTemplatesQueryInput = z.infer<
  typeof ListPromptTemplatesQuerySchema
>;

export type PromptVariableValues = Record<string, string | number | boolean | undefined>;

const PLACEHOLDER_REGEX = /\{\{\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*\}\}/g;

/**
 * Extracts unique `{{variable}}` names referenced inside a prompt template string.
 */
export function extractTemplateVariables(template: string): string[] {
  const found = new Set<string>();
  const matches = template.matchAll(PLACEHOLDER_REGEX);
  for (const match of matches) {
    if (match[1]) {
      found.add(match[1]);
    }
  }
  return Array.from(found);
}

/**
 * Automatically builds PromptVariable definitions if caller omitted explicit `variables`.
 */
export function inferPromptVariables(
  systemPrompt: string,
  userPromptTemplate: string,
): PromptVariable[] {
  const names = new Set([
    ...extractTemplateVariables(systemPrompt),
    ...extractTemplateVariables(userPromptTemplate),
  ]);
  return Array.from(names).map((name) => ({
    name,
    required: true,
  }));
}

/**
 * Renders `{{variable}}` placeholders and identifies any missing required variables.
 */
export function renderPromptString(
  template: string,
  values: PromptVariableValues = {},
  variableDefs: readonly PromptVariable[] = [],
): { rendered: string; missingRequired: string[] } {
  const defMap = new Map<string, PromptVariable>();
  for (const def of variableDefs) {
    defMap.set(def.name, def);
  }

  const referenced = extractTemplateVariables(template);
  const missingSet = new Set<string>();

  for (const def of variableDefs) {
    const provided = values[def.name];
    const hasValue =
      provided !== undefined && String(provided).length > 0;
    if (def.required && !hasValue && def.defaultValue === undefined) {
      missingSet.add(def.name);
    }
  }

  for (const name of referenced) {
    if (!defMap.has(name)) {
      const provided = values[name];
      if (provided === undefined || String(provided).length === 0) {
        missingSet.add(name);
      }
    }
  }

  const rendered = template.replace(PLACEHOLDER_REGEX, (rawMatch, varName: string) => {
    const provided = values[varName];
    if (provided !== undefined) {
      return String(provided);
    }
    const def = defMap.get(varName);
    if (def?.defaultValue !== undefined) {
      return def.defaultValue;
    }
    return rawMatch;
  });

  return {
    rendered,
    missingRequired: Array.from(missingSet),
  };
}
