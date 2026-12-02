import { DEFAULT_LLM_MODELS } from '@yt-studio/shared';
import {
  LlmProviderError,
  type FetchLike,
  type ILlmProviderAdapter,
  type LlmChatMessage,
  type LlmGenerateRequest,
  type RawLlmProviderResponse,
} from '../types.js';
import { postJsonWithTimeout } from './http-helpers.js';

interface OpenAiChatResponse {
  model?: string;
  choices?: Array<{
    finish_reason?: string;
    message?: { content?: string | null };
  }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
  };
}

export class OpenAiProviderAdapter implements ILlmProviderAdapter {
  public readonly provider = 'openai' as const;
  public readonly defaultModel: string;
  private readonly apiKey?: string;
  private readonly baseUrl: string;
  private readonly fetchImpl?: FetchLike;

  constructor(options?: {
    apiKey?: string;
    defaultModel?: string;
    baseUrl?: string;
    fetchImpl?: FetchLike;
  }) {
    this.apiKey = options?.apiKey;
    this.defaultModel = options?.defaultModel ?? DEFAULT_LLM_MODELS.openai;
    this.baseUrl = options?.baseUrl ?? 'https://api.openai.com/v1';
    this.fetchImpl = options?.fetchImpl;
  }

  public isConfigured(): boolean {
    return Boolean(this.apiKey && this.apiKey.trim().length > 0);
  }

  public async generate(request: LlmGenerateRequest): Promise<RawLlmProviderResponse> {
    if (!this.apiKey) {
      throw new LlmProviderError({
        provider: this.provider,
        code: 'LLM_MISSING_API_KEY',
        message: 'OPENAI_API_KEY is not configured',
        retryable: false,
      });
    }

    const model = request.model ?? this.defaultModel;
    const messages: LlmChatMessage[] = [
      ...(request.systemPrompt
        ? [{ role: 'system' as const, content: request.systemPrompt }]
        : []),
      ...request.messages,
    ];

    const payload = {
      model,
      messages,
      ...(request.temperature !== undefined ? { temperature: request.temperature } : {}),
      ...(request.maxTokens !== undefined ? { max_tokens: request.maxTokens } : {}),
      ...(request.responseFormat === 'json'
        ? { response_format: { type: 'json_object' } }
        : {}),
    };

    const data = await postJsonWithTimeout<OpenAiChatResponse>({
      provider: this.provider,
      url: `${this.baseUrl}/chat/completions`,
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
      },
      body: payload,
      timeoutMs: request.timeoutMs,
      fetchImpl: this.fetchImpl,
    });

    const choice = data.choices?.[0];
    const promptTokens = data.usage?.prompt_tokens ?? 0;
    const completionTokens = data.usage?.completion_tokens ?? 0;
    const totalTokens = data.usage?.total_tokens ?? promptTokens + completionTokens;

    return {
      content: choice?.message?.content ?? '',
      model: data.model ?? model,
      tokenUsage: {
        promptTokens,
        completionTokens,
        totalTokens,
      },
      finishReason: choice?.finish_reason,
      raw: data,
    };
  }
}
