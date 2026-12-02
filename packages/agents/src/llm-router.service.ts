import {
  DEFAULT_LLM_MODELS,
  calculateLlmCostUsd,
  type AppConfig,
  type LlmProvider,
} from '@yt-studio/shared';
import {
  LlmProviderError,
  type FetchLike,
  type ILlmProviderAdapter,
  type LlmGenerateRequest,
  type LlmGenerateResponse,
  type LlmInvocationAuditRecord,
  type LlmInvocationContext,
} from './types.js';
import { AnthropicProviderAdapter } from './providers/anthropic.provider.js';
import { GeminiProviderAdapter } from './providers/gemini.provider.js';
import { tryParseStructuredJson } from './providers/http-helpers.js';
import { OpenAiProviderAdapter } from './providers/openai.provider.js';

export type LlmAuditHook = (record: LlmInvocationAuditRecord) => Promise<void> | void;

export interface LlmProviderStatusSnapshot {
  provider: LlmProvider;
  configured: boolean;
  defaultModel: string;
  isDefault: boolean;
}

function buildPromptSnapshot(request: LlmGenerateRequest): string {
  const parts: string[] = [];
  if (request.systemPrompt) {
    parts.push(`[system]\n${request.systemPrompt}`);
  }
  for (const msg of request.messages) {
    parts.push(`[${msg.role}]\n${msg.content}`);
  }
  return parts.join('\n\n');
}

