import crypto from 'node:crypto';
import { DEFAULT_WEBHOOK_REPLAY_WINDOW_MS } from '../schemas/webhook.schema.js';

export type WebhookSignatureFailureReason =
  | 'missing_header'
  | 'invalid_timestamp'
  | 'replay_window_exceeded'
  | 'signature_mismatch';

export interface VerifyWebhookSignatureResult {
  valid: boolean;
  reason?: WebhookSignatureFailureReason;
}

/**
 * Serializes canonical payload body and builds HMAC preimage `<timestamp>.<body>`.
 */
export function buildWebhookSignaturePreimage(
  timestamp: string,
  body: string | Record<string, unknown>,
): string {
  const serialized = typeof body === 'string' ? body : JSON.stringify(body);
  return `${timestamp.trim()}.${serialized}`;
}

/**
 * Computes an HMAC-SHA256 webhook signature formatted as `sha256=<64-hex>`.
 */
export function signWebhookPayload(params: {
  secret: string;
  timestamp: string;
  body: string | Record<string, unknown>;
}): string {
  const preimage = buildWebhookSignaturePreimage(params.timestamp, params.body);
  const digest = crypto
    .createHmac('sha256', params.secret)
    .update(preimage, 'utf8')
    .digest('hex');
  return `sha256=${digest}`;
}

function parseTimestampMs(timestamp: string): number | null {
  const trimmed = timestamp.trim();
  if (!trimmed) return null;
  if (/^\d{10,13}$/.test(trimmed)) {
    const num = Number(trimmed);
    return trimmed.length === 10 ? num * 1000 : num;
  }
  const parsed = Date.parse(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Verifies an incoming webhook HMAC-SHA256 signature using constant-time comparison
 * and enforces an explicit replay window around the signed timestamp.
 */
export function verifyWebhookSignature(params: {
  secret: string;
  timestamp?: string;
  signature?: string;
  body: string | Record<string, unknown>;
  maxSkewMs?: number;
  nowMs?: number;
}): VerifyWebhookSignatureResult {
  if (!params.timestamp || !params.signature) {
    return { valid: false, reason: 'missing_header' };
  }

  const tsMs = parseTimestampMs(params.timestamp);
  if (tsMs === null) {
    return { valid: false, reason: 'invalid_timestamp' };
  }

  const nowMs = params.nowMs ?? Date.now();
  const maxSkewMs = params.maxSkewMs ?? DEFAULT_WEBHOOK_REPLAY_WINDOW_MS;
  if (Math.abs(nowMs - tsMs) > maxSkewMs) {
    return { valid: false, reason: 'replay_window_exceeded' };
  }

  const expected = signWebhookPayload({
    secret: params.secret,
    timestamp: params.timestamp,
    body: params.body,
  });

  const provided = params.signature.trim();
  const expectedBuf = Buffer.from(expected, 'utf8');
  const providedBuf = Buffer.from(provided, 'utf8');
  if (
    expectedBuf.length !== providedBuf.length ||
    !crypto.timingSafeEqual(expectedBuf, providedBuf)
  ) {
    return { valid: false, reason: 'signature_mismatch' };
  }

  return { valid: true };
}
