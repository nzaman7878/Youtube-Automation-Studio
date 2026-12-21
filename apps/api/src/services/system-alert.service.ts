import crypto from 'node:crypto';
import { config } from '../config.js';
import { logger } from '../logger/index.js';
import { type FetchLike } from './youtube-client.service.js';

export type SystemAlertCode =
  | 'API_5XX_SPIKE'
  | 'DB_CONNECTION_DEGRADED'
  | 'QUOTA_THRESHOLD_REACHED'
  | 'REDIS_UNAVAILABLE';

export type SystemAlertSeverity = 'WARNING' | 'CRITICAL';

export interface SystemAlertEvent {
  code: SystemAlertCode;
  severity: SystemAlertSeverity;
  message: string;
  workspaceId?: string;
  metadata?: Record<string, unknown>;
}

export interface SystemAlertDispatchResult {
  dispatched: boolean;
  throttled: boolean;
  webhookDelivered: boolean;
}

/**
 * Operational alert dispatcher for infrastructure & API health incidents
 * with per-signature cooldown throttling to prevent webhook storms.
 */
export class SystemAlertService {
  private readonly cooldownMs: number;
  private readonly webhookUrl?: string;
  private readonly signingSecret: string;
  private readonly fetchFn: FetchLike;
  private readonly lastSentAt = new Map<string, number>();

  constructor(options?: {
    cooldownMs?: number;
    webhookUrl?: string;
    signingSecret?: string;
    fetchFn?: FetchLike;
  }) {
    this.cooldownMs = options?.cooldownMs ?? 5 * 60 * 1000;
    this.webhookUrl = options?.webhookUrl;
    this.signingSecret = options?.signingSecret ?? config.N8N_WEBHOOK_SECRET;
    this.fetchFn = options?.fetchFn ?? fetch;
  }

  public async notify(event: SystemAlertEvent): Promise<SystemAlertDispatchResult> {
    const signatureKey = `${event.code}:${event.workspaceId ?? 'global'}`;
    const now = Date.now();
    const lastSent = this.lastSentAt.get(signatureKey);

    if (lastSent !== undefined && now - lastSent < this.cooldownMs) {
      return { dispatched: false, throttled: true, webhookDelivered: false };
    }

    this.lastSentAt.set(signatureKey, now);

    const logPayload = {
      alertCode: event.code,
      severity: event.severity,
      workspaceId: event.workspaceId,
      metadata: event.metadata,
    };

    if (event.severity === 'CRITICAL') {
      logger.error(logPayload, `System Alert [${event.code}]: ${event.message}`);
    } else {
      logger.warn(logPayload, `System Alert [${event.code}]: ${event.message}`);
    }

    let webhookDelivered = false;
    if (this.webhookUrl) {
      const payload = {
        eventId: crypto.randomUUID(),
        eventType: 'system.alert',
        timestamp: new Date(now).toISOString(),
        data: event,
      };
      const rawBody = JSON.stringify(payload);
      const signature = crypto
        .createHmac('sha256', this.signingSecret)
        .update(rawBody)
        .digest('hex');

      try {
        const res = await this.fetchFn(this.webhookUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-YT-Signature-256': `sha256=${signature}`,
          },
          body: rawBody,
        });
        webhookDelivered = res.ok;
      } catch {
        webhookDelivered = false;
      }
    }

    return { dispatched: true, throttled: false, webhookDelivered };
  }

  public clearCooldowns(): void {
    this.lastSentAt.clear();
  }
}

export const systemAlertService = new SystemAlertService();
