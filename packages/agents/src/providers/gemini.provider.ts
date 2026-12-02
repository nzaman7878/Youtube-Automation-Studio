import { DEFAULT_LLM_MODELS } from '@yt-studio/shared';
import {
  LlmProviderError,
  type FetchLike,
  type ILlmProviderAdapter,
  type LlmGenerateRequest,
  type RawLlmProviderResponse,
} from '../types.js';
import { postJsonWithTimeout } from './http-helpers.js';

interface GeminiApiResponse {
  candidates?: Array<{
    finishReason?: string;
    content?: {
      parts?: Array<{ text?: string }>;
    };
  }>;
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    totalTokenCount?: number;
  };
}

export class GeminiProviderAdapter implements ILlmProviderAdapter {
  public readonly provider = 'gemini' as const;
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
    this.defaultModel = options?.defaultModel ?? DEFAULT_LLM_MODELS.gemini;
    this.baseUrl =
      options?.baseUrl ?? 'https://generativelanguage.googleapis.com/v1beta';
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
        message: 'GEMINI_API_KEY is not configured',
        retryable: false,
      });
    }

    const model = request.model ?? this.defaultModel;
    const systemMessages = [
      ...(request.systemPrompt ? [request.systemPrompt] : []),
      ...request.messages.filter((m) => m.role === 'system').map((m) => m.content),
    ];

    const contents = request.messages
      .filter((m) => m.role !== 'system')
      .map((m) => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: m.content }],
      }));

    const payload = {
      ...(systemMessages.length > 0
        ? { systemInstruction: { parts: [{ text: systemMessages.join('\n\n') }] } }
        : {}),
      contents,
      generationConfig: {
        ...(request.temperature !== undefined ? { temperature: request.temperature } : {}),
        ...(request.maxTokens !== undefined
          ? { maxOutputTokens: request.maxTokens }
          : {}),
        ...(request.responseFormat === 'json'
          ? { responseMimeType: 'application/json' }
          : {}),
      },
    };

    const url = `${this.baseUrl}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(this.apiKey)}`;
    const data = await postJsonWithTimeout<GeminiApiResponse>({
      provider: this.provider,
      url,
      headers: {},
      body: payload,
      timeoutMs: request.timeoutMs,
      fetchImpl: this.fetchImpl,
    });

    const candidate = data.candidates?.[0];
    const content = (candidate?.content?.parts ?? [])
      .map((p) => p.text ?? '')
      .join('');
    const promptTokens = data.usageMetadata?.promptTokenCount ?? 0;
    const completionTokens = data.usageMetadata?.candidatesTokenCount ?? 0;
    const totalTokens =
      data.usageMetadata?.totalTokenCount ?? promptTokens + completionTokens;

    return {
      content,
      model,
      tokenUsage: {
        promptTokens,
        completionTokens,
        totalTokens,
      },
      finishReason: candidate?.finishReason,
      raw: data,
    };
  }
}
