import { DEFAULT_LLM_MODELS, type LlmProvider } from '@yt-studio/shared';
import {
  type ILlmProviderAdapter,
  type LlmGenerateRequest,
  type RawLlmProviderResponse,
} from '../types.js';

export type MockLlmResponder = (
  request: LlmGenerateRequest,
) => Promise<Partial<RawLlmProviderResponse> & { content: string }> | (Partial<RawLlmProviderResponse> & { content: string });

/**
 * Deterministic test/offline LLM adapter used when real provider API keys are absent in test environments.
 */
export class DeterministicMockLlmProvider implements ILlmProviderAdapter {
  public readonly provider: LlmProvider;
  public readonly defaultModel: string;
  private responder?: MockLlmResponder;

  constructor(options?: {
    provider?: LlmProvider;
    defaultModel?: string;
    responder?: MockLlmResponder;
  }) {
    this.provider = options?.provider ?? 'gemini';
    this.defaultModel =
      options?.defaultModel ?? DEFAULT_LLM_MODELS[this.provider];
    this.responder = options?.responder;
  }

  public isConfigured(): boolean {
    return true;
  }

  public setResponder(responder: MockLlmResponder): void {
    this.responder = responder;
  }

  public async generate(request: LlmGenerateRequest): Promise<RawLlmProviderResponse> {
    const model = request.model ?? this.defaultModel;
    if (this.responder) {
      const custom = await this.responder(request);
      const promptTokens = custom.tokenUsage?.promptTokens ?? 120;
      const completionTokens = custom.tokenUsage?.completionTokens ?? 60;
      return {
        content: custom.content,
        model: custom.model ?? model,
        tokenUsage: custom.tokenUsage ?? {
          promptTokens,
          completionTokens,
          totalTokens: promptTokens + completionTokens,
        },
        finishReason: custom.finishReason ?? 'stop',
        raw: custom.raw,
      };
    }

    const lastMessage = request.messages[request.messages.length - 1]?.content ?? '';
    const promptChars =
      (request.systemPrompt?.length ?? 0) +
      request.messages.reduce((sum, m) => sum + m.content.length, 0);
    const promptTokens = Math.max(10, Math.ceil(promptChars / 4));
    const content =
      request.responseFormat === 'json'
        ? JSON.stringify({ mock: true, echo: lastMessage.slice(0, 80) })
        : `[${this.provider}:${model}] ${lastMessage.slice(0, 120)}`;
    const completionTokens = Math.max(8, Math.ceil(content.length / 4));

    return {
      content,
      model,
      tokenUsage: {
        promptTokens,
        completionTokens,
        totalTokens: promptTokens + completionTokens,
      },
      finishReason: 'stop',
    };
  }
}
