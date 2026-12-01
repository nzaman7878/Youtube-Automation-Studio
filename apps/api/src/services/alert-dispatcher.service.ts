import crypto from 'node:crypto';
import { QueueName, type AlertSeverity } from '@yt-studio/shared';
import { config } from '../config.js';
import { logger } from '../logger/index.js';
import { type FetchLike } from './youtube-client.service.js';

export interface DlqAlertPayload {
  dlqId: string;
  originalJobId: string;
  workspaceId: string;
  channelId?: string;
  queueName: QueueName;
  jobName: string;
  severity: AlertSeverity;
  errorCode: string;
  errorMessage: string;
  attemptsMade: number;
  timestamp: string;
}

export interface AlertDeliveryResult {
  delivered: boolean;
  channel: string;
  throttled?: boolean;
  error?: string;
}

export interface IAlertChannel {
  readonly name: string;
  sendAlert(payload: DlqAlertPayload): Promise<AlertDeliveryResult>;
}

/**
 * Structured Pino logger alert sink enabled by default on all environments.
 */
export class LogAlertChannel implements IAlertChannel {
  public readonly name = 'log';

  public async sendAlert(payload: DlqAlertPayload): Promise<AlertDeliveryResult> {
    const logPayload = {
      dlqId: payload.dlqId,
      originalJobId: payload.originalJobId,
      workspaceId: payload.workspaceId,
      queueName: payload.queueName,
      jobName: payload.jobName,
      severity: payload.severity,
      errorCode: payload.errorCode,
      attemptsMade: payload.attemptsMade,
    };

    if (payload.severity === 'CRITICAL') {
      logger.error(logPayload, `CRITICAL DLQ alert: ${payload.errorMessage}`);
    } else {
      logger.warn(logPayload, `DLQ warning alert: ${payload.errorMessage}`);
    }

    return { delivered: true, channel: this.name };
  }
}

/**
 * HMAC-SHA256 signed webhook sink (e.g., n8n / Slack / PagerDuty relay).
 */
export class WebhookAlertChannel implements IAlertChannel {
  public readonly name = 'webhook';
  private readonly webhookUrl: string;
  private readonly signingSecret: string;
  private readonly fetchFn: FetchLike;

  constructor(options?: {
    webhookUrl?: string;
    signingSecret?: string;
    fetchFn?: FetchLike;
  }) {
    this.webhookUrl = options?.webhookUrl ?? config.N8N_WEBHOOK_URL;
    this.signingSecret = options?.signingSecret ?? config.JWT_ACCESS_SECRET;
    this.fetchFn = options?.fetchFn ?? fetch;
  }

  public async sendAlert(payload: DlqAlertPayload): Promise<AlertDeliveryResult> {
    const eventBody = {
      eventId: crypto.randomUUID(),
      eventType: 'job.dead_lettered' as const,
      workspaceId: payload.workspaceId,
      ...(payload.channelId ? { channelId: payload.channelId } : {}),
      data: payload,
      timestamp: payload.timestamp,
    };

    const rawBody = JSON.stringify(eventBody);
    const signature = crypto
      .createHmac('sha256', this.signingSecret)
      .update(rawBody)
      .digest('hex');

    try {
      const response = await this.fetchFn(this.webhookUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-YTStudio-Signature': signature,
        },
        body: JSON.stringify({ ...eventBody, signature }),
      });

      if (!response.ok) {
        return {
          delivered: false,
          channel: this.name,
          error: `Webhook returned HTTP ${response.status}`,
        };
      }

      return { delivered: true, channel: this.name };
    } catch (err) {
      return {
        delivered: false,
        channel: this.name,
        error: err instanceof Error ? err.message : 'Webhook request failed',
      };
    }
  }
}

export class AlertDispatcherService {
  private readonly channels: IAlertChannel[];
  private readonly dedupeWindowMs: number;
  private readonly recentAlerts = new Map<string, number>();
  private readonly nowProvider: () => number;

  constructor(options?: {
    channels?: IAlertChannel[];
    dedupeWindowMs?: number;
    nowProvider?: () => number;
  }) {
    this.channels = options?.channels ?? [new LogAlertChannel()];
    this.dedupeWindowMs = options?.dedupeWindowMs ?? 60_000;
    this.nowProvider = options?.nowProvider ?? (() => Date.now());
  }

  public async notifyDeadLetter(payload: DlqAlertPayload): Promise<{
    throttled: boolean;
    deliveredAny: boolean;
    results: AlertDeliveryResult[];
  }> {
    const dedupeKey = `${payload.workspaceId}:${payload.queueName}:${payload.errorCode}`;
    const nowMs = this.nowProvider();
    const lastSentMs = this.recentAlerts.get(dedupeKey);

    if (lastSentMs !== undefined && nowMs - lastSentMs < this.dedupeWindowMs) {
      return {
        throttled: true,
        deliveredAny: false,
        results: [{ delivered: false, channel: 'throttle', throttled: true }],
      };
    }

    this.recentAlerts.set(dedupeKey, nowMs);

    const results: AlertDeliveryResult[] = [];
    for (const channel of this.channels) {
      try {
        results.push(await channel.sendAlert(payload));
      } catch (err) {
        results.push({
          delivered: false,
          channel: channel.name,
          error: err instanceof Error ? err.message : 'Unknown channel error',
        });
      }
    }

    return {
      throttled: false,
      deliveredAny: results.some((r) => r.delivered),
      results,
    };
  }
}

export const alertDispatcherService = new AlertDispatcherService();
