import { describe, expect, it, vi } from 'vitest';
import {
  isRetryableHttpStatus,
  postJsonWithTimeout,
  tryParseStructuredJson,
} from '../http-helpers.js';

describe('@yt-studio/agents http-helpers', () => {
  it('classifies retryable HTTP status codes cleanly', () => {
    expect(isRetryableHttpStatus(408)).toBe(true);
    expect(isRetryableHttpStatus(429)).toBe(true);
    expect(isRetryableHttpStatus(503)).toBe(true);
    expect(isRetryableHttpStatus(400)).toBe(false);
    expect(isRetryableHttpStatus(404)).toBe(false);
  });

  it('posts JSON cleanly and maps rate limits, client errors, invalid JSON, network errors, and aborts', async () => {
    const okFetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), { status: 200 }),
    );
    await expect(
      postJsonWithTimeout<{ ok: boolean }>({
        provider: 'openai',
        url: 'https://api.example.com/v1/chat',
        headers: { Authorization: 'Bearer sk-test' },
        body: { prompt: 'hi' },
        fetchImpl: okFetch,
      }),
    ).resolves.toEqual({ ok: true });

    const rateLimitedFetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: { message: 'Slow down' } }), { status: 429 }),
    );
    await expect(
      postJsonWithTimeout({
        provider: 'anthropic',
        url: 'https://api.example.com',
        headers: {},
        body: {},
        fetchImpl: rateLimitedFetch,
      }),
    ).rejects.toMatchObject({
      code: 'LLM_RATE_LIMITED',
      retryable: true,
      message: 'Slow down',
    });

    const plainTextErrorFetch = vi.fn().mockResolvedValue(
      new Response('Bad gateway upstream', { status: 502 }),
    );
    await expect(
      postJsonWithTimeout({
        provider: 'gemini',
        url: 'https://api.example.com',
        headers: {},
        body: {},
        fetchImpl: plainTextErrorFetch,
      }),
    ).rejects.toMatchObject({
      code: 'LLM_HTTP_502',
      retryable: true,
      message: 'Bad gateway upstream',
    });

    const nonJsonOkFetch = vi.fn().mockResolvedValue(new Response('not-json', { status: 200 }));
    await expect(
      postJsonWithTimeout({
        provider: 'openai',
        url: 'https://api.example.com',
        headers: {},
        body: {},
        fetchImpl: nonJsonOkFetch,
      }),
    ).rejects.toMatchObject({
      code: 'LLM_INVALID_JSON_RESPONSE',
      retryable: false,
    });

    const abortError = Object.assign(new Error('Aborted'), { name: 'AbortError' });
    const abortFetch = vi.fn().mockRejectedValue(abortError);
    await expect(
      postJsonWithTimeout({
        provider: 'openai',
        url: 'https://api.example.com',
        headers: {},
        body: {},
        timeoutMs: 50,
        fetchImpl: abortFetch,
      }),
    ).rejects.toMatchObject({
      code: 'LLM_TIMEOUT',
      retryable: true,
    });

    const netFetch = vi.fn().mockRejectedValue(new Error('ECONNRESET'));
    await expect(
      postJsonWithTimeout({
        provider: 'openai',
        url: 'https://api.example.com',
        headers: {},
        body: {},
        fetchImpl: netFetch,
      }),
    ).rejects.toMatchObject({
      code: 'LLM_NETWORK_ERROR',
      retryable: true,
    });
  });

  it('unwraps fenced JSON objects and arrays safely', () => {
    expect(tryParseStructuredJson('   ')).toBeUndefined();
    expect(tryParseStructuredJson('plain prose')).toBeUndefined();
    expect(tryParseStructuredJson('```json\n{"score":91}\n```')).toEqual({ score: 91 });
    expect(tryParseStructuredJson('```json\n[1,2]\n```')).toEqual({ items: [1, 2] });
    expect(tryParseStructuredJson('{invalid')).toBeUndefined();
  });
});
