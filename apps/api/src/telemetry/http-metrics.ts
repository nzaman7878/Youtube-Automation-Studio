import { type NextFunction, type Request, type Response } from 'express';
import { DatabaseState, database } from '../database/connection.js';
import { QuotaConstants } from '@yt-studio/shared';

interface RouteCounterEntry {
  method: string;
  route: string;
  statusClass: string;
  count: number;
  durationMsTotal: number;
  maxDurationMs: number;
}

/**
 * Normalizes dynamic path segments (Mongo ObjectIds, UUIDs, numeric IDs)
 * to keep Prometheus metric cardinality bounded.
 */
export function normalizeMetricPath(rawPath: string): string {
  const pathOnly = rawPath.split('?')[0] || '/';
  return pathOnly
    .replace(/\/[0-9a-fA-F]{24}(?=\/|$)/g, '/:id')
    .replace(/\/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}(?=\/|$)/gi, '/:uuid')
    .replace(/\/\d+(?=\/|$)/g, '/:num');
}

export class HttpMetricsCollector {
  private readonly entries = new Map<string, RouteCounterEntry>();

  public record(method: string, rawPath: string, statusCode: number, durationMs: number): void {
    const normalizedMethod = method.toUpperCase();
    const route = normalizeMetricPath(rawPath);
    const statusClass = `${Math.floor(statusCode / 100)}xx`;
    const key = `${normalizedMethod}:${route}:${statusClass}`;

    const existing = this.entries.get(key);
    if (existing) {
      existing.count += 1;
      existing.durationMsTotal += durationMs;
      existing.maxDurationMs = Math.max(existing.maxDurationMs, durationMs);
      return;
    }

    this.entries.set(key, {
      method: normalizedMethod,
      route,
      statusClass,
      count: 1,
      durationMsTotal: durationMs,
      maxDurationMs: durationMs,
    });
  }

  public getSnapshot(): RouteCounterEntry[] {
    return Array.from(this.entries.values());
  }

  public reset(): void {
    this.entries.clear();
  }

  public renderPrometheusText(): string {
    const mem = process.memoryUsage();
    const dbConnected = database.getState() === DatabaseState.CONNECTED ? 1 : 0;

    const lines: string[] = [
      '# HELP yt_studio_process_uptime_seconds API process uptime in seconds',
      '# TYPE yt_studio_process_uptime_seconds gauge',
      `yt_studio_process_uptime_seconds ${Math.floor(process.uptime())}`,
      '# HELP yt_studio_process_memory_rss_bytes Resident set size memory in bytes',
      '# TYPE yt_studio_process_memory_rss_bytes gauge',
      `yt_studio_process_memory_rss_bytes ${mem.rss}`,
      '# HELP yt_studio_db_connected MongoDB connection readiness (1 = connected, 0 = disconnected)',
      '# TYPE yt_studio_db_connected gauge',
      `yt_studio_db_connected ${dbConnected}`,
      '# HELP yt_studio_youtube_quota_circuit_breaker_percent Configured YouTube quota circuit breaker threshold percent',
      '# TYPE yt_studio_youtube_quota_circuit_breaker_percent gauge',
      `yt_studio_youtube_quota_circuit_breaker_percent ${QuotaConstants.CIRCUIT_BREAKER_THRESHOLD_PERCENT}`,
      '# HELP yt_studio_http_requests_total Total HTTP requests grouped by method, normalized route, and status class',
      '# TYPE yt_studio_http_requests_total counter',
    ];

    for (const entry of this.entries.values()) {
      const escapedRoute = entry.route.replace(/"/g, '\\"');
      lines.push(
        `yt_studio_http_requests_total{method="${entry.method}",route="${escapedRoute}",status_class="${entry.statusClass}"} ${entry.count}`,
      );
    }

    lines.push(
      '# HELP yt_studio_http_request_duration_ms_sum Cumulative HTTP request duration in milliseconds',
      '# TYPE yt_studio_http_request_duration_ms_sum counter',
    );
    for (const entry of this.entries.values()) {
      const escapedRoute = entry.route.replace(/"/g, '\\"');
      lines.push(
        `yt_studio_http_request_duration_ms_sum{method="${entry.method}",route="${escapedRoute}",status_class="${entry.statusClass}"} ${Math.round(entry.durationMsTotal * 100) / 100}`,
      );
    }

    return `${lines.join('\n')}\n`;
  }
}

export const httpMetricsCollector = new HttpMetricsCollector();

export function httpMetricsMiddleware(req: Request, res: Response, next: NextFunction): void {
  const startNs = process.hrtime.bigint();
  res.on('finish', () => {
    const elapsedMs = Number(process.hrtime.bigint() - startNs) / 1_000_000;
    const rawPath = req.originalUrl || req.url || '/';
    httpMetricsCollector.record(req.method, rawPath, res.statusCode, elapsedMs);
  });
  next();
}
