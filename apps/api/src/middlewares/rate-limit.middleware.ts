import { type Request, type Response, type NextFunction } from 'express';
import { TooManyRequestsError } from '../errors/app-error.js';
import { type AuthenticatedRequest } from './auth.middleware.js';
import {
  getDefaultRateLimitStore,
  type IRateLimitStore,
} from '../services/rate-limit-store.js';

export interface RateLimitOptions {
  windowMs: number;
  max: number;
  keyPrefix: string;
  keyGenerator?: (req: Request) => string;
  skip?: (req: Request) => boolean;
  message?: string;
  store?: IRateLimitStore;
}

/**
 * Extracts normalized client IP using Express's resolved `req.ip` (respects `trust proxy`).
 */
export function extractClientIp(req: Request): string {
  const raw = req.ip ?? req.socket?.remoteAddress ?? 'unknown';
  return raw.startsWith('::ffff:') ? raw.slice(7) : raw;
}

function defaultKeyGenerator(req: Request): string {
  const authReq = req as AuthenticatedRequest;
  if (authReq.authUser?.id) {
    return `user:${authReq.authUser.id}`;
  }
  return `ip:${extractClientIp(req)}`;
}

/**
 * Sliding-window HTTP rate limiter emitting RFC `RateLimit-*` and `Retry-After` headers.
 */
export function createRateLimitMiddleware(options: RateLimitOptions) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (options.skip?.(req)) {
        next();
        return;
      }

      const store = options.store ?? getDefaultRateLimitStore();
      const identifier = (options.keyGenerator ?? defaultKeyGenerator)(req);
      const key = `${options.keyPrefix}:${identifier}`;
      const now = Date.now();
      const result = await store.consumeSlidingWindow(key, options.windowMs, options.max, now);

      const resetSeconds = Math.max(1, Math.ceil((result.resetAtMs - now) / 1000));
      res.setHeader('RateLimit-Limit', String(result.limit));
      res.setHeader('RateLimit-Remaining', String(result.remaining));
      res.setHeader('RateLimit-Reset', String(resetSeconds));

      if (!result.allowed) {
        res.setHeader('Retry-After', String(result.retryAfterSeconds));
        next(
          new TooManyRequestsError(
            options.message ?? 'Too many requests, please try again later',
            result.retryAfterSeconds,
            'RATE_LIMIT_EXCEEDED',
            {
              limit: result.limit,
              windowMs: options.windowMs,
            },
          ),
        );
        return;
      }

      next();
    } catch (err) {
      next(err);
    }
  };
}

const ONE_MINUTE_MS = 60 * 1000;
const FIFTEEN_MINUTES_MS = 15 * 60 * 1000;

export function createGlobalApiRateLimiter(store?: IRateLimitStore, max = 120) {
  return createRateLimitMiddleware({
    windowMs: ONE_MINUTE_MS,
    max,
    keyPrefix: 'rl:global',
    skip: (req) => req.path === '/health' || req.originalUrl === '/api/v1/health',
    message: 'API rate limit exceeded. Please slow down and try again shortly.',
    store,
  });
}

export function createAuthLoginRateLimiter(store?: IRateLimitStore, max = 15) {
  return createRateLimitMiddleware({
    windowMs: FIFTEEN_MINUTES_MS,
    max,
    keyPrefix: 'rl:auth:login',
    keyGenerator: (req) => `ip:${extractClientIp(req)}`,
    message: 'Too many login attempts from this IP. Please try again later.',
    store,
  });
}

export function createAuthSensitiveRateLimiter(store?: IRateLimitStore, max = 20) {
  return createRateLimitMiddleware({
    windowMs: FIFTEEN_MINUTES_MS,
    max,
    keyPrefix: 'rl:auth:sensitive',
    keyGenerator: (req) => `ip:${extractClientIp(req)}`,
    message: 'Too many authentication requests. Please try again later.',
    store,
  });
}

export function createAuthRefreshRateLimiter(store?: IRateLimitStore, max = 30) {
  return createRateLimitMiddleware({
    windowMs: FIFTEEN_MINUTES_MS,
    max,
    keyPrefix: 'rl:auth:refresh',
    keyGenerator: (req) => `ip:${extractClientIp(req)}`,
    message: 'Too many session refresh requests. Please try again later.',
    store,
  });
}
