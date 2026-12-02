import { type LlmProvider } from '@yt-studio/shared';
import { LlmProviderError, type FetchLike } from '../types.js';

export function isRetryableHttpStatus(statusCode: number): boolean {
  return statusCode === 408 || statusCode === 429 || statusCode >= 500;
}

export async function postJsonWithTimeout<T>(params: {
  provider: LlmProvider;
  url: string;
  headers: Record<string, string>;
  body: unknown;
  timeoutMs?: number;
  fetchImpl?: FetchLike;
}): Promise<T> {
  const fetchFn = params.fetchImpl ?? globalThis.fetch;
  const controller = new AbortController();
  const timeoutMs = params.timeoutMs ?? 45_000;
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let response: Response;
  try {
    response = await fetchFn(params.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...params.headers,
      },
      body: JSON.stringify(params.body),
      signal: controller.signal,
    });
  } catch (err) {
    clearTimeout(timer);
    const isAbort = err instanceof Error && err.name === 'AbortError';
    throw new LlmProviderError({
      provider: params.provider,
      message: isAbort
        ? `${params.provider} request timed out after ${timeoutMs}ms`
        : `${params.provider} network request failed: ${err instanceof Error ? err.message : String(err)}`,
      code: isAbort ? 'LLM_TIMEOUT' : 'LLM_NETWORK_ERROR',
      retryable: true,
    });
  }

  clearTimeout(timer);

  const rawText = await response.text();
  if (!response.ok) {
    let message = `${params.provider} API returned status ${response.status}`;
    try {
      const parsed = JSON.parse(rawText) as { error?: { message?: string }; message?: string };
      message = parsed.error?.message ?? parsed.message ?? message;
    } catch {
      if (rawText.trim().length > 0) {
        message = rawText.slice(0, 300);
      }
    }

    throw new LlmProviderError({
      provider: params.provider,
      statusCode: response.status,
      code: response.status === 429 ? 'LLM_RATE_LIMITED' : `LLM_HTTP_${response.status}`,
      message,
      retryable: isRetryableHttpStatus(response.status),
    });
  }

  try {
    return JSON.parse(rawText) as T;
  } catch {
    throw new LlmProviderError({
      provider: params.provider,
      code: 'LLM_INVALID_JSON_RESPONSE',
      message: `${params.provider} returned non-JSON payload`,
      retryable: false,
    });
  }
}

export function tryParseStructuredJson(
  content: string,
): Record<string, unknown> | undefined {
  const trimmed = content.trim();
  if (!trimmed) return undefined;

  const unwrapped = trimmed
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();

  if (!unwrapped.startsWith('{') && !unwrapped.startsWith('[')) {
    return undefined;
  }

  try {
    const parsed: unknown = JSON.parse(unwrapped);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    if (Array.isArray(parsed)) {
      return { items: parsed };
    }
    return undefined;
  } catch {
    return undefined;
  }
}
