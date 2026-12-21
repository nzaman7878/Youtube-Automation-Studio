import express, { type Express } from 'express';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import { config } from './config.js';
import { requestIdMiddleware } from './middlewares/request-id.middleware.js';
import { loggingMiddleware } from './middlewares/logging.middleware.js';
import { httpMetricsMiddleware } from './telemetry/http-metrics.js';
import { createGlobalApiRateLimiter } from './middlewares/rate-limit.middleware.js';
import { youTubeClientService } from './services/youtube-client.service.js';
import { quotaTrackerService } from './services/quota-tracker.service.js';
import {
  createCorsMiddleware,
  createSecurityHeadersMiddleware,
  parseAllowedOrigins,
  permissionsPolicyMiddleware,
} from './middlewares/security.middleware.js';
import { errorMiddleware } from './middlewares/error.middleware.js';
import { notFoundMiddleware } from './middlewares/not-found.middleware.js';
import { type IRateLimitStore } from './services/rate-limit-store.js';
import v1Routes from './routes/index.js';

export interface CreateAppOptions {
  rateLimitStore?: IRateLimitStore;
  globalRateLimitMax?: number;
  allowedOrigins?: string[];
  trustProxy?: boolean | number | string;
}

export function createApp(options: CreateAppOptions = {}): Express {
  youTubeClientService.setQuotaHook(quotaTrackerService);
  const app: Express = express();

  app.disable('x-powered-by');
  if (options.trustProxy !== undefined) {
    app.set('trust proxy', options.trustProxy);
  } else if (config.NODE_ENV === 'production') {
    app.set('trust proxy', 1);
  }

  // Security headers
  app.use(createSecurityHeadersMiddleware(config.NODE_ENV));
  app.use(permissionsPolicyMiddleware);

  // Cross-Origin Resource Sharing
  app.use(
    createCorsMiddleware(options.allowedOrigins ?? parseAllowedOrigins(config.CORS_ORIGIN)),
  );

  // Response compression (skip SSE streams so chunks flush immediately)
  app.use(
    compression({
      filter: (req, res) => {
        if (req.headers.accept?.includes('text/event-stream')) {
          return false;
        }
        return compression.filter(req, res);
      },
    }),
  );

  // Request parsing (retain rawBody buffer for HMAC webhook signature verification)
  app.use(
    express.json({
      limit: '10mb',
      verify: (req, _res, buf) => {
        (req as express.Request & { rawBody?: string }).rawBody = buf.toString('utf8');
      },
    }),
  );
  app.use(express.urlencoded({ extended: true, limit: '10mb' }));
  app.use(cookieParser());

  // Tracing, Logging & Telemetry
  app.use(requestIdMiddleware);
  app.use(loggingMiddleware);
  app.use(httpMetricsMiddleware);

  // Health root alias
  app.use('/health', (_req, res) => {
    res.redirect(301, '/api/v1/health');
  });

  // API v1 Global Rate Limiting & Routing
  app.use('/api/v1', createGlobalApiRateLimiter(options.rateLimitStore, options.globalRateLimitMax), v1Routes);

  // Catch unmatched routes (404)
  app.use(notFoundMiddleware);

  // Centralized Global Error Handler
  app.use(errorMiddleware);

  return app;
}

export const app: Express = createApp();
export default app;
