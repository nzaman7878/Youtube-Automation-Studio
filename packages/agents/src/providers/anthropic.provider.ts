import { DEFAULT_LLM_MODELS } from '@yt-studio/shared';
import {
  LlmProviderError,
  type FetchLike,
  type ILlmProviderAdapter,
  type LlmGenerateRequest,
  type RawLlmProviderResponse,
} from '../types.js';
import { postJsonWithTimeout } from './http-helpers.js';

interface AnthropicMessagesResponse {
  model?: string;
  stop_reason?: string;
  content?: Array<{ type?: string; text?: string }>;
  usage?: {
    input_tokens?: number;
    output_tokens?: number;
  };
}

export class AnthropicProviderAdapter implements ILlmProviderAdapter {
  public readonly provider = 'anthropic' as const;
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
    this.defaultModel = options?.defaultModel ?? DEFAULT_LLM_MODELS.anthropic;
    this.baseUrl = options?.baseUrl ?? 'https://api.anthropic.com/v1';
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
        message: 'ANTHROPIC_API_KEY is not configured',
        retryable: false,
      });
    }

    const model = request.model ?? this.defaultModel;
    const systemMessages = [
      ...(request.systemPrompt ? [request.systemPrompt] : []),
      ...request.messages.filter((m) => m.role === 'system').map((m) => m.content),
    ];

    const messages = request.messages
      .filter((m) => m.role !== 'system')
      .map((m) => ({
        role: m.role === 'assistant' ? ('assistant' as const) : ('user' as const),
        content: m.content,
      }));

    const payload = {
      model,
      max_tokens: request.maxTokens ?? 2048,
      ...(systemMessages.length > 0 ? { system: systemMessages.join('\n\n') } : {}),
      ...(request.temperature !== undefined ? { temperature: request.temperature } : {}),
      messages,
    };

    const data = await postJsonWithTimeout<AnthropicMessagesResponse>({
      provider: this.provider,
      url: `${this.baseUrl}/messages`,
      headers: {
        'x-api-key': this.apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: payload,
      timeoutMs: request.timeoutMs,
      fetchImpl: this.fetchImpl,
    });

    const content = (data.content ?? [])
      .filter((block) => block.type === 'text' || typeof block.text === 'string')
      .map((block) => block.text ?? '')
      .join('');
    const promptTokens = data.usage?.input_tokens ?? 0;
    const completionTokens = data.usage?.output_tokens ?? 0;

    return {
      content,
      model: data.model ?? model,
      tokenUsage: {
        promptTokens,
        completionTokens,
        totalTokens: promptTokens + completionTokens,
      },
      finishReason: data.stop_reason,
      raw: data,
    };
  }
}
