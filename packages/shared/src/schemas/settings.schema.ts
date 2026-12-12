import { z } from 'zod';
import { PrivacyStatus, PrivacyStatusSchema } from './video.schema.js';
import { WorkspaceQuotaConfigSchema } from './workspace.schema.js';

export const WorkspaceKeyScopeEnum = z.enum([
  'videos:read',
  'videos:write',
  'analytics:read',
  'comments:moderate',
  'webhooks:trigger',
  'mcp:read',
]);
export type WorkspaceKeyScope = z.infer<typeof WorkspaceKeyScopeEnum>;

export const ExternalProviderKeyEnum = z.enum([
  'OPENAI',
  'ANTHROPIC',
  'GEMINI',
  'RESEND',
  'CUSTOM_WEBHOOK',
]);
export type ExternalProviderKey = z.infer<typeof ExternalProviderKeyEnum>;

export const WorkspacePreferencesSchema = z.object({
  defaultLanguage: z.string().trim().min(2).max(12).default('en'),
  timezone: z.string().trim().min(2).max(60).default('America/Los_Angeles'),
  defaultPrivacyStatus: PrivacyStatusSchema.default(PrivacyStatus.PRIVATE),
  defaultUploadChunkMb: z.coerce.number().int().min(1).max(64).default(8),
  autoGenerateCaptions: z.boolean().default(true),
  requireHitlApprovalForPublish: z.boolean().default(true),
  themePreference: z.enum(['dark', 'light', 'system']).default('dark'),
});

export const UpdateWorkspaceSettingsRequestSchema = z.object({
  workspaceName: z.string().trim().min(2).max(100).optional(),
  quotaConfig: WorkspaceQuotaConfigSchema.partial().optional(),
  preferences: WorkspacePreferencesSchema.partial().optional(),
});

export const CreateApiKeyRequestSchema = z.object({
  name: z.string().trim().min(2, 'API key name is required').max(80),
  scopes: z
    .array(WorkspaceKeyScopeEnum)
    .min(1, 'Select at least one permission scope')
    .max(6),
  expiresInDays: z.coerce.number().int().min(1).max(365).optional(),
});

export const UpsertProviderSecretRequestSchema = z.object({
  provider: ExternalProviderKeyEnum,
  label: z.string().trim().min(1, 'Provider label is required').max(80),
  secretValue: z
    .string()
    .trim()
    .min(8, 'Secret value must be at least 8 characters')
    .max(400),
});

export type WorkspacePreferences = z.infer<typeof WorkspacePreferencesSchema>;
export type UpdateWorkspaceSettingsInput = z.infer<
  typeof UpdateWorkspaceSettingsRequestSchema
>;
export type CreateApiKeyInput = z.infer<typeof CreateApiKeyRequestSchema>;
export type UpsertProviderSecretInput = z.infer<
  typeof UpsertProviderSecretRequestSchema
>;
