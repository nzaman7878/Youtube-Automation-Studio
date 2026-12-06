import {
  N8N_WEBHOOK_HEADERS,
  WebhookEventTypeSchema,
  verifyWebhookSignature,
} from '@yt-studio/shared';
import {
  type INodeType,
  type INodeTypeDescription,
  type IWebhookFunctions,
  type IWebhookResponseData,
} from '../types.js';

function readHeader(
  headers: Record<string, string | string[] | undefined>,
  name: string,
): string | undefined {
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lower) {
      return Array.isArray(v) ? v[0] : v;
    }
  }
  return undefined;
}

/**
 * Custom n8n Webhook Trigger node with built-in HMAC-SHA256 signature verification,
 * replay-window checking, and workspace/event-type filtering.
 */
export class YtStudioTrigger implements INodeType {
  public readonly description: INodeTypeDescription = {
    displayName: 'YT Automation Studio Trigger',
    name: 'ytStudioTrigger',
    group: ['trigger'],
    version: 1,
    description:
      'Receives HMAC-SHA256 verified YT Automation Studio pipeline, comment, quota, and schedule events',
    defaults: { name: 'YT Studio Trigger' },
    inputs: [],
    outputs: ['main'],
    credentials: [{ name: 'ytStudioApi', required: true }],
    webhooks: [
      {
        name: 'default',
        httpMethod: 'POST',
        responseMode: 'onReceived',
        path: 'yt-studio-events',
      },
    ],
    properties: [
      {
        displayName: 'Event Types',
        name: 'eventTypes',
        type: 'multiOptions',
        default: ['video.published'],
        required: true,
        options: WebhookEventTypeSchema.options.map((ev) => ({
          name: ev,
          value: ev,
        })),
      },
      {
        displayName: 'Enforce HMAC Verification',
        name: 'enforceSignature',
        type: 'boolean',
        default: true,
      },
    ],
  };

  public async webhook(this: IWebhookFunctions): Promise<IWebhookResponseData> {
    const creds = await this.getCredentials('ytStudioApi');
    const body = this.getBodyData();
    const headers = this.getHeaderData();
    const enforceSignature = this.getNodeParameter('enforceSignature', true) !== false;
    const subscribedEvents = this.getNodeParameter('eventTypes', []) as string[];

    if (enforceSignature) {
      const secret = String(creds['webhookSecret'] ?? '').trim();
      if (!secret) {
        return {
          webhookResponse: {
            statusCode: 401,
            body: { accepted: false, reason: 'missing_webhook_secret_credential' },
          },
        };
      }

      const sig = readHeader(headers, N8N_WEBHOOK_HEADERS.SIGNATURE);
      const ts = readHeader(headers, N8N_WEBHOOK_HEADERS.TIMESTAMP);
      const rawBody = this.getRawBody ? this.getRawBody() : JSON.stringify(body);
      const verified = verifyWebhookSignature({
        secret,
        timestamp: ts,
        signature: sig,
        body: rawBody,
      });

      if (!verified.valid) {
        return {
          webhookResponse: {
            statusCode: 401,
            body: { accepted: false, reason: verified.reason ?? 'signature_mismatch' },
          },
        };
      }
    }

    const eventType = typeof body['eventType'] === 'string' ? body['eventType'] : '';
    if (
      Array.isArray(subscribedEvents) &&
      subscribedEvents.length > 0 &&
      !subscribedEvents.includes(eventType)
    ) {
      return {
        webhookResponse: {
          statusCode: 202,
          body: { accepted: false, ignored: true, eventType },
        },
      };
    }

    return {
      workflowData: [[{ json: body }]],
      webhookResponse: {
        statusCode: 200,
        body: { accepted: true, eventType },
      },
    };
  }
}
