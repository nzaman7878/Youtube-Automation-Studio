import {
  AgentType,
  VideoPipelineStatus,
  type LlmProvider,
  type TokenUsage,
} from '@yt-studio/shared';

export type LlmMessageRole = 'system' | 'user' | 'assistant';

export interface LlmChatMessage {
  role: LlmMessageRole;
  content: string;
}

export type LlmResponseFormat = 'text' | 'json';

export interface LlmGenerateRequest {
  messages: LlmChatMessage[];
  systemPrompt?: string;
  model?: string;
  temperature?: number;
  maxTokens?: number;
  responseFormat?: LlmResponseFormat;
  timeoutMs?: number;
  metadata?: Record<string, unknown>;
}

export interface RawLlmProviderResponse {
  content: string;
  model: string;
  tokenUsage: TokenUsage;
  finishReason?: string;
  raw?: unknown;
}

export interface LlmGenerateResponse extends RawLlmProviderResponse {
  provider: LlmProvider;
  structured?: Record<string, unknown>;
  costUsd: number;
  latencyMs: number;
}

export interface LlmInvocationContext {
  workspaceId: string;
  channelId?: string;
  videoId?: string;
  agentType: AgentType;
  stage?: VideoPipelineStatus;
  preferredProvider?: LlmProvider;
}

export interface LlmInvocationAuditRecord {
  workspaceId: string;
  channelId?: string;
  videoId?: string;
  agentType: AgentType;
  stage?: VideoPipelineStatus;
  provider: LlmProvider;
  model: string;
  promptSnapshot: string;
  completionOutput: string;
  structuredOutput?: Record<string, unknown>;
  tokenUsage: TokenUsage;
  costUsd: number;
  latencyMs: number;
  status: 'SUCCEEDED' | 'FAILED';
  errorMessage?: string;
}

export interface ILlmProviderAdapter {
  readonly provider: LlmProvider;
  readonly defaultModel: string;
  isConfigured(): boolean;
  generate(request: LlmGenerateRequest): Promise<RawLlmProviderResponse>;
}

export type FetchLike = typeof fetch;

export class LlmProviderError extends Error {
  public readonly provider: LlmProvider;
  public readonly statusCode?: number;
  public readonly code: string;
  public readonly retryable: boolean;

  constructor(params: {
    provider: LlmProvider;
    message: string;
    code: string;
    retryable: boolean;
    statusCode?: number;
  }) {
    super(params.message);
    this.name = 'LlmProviderError';
    this.provider = params.provider;
    this.statusCode = params.statusCode;
    this.code = params.code;
    this.retryable = params.retryable;
  }
}
