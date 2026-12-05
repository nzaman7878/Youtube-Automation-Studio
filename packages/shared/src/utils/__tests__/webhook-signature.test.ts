import { describe, expect, it } from 'vitest';
import { DEFAULT_WEBHOOK_REPLAY_WINDOW_MS } from '../../schemas/webhook.schema.js';
import {
  signWebhookPayload,
  verifyWebhookSignature,
} from '../webhook-signature.js';

describe('Phase 66: Webhook HMAC-SHA256 signature helpers (@yt-studio/shared)', () => {
  const secret = 'shared_webhook_signing_secret_32_bytes_min';

  it('signs canonical timestamp.body payloads and passes constant-time verification', () => {
    const now = new Date('2026-12-05T12:00:00.000Z');
    const body = JSON.stringify({ eventId: 'evt-1', action: 'TRIGGER_AGENT' });
    const sig = signWebhookPayload({
      secret,
      timestamp: now.toISOString(),
      body,
    });

    expect(sig).toMatch(/^sha256=[0-9a-f]{64}$/);
    const verified = verifyWebhookSignature({
      secret,
      timestamp: now.toISOString(),
      signature: sig,
      body,
      nowMs: now.getTime() + 15_000,
    });
    expect(verified).toEqual({ valid: true });
  });

  it('rejects tampered payloads, wrong secrets, missing headers, and expired replay windows', () => {
    const now = new Date('2026-12-05T12:00:00.000Z');
    const body = JSON.stringify({ eventId: 'evt-2', action: 'SYNC_CHANNEL' });
    const sig = signWebhookPayload({
      secret,
      timestamp: now.toISOString(),
      body,
    });

    expect(
      verifyWebhookSignature({
        secret,
        timestamp: now.toISOString(),
        signature: sig,
        body: JSON.stringify({ eventId: 'evt-2', action: 'TAMPERED' }),
        nowMs: now.getTime(),
      }),
    ).toEqual({ valid: false, reason: 'signature_mismatch' });

    expect(
      verifyWebhookSignature({
        secret: 'wrong_secret_value_should_fail_verification',
        timestamp: now.toISOString(),
        signature: sig,
        body,
        nowMs: now.getTime(),
      }),
    ).toEqual({ valid: false, reason: 'signature_mismatch' });

    expect(
      verifyWebhookSignature({
        secret,
        timestamp: undefined,
        signature: sig,
        body,
      }),
    ).toEqual({ valid: false, reason: 'missing_header' });

    expect(
      verifyWebhookSignature({
        secret,
        timestamp: now.toISOString(),
        signature: sig,
        body,
        nowMs: now.getTime() + DEFAULT_WEBHOOK_REPLAY_WINDOW_MS + 1000,
      }),
    ).toEqual({ valid: false, reason: 'replay_window_exceeded' });
  });
});
