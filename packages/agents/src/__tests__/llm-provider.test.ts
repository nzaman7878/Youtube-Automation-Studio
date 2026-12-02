import { describe, it, expect, vi } from 'vitest';
import {
  AgentType,
  VideoPipelineStatus,
  calculateLlmCostUsd,
  resolveModelPricing,
} from '@yt-studio/shared';
import {
  AnthropicProviderAdapter,
  DeterministicMockLlmProvider,
  GeminiProviderAdapter,
  LlmClientRouter,
  LlmProviderError,
  OpenAiProviderAdapter,
  type FetchLike,
  type LlmInvocationAuditRecord,
} from '../index.js';

function createMockFetchResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('Phase 49: LLM provider abstraction & cost calculation', () => {
  it('computes accurate USD cost metrics and resolves model pricing fallbacks', () => {
    // 1M input @ $0.10 + 500k output @ $0.40 -> $0.10 + $0.20 = $0.30
    expect(
      calculateLlmCostUsd('gemini', 'gemini-2.0-flash', {
        promptTokens: 1_000_000,
        completionTokens: 500_000,
      }),
    ).toBe(0.3);

    // 2000 input ($2.50/1M = $0.005) + 1000 output ($10.00/1M = $0.01) = $0.015
    expect(
      calculateLlmCostUsd('openai', 'gpt-4o', {
        promptTokens: 2000,
        completionTokens: 1000,
      }),
    ).toBe(0.015);

    const fallback = resolveModelPricing('anthropic', 'claude-unknown-experimental');
    expect(fallback.provider).toBe('anthropic');
    expect(fallback.model).toBe('claude-3-7-sonnet-latest');
  });

  it('normalizes Gemini, OpenAI, and Anthropic payloads via fetch adapters', async () => {
    const geminiFetch: FetchLike = vi.fn(async (url, init) => {
      expect(String(url)).toContain('gemini-2.0-flash:generateContent');
      const parsedBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      expect(parsedBody['generationConfig']).toMatchObject({
        responseMimeType: 'application/json',
      });
      return createMockFetchResponse(200, {
        candidates: [
          {
            finishReason: 'STOP',
            content: { parts: [{ text: '{"titles":["Hook 1"]}' }] },
          },
        ],
        usageMetadata: {
          promptTokenCount: 150,
          candidatesTokenCount: 40,
          totalTokenCount: 190,
        },
      });
    });

    const gemini = new GeminiProviderAdapter({
      apiKey: 'gem-key',
      fetchImpl: geminiFetch,
    });
    const gemRes = await gemini.generate({
      systemPrompt: 'You are an SEO expert.',
      messages: [{ role: 'user', content: 'Generate titles' }],
      responseFormat: 'json',
    });
    expect(gemRes.content).toBe('{"titles":["Hook 1"]}');
    expect(gemRes.tokenUsage).toEqual({
      promptTokens: 150,
      completionTokens: 40,
      totalTokens: 190,
    });

    const openaiFetch: FetchLike = vi.fn(async (_url, init) => {
      const headers = init?.headers as Record<string, string>;
      expect(headers['Authorization']).toBe('Bearer oa-key');
      return createMockFetchResponse(200, {
        model: 'gpt-4o',
        choices: [{ finish_reason: 'stop', message: { content: 'Script ready' } }],
        usage: { prompt_tokens: 100, completion_tokens: 200, total_tokens: 300 },
      });
    });

    const openai = new OpenAiProviderAdapter({
      apiKey: 'oa-key',
      fetchImpl: openaiFetch,
    });
    const oaRes = await openai.generate({
      messages: [{ role: 'user', content: 'Draft intro' }],
    });
    expect(oaRes.content).toBe('Script ready');
    expect(oaRes.tokenUsage.totalTokens).toBe(300);

    const anthropicFetch: FetchLike = vi.fn(async (_url, init) => {
      const headers = init?.headers as Record<string, string>;
      expect(headers['x-api-key']).toBe('ant-key');
      expect(headers['anthropic-version']).toBe('2023-06-01');
      return createMockFetchResponse(200, {
        model: 'claude-3-7-sonnet-latest',
        stop_reason: 'end_turn',
        content: [{ type: 'text', text: 'Reviewed comment' }],
        usage: { input_tokens: 80, output_tokens: 30 },
      });
    });

    const anthropic = new AnthropicProviderAdapter({
      apiKey: 'ant-key',
      fetchImpl: anthropicFetch,
    });
    const antRes = await anthropic.generate({
      systemPrompt: 'Classify comment',
      messages: [{ role: 'user', content: 'Great video!' }],
    });
    expect(antRes.content).toBe('Reviewed comment');
    expect(antRes.tokenUsage).toEqual({
      promptTokens: 80,
      completionTokens: 30,
      totalTokens: 110,
    });
  });

  it('retries transient provider errors, falls back across providers, parses structured JSON, and emits audit hooks', async () => {
    const audits: LlmInvocationAuditRecord[] = [];
    let openAiCalls = 0;

    const flakyOpenAi = new DeterministicMockLlmProvider({
      provider: 'openai',
      responder: async () => {
        openAiCalls += 1;
        throw new LlmProviderError({
          provider: 'openai',
          statusCode: 503,
          code: 'LLM_HTTP_503',
          message: 'Upstream overloaded',
          retryable: true,
        });
      },
    });

    const backupAnthropic = new DeterministicMockLlmProvider({
      provider: 'anthropic',
      responder: async () => ({
        content: '```json\n{"decision":"approved","score":92}\n```',
        tokenUsage: {
          promptTokens: 1000,
          completionTokens: 500,
          totalTokens: 1500,
        },
      }),
    });

    const router = new LlmClientRouter({
      defaultProvider: 'openai',
      fallbackOrder: ['openai', 'anthropic'],
      maxRetriesPerProvider: 1,
      retryDelayMs: 0,
      adapters: {
        openai: flakyOpenAi,
        anthropic: backupAnthropic,
      },
      onAuditRecord: async (record) => {
        audits.push(record);
      },
    });

    const response = await router.generate(
      {
        systemPrompt: 'Evaluate idea',
        messages: [{ role: 'user', content: 'AI workflow tutorial' }],
        responseFormat: 'json',
      },
      {
        workspaceId: 'ws-1',
        channelId: 'ch-1',
        agentType: AgentType.IDEA,
        stage: VideoPipelineStatus.IDEA,
      },
    );

    // Primary retried once (2 attempts), failed over to anthropic backup
    expect(openAiCalls).toBe(2);
    expect(response.provider).toBe('anthropic');
    expect(response.structured).toEqual({ decision: 'approved', score: 92 });
    expect(response.costUsd).toBeGreaterThan(0);

    // Audits contain both the primary failure record and the fallback success record
    expect(audits).toHaveLength(2);
    expect(audits[0]?.provider).toBe('openai');
    expect(audits[0]?.status).toBe('FAILED');
    expect(audits[1]?.provider).toBe('anthropic');
    expect(audits[1]?.status).toBe('SUCCEEDED');
    expect(audits[1]?.costUsd).toBe(response.costUsd);
  });
});
