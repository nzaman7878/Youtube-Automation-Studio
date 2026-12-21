import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import request from 'supertest';
import YAML from 'yaml';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../app.js';
import { database, DatabaseState } from '../database/connection.js';
import { SystemAlertService } from '../services/system-alert.service.js';
import { type FetchLike } from '../services/youtube-client.service.js';
import { httpMetricsCollector, normalizeMetricPath } from '../telemetry/http-metrics.js';

describe('Phase 106: Production Monitoring, Logging & Alerting', () => {
  beforeEach(() => {
    httpMetricsCollector.reset();
    vi.restoreAllMocks();
  });

  it('normalizes ObjectIds, UUIDs, and numeric segments in Prometheus route labels', () => {
    expect(normalizeMetricPath('/api/v1/videos/65f0c1a2b3c4d5e6f7a8b9c0/script?tab=1')).toBe(
      '/api/v1/videos/:id/script',
    );
    expect(
      normalizeMetricPath('/api/v1/jobs/550e8400-e29b-41d4-a716-446655440000/events'),
    ).toBe('/api/v1/jobs/:uuid/events');
    expect(normalizeMetricPath('/api/v1/workspaces/42/members')).toBe('/api/v1/workspaces/:num/members');
  });

  it('exposes /live, /ready (503 when disconnected, 200 when connected), and Prometheus /metrics', async () => {
    const app = createApp();

    const liveRes = await request(app).get('/api/v1/health/live');
    expect(liveRes.status).toBe(200);
    expect(liveRes.body.data.status).toBe('alive');

    vi.spyOn(database, 'getState').mockReturnValueOnce(DatabaseState.DISCONNECTED);
    const notReadyRes = await request(app).get('/api/v1/health/ready');
    expect(notReadyRes.status).toBe(503);
    expect(notReadyRes.body.error.code).toBe('SERVICE_UNAVAILABLE');

    vi.spyOn(database, 'getState').mockReturnValue(DatabaseState.CONNECTED);
    const readyRes = await request(app).get('/api/v1/health/ready');
    expect(readyRes.status).toBe(200);
    expect(readyRes.body.data.status).toBe('ready');

    const metricsRes = await request(app).get('/api/v1/health/metrics');
    expect(metricsRes.status).toBe(200);
    expect(metricsRes.headers['content-type']).toContain('text/plain');
    expect(metricsRes.text).toContain('yt_studio_process_uptime_seconds');
    expect(metricsRes.text).toContain('yt_studio_db_connected 1');
    expect(metricsRes.text).toContain('yt_studio_http_requests_total{method="GET",route="/api/v1/health/live",status_class="2xx"}');
  });

  it('dispatches HMAC-signed system alerts and throttles duplicates within cooldown', async () => {
    const fetchMock = vi.fn<FetchLike>(async () => new Response('ok', { status: 200 }));
    const secret = 'test_alert_hmac_secret_min_32_characters';
    const alertSvc = new SystemAlertService({
      cooldownMs: 60_000,
      webhookUrl: 'https://ops.example.com/webhook',
      signingSecret: secret,
      fetchFn: fetchMock,
    });

    const first = await alertSvc.notify({
      code: 'DB_CONNECTION_DEGRADED',
      severity: 'CRITICAL',
      message: 'Primary replica set disconnected',
    });
    expect(first).toEqual({ dispatched: true, throttled: false, webhookDelivered: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const callArgs = fetchMock.mock.calls[0];
    const init = callArgs?.[1];
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const expectedSig = `sha256=${crypto
      .createHmac('sha256', secret)
      .update(String(init?.body ?? ''))
      .digest('hex')}`;
    expect(headers['X-YT-Signature-256']).toBe(expectedSig);

    const second = await alertSvc.notify({
      code: 'DB_CONNECTION_DEGRADED',
      severity: 'CRITICAL',
      message: 'Primary replica set disconnected',
    });
    expect(second).toEqual({ dispatched: false, throttled: true, webhookDelivered: false });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('validates Prometheus scrape and alert rules YAML configurations', () => {
    const repoRoot = path.resolve(process.cwd(), '../..');
    const promConfig = YAML.parse(
      fs.readFileSync(path.join(repoRoot, 'infra/monitoring/prometheus.yml'), 'utf8'),
    );
    expect(promConfig.scrape_configs[0].metrics_path).toBe('/api/v1/health/metrics');

    const alertRules = YAML.parse(
      fs.readFileSync(path.join(repoRoot, 'infra/monitoring/alert-rules.yml'), 'utf8'),
    );
    const ruleNames = alertRules.groups[0].rules.map((r: { alert: string }) => r.alert);
    expect(ruleNames).toContain('MongoDisconnected');
    expect(ruleNames).toContain('ApiHigh5xxErrorRate');
    expect(ruleNames).toContain('DeadLetterQueueSurge');
  });
});