function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class LlmClientRouter {
  private readonly adapters = new Map<LlmProvider, ILlmProviderAdapter>();
  private readonly defaultProvider: LlmProvider;
  private readonly fallbackOrder: LlmProvider[];
  private readonly maxRetriesPerProvider: number;
  private readonly retryDelayMs: number;
  private readonly onAuditRecord?: LlmAuditHook;
  private readonly nowProvider: () => number;

  constructor(options?: {
    adapters?: Partial<Record<LlmProvider, ILlmProviderAdapter>>;
    defaultProvider?: LlmProvider;
    fallbackOrder?: LlmProvider[];
    maxRetriesPerProvider?: number;
    retryDelayMs?: number;
    onAuditRecord?: LlmAuditHook;
    nowProvider?: () => number;
  }) {
    this.defaultProvider = options?.defaultProvider ?? 'gemini';
    this.fallbackOrder = options?.fallbackOrder ?? ['gemini', 'openai', 'anthropic'];
    this.maxRetriesPerProvider = Math.max(0, options?.maxRetriesPerProvider ?? 1);
    this.retryDelayMs = Math.max(0, options?.retryDelayMs ?? 250);
    this.onAuditRecord = options?.onAuditRecord;
    this.nowProvider = options?.nowProvider ?? (() => Date.now());

    if (options?.adapters) {
      for (const [provider, adapter] of Object.entries(options.adapters)) {
        if (adapter) {
          this.adapters.set(provider as LlmProvider, adapter);
        }
      }
    }
  }

  public registerAdapter(adapter: ILlmProviderAdapter): void {
    this.adapters.set(adapter.provider, adapter);
  }

  public getAdapter(provider: LlmProvider): ILlmProviderAdapter | undefined {
    return this.adapters.get(provider);
  }

  public listProviderStatus(): LlmProviderStatusSnapshot[] {
    const providers: LlmProvider[] = ['gemini', 'openai', 'anthropic'];
    return providers.map((provider) => {
      const adapter = this.adapters.get(provider);
      return {
        provider,
        configured: adapter ? adapter.isConfigured() : false,
        defaultModel: adapter?.defaultModel ?? DEFAULT_LLM_MODELS[provider],
        isDefault: provider === this.defaultProvider,
      };
    });
  }

  private resolveCandidates(preferredProvider?: LlmProvider): ILlmProviderAdapter[] {
    const orderedKeys: LlmProvider[] = [];
    const seen = new Set<LlmProvider>();
    const seed = [
      ...(preferredProvider ? [preferredProvider] : []),
      this.defaultProvider,
      ...this.fallbackOrder,
    ];

    for (const p of seed) {
      if (!seen.has(p)) {
        seen.add(p);
        orderedKeys.push(p);
      }
    }

    const configured: ILlmProviderAdapter[] = [];
    for (const key of orderedKeys) {
      const adapter = this.adapters.get(key);
      if (adapter && adapter.isConfigured()) {
        configured.push(adapter);
      }
    }

    if (configured.length === 0) {
      throw new LlmProviderError({
        provider: preferredProvider ?? this.defaultProvider,
        code: 'LLM_NO_CONFIGURED_PROVIDER',
        message: 'No configured LLM provider adapters are available',
        retryable: false,
      });
    }

    return configured;
  }

  private async safeEmitAudit(
    record: LlmInvocationAuditRecord,
    overrideHook?: LlmAuditHook,
  ): Promise<void> {
    const hook = overrideHook ?? this.onAuditRecord;
    if (!hook) return;
    await hook(record);
  }

  public async generate(
    request: LlmGenerateRequest,
    context: LlmInvocationContext,
    overrideAuditHook?: LlmAuditHook,
  ): Promise<LlmGenerateResponse> {
    const candidates = this.resolveCandidates(context.preferredProvider);
    const promptSnapshot = buildPromptSnapshot(request);
    let lastError: unknown;

    for (const adapter of candidates) {
      const modelForAudit = request.model ?? adapter.defaultModel;
      for (let attempt = 0; attempt <= this.maxRetriesPerProvider; attempt += 1) {
        const startedMs = this.nowProvider();
        try {
          const raw = await adapter.generate(request);
          const latencyMs = Math.max(0, this.nowProvider() - startedMs);
          const costUsd = calculateLlmCostUsd(adapter.provider, raw.model, raw.tokenUsage);
          const structured =
            request.responseFormat === 'json'
              ? tryParseStructuredJson(raw.content)
              : undefined;

          await this.safeEmitAudit(
            {
              workspaceId: context.workspaceId,
              channelId: context.channelId,
              videoId: context.videoId,
              agentType: context.agentType,
              stage: context.stage,
              provider: adapter.provider,
              model: raw.model,
              promptSnapshot,
              completionOutput: raw.content,
              structuredOutput: structured,
              tokenUsage: raw.tokenUsage,
              costUsd,
              latencyMs,
              status: 'SUCCEEDED',
            },
            overrideAuditHook,
          );

          return {
            ...raw,
            provider: adapter.provider,
            structured,
            costUsd,
            latencyMs,
          };
        } catch (err) {
          lastError = err;
          const isRetryable =
            err instanceof LlmProviderError ? err.retryable : false;

          if (isRetryable && attempt < this.maxRetriesPerProvider) {
            await sleep(this.retryDelayMs * (attempt + 1));
            continue;
          }

          const latencyMs = Math.max(0, this.nowProvider() - startedMs);
          const message = err instanceof Error ? err.message : String(err);
          await this.safeEmitAudit(
            {
              workspaceId: context.workspaceId,
              channelId: context.channelId,
              videoId: context.videoId,
              agentType: context.agentType,
              stage: context.stage,
              provider: adapter.provider,
              model: modelForAudit,
              promptSnapshot,
              completionOutput: '',
              tokenUsage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
              costUsd: 0,
              latencyMs,
              status: 'FAILED',
              errorMessage: message,
            },
            overrideAuditHook,
          );
          break;
        }
      }
    }

    throw lastError instanceof Error
      ? lastError
      : new LlmProviderError({
          provider: context.preferredProvider ?? this.defaultProvider,
          code: 'LLM_EXECUTION_FAILED',
          message: 'All configured LLM providers failed',
          retryable: false,
        });
  }
}

export function createLlmRouterFromConfig(
  appConfig: Pick<
    AppConfig,
    'DEFAULT_LLM_PROVIDER' | 'GEMINI_API_KEY' | 'OPENAI_API_KEY' | 'ANTHROPIC_API_KEY'
  >,
  options?: {
    fetchImpl?: FetchLike;
    onAuditRecord?: LlmAuditHook;
    retryDelayMs?: number;
  },
): LlmClientRouter {
  return new LlmClientRouter({
    defaultProvider: appConfig.DEFAULT_LLM_PROVIDER,
    onAuditRecord: options?.onAuditRecord,
    retryDelayMs: options?.retryDelayMs,
    adapters: {
      gemini: new GeminiProviderAdapter({
        apiKey: appConfig.GEMINI_API_KEY,
        fetchImpl: options?.fetchImpl,
      }),
      openai: new OpenAiProviderAdapter({
        apiKey: appConfig.OPENAI_API_KEY,
        fetchImpl: options?.fetchImpl,
      }),
      anthropic: new AnthropicProviderAdapter({
        apiKey: appConfig.ANTHROPIC_API_KEY,
        fetchImpl: options?.fetchImpl,
      }),
    },
  });
}
