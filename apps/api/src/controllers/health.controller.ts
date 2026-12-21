import { type Request, type Response } from 'express';
import { sendSuccess } from '../utils/response.js';
import { config } from '../config.js';
import { database, DatabaseState } from '../database/connection.js';
import { httpMetricsCollector } from '../telemetry/http-metrics.js';
import { QuotaConstants } from '@yt-studio/shared';

export interface HealthCheckData {
  status: 'healthy' | 'degraded';
  version: string;
  environment: string;
  timestamp: string;
  uptimeSeconds: number;
  memory: {
    rssMb: number;
    heapTotalMb: number;
    heapUsedMb: number;
  };
  services: {
    api: 'up';
    database: DatabaseState | 'connected';
    redis: 'pending_connection' | 'connected';
  };
  quota: {
    defaultLimit: number;
    circuitBreakerThresholdPercent: number;
  };
}

export function getHealthStatus(_req: Request, res: Response): Response {
  const memoryUsage = process.memoryUsage();
  const dbState = database.getState();

  const healthData: HealthCheckData = {
    status: 'healthy',
    version: '1.0.0',
    environment: config.NODE_ENV,
    timestamp: new Date().toISOString(),
    uptimeSeconds: Math.floor(process.uptime()),
    memory: {
      rssMb: Math.round((memoryUsage.rss / 1024 / 1024) * 100) / 100,
      heapTotalMb: Math.round((memoryUsage.heapTotal / 1024 / 1024) * 100) / 100,
      heapUsedMb: Math.round((memoryUsage.heapUsed / 1024 / 1024) * 100) / 100,
    },
    services: {
      api: 'up',
      database: dbState,
      redis: 'pending_connection',
    },
    quota: {
      defaultLimit: QuotaConstants.DEFAULT_DAILY_QUOTA_LIMIT,
      circuitBreakerThresholdPercent: QuotaConstants.CIRCUIT_BREAKER_THRESHOLD_PERCENT,
    },
  };

  return sendSuccess(res, healthData);
}

export function getLivenessProbe(_req: Request, res: Response): Response {
  return sendSuccess(res, {
    status: 'alive',
    uptimeSeconds: Math.floor(process.uptime()),
    timestamp: new Date().toISOString(),
  });
}

export function getReadinessProbe(_req: Request, res: Response): Response {
  const dbState = database.getState();
  const isReady = dbState === DatabaseState.CONNECTED;

  if (!isReady) {
    return res.status(503).json({
      success: false,
      error: {
        code: 'SERVICE_UNAVAILABLE',
        message: 'Database connection is not ready',
        details: { database: dbState },
      },
    });
  }

  return sendSuccess(res, {
    status: 'ready',
    database: dbState,
    timestamp: new Date().toISOString(),
  });
}

export function getPrometheusMetrics(_req: Request, res: Response): Response {
  res.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
  return res.status(200).send(httpMetricsCollector.renderPrometheusText());
}
