import cors, { type CorsOptions } from 'cors';
import helmet from 'helmet';
import { type NextFunction, type Request, type RequestHandler, type Response } from 'express';
import { config } from '../config.js';
import { ForbiddenError } from '../errors/app-error.js';

/**
 * Parses comma-separated `CORS_ORIGIN` configuration into a normalized origin allowlist.
 * Never permits wildcard `*` when credentialed requests are enabled.
 */
export function parseAllowedOrigins(rawOrigins: string = config.CORS_ORIGIN): string[] {
  return rawOrigins
    .split(',')
    .map((entry) => entry.trim().replace(/\/+$/, ''))
    .filter((entry) => entry.length > 0 && entry !== '*');
}

/**
 * Configures strict HTTP security headers tailored for an API service.
 */
export function createSecurityHeadersMiddleware(nodeEnv: string = config.NODE_ENV): RequestHandler {
  const isProduction = nodeEnv === 'production';

  return helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'none'"],
        frameAncestors: ["'none'"],
        baseUri: ["'none'"],
        formAction: ["'none'"],
      },
    },
    frameguard: { action: 'deny' },
    noSniff: true,
    referrerPolicy: { policy: 'no-referrer' },
    crossOriginOpenerPolicy: { policy: 'same-origin' },
    crossOriginResourcePolicy: { policy: 'same-site' },
    hsts: isProduction
      ? {
          maxAge: 31_536_000,
          includeSubDomains: true,
          preload: true,
        }
      : false,
  });
}

/**
 * Attaches restrictive Permissions-Policy header to disable unnecessary browser capabilities.
 */
export function permissionsPolicyMiddleware(_req: Request, res: Response, next: NextFunction): void {
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  next();
}

/**
 * Prevents intermediaries/browsers from caching sensitive auth token or CSRF responses.
 */
export function noStoreCacheHeaders(_req: Request, res: Response, next: NextFunction): void {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  next();
}

/**
 * Strict credentialed CORS middleware enforcing an explicit origin allowlist.
 */
export function createCorsMiddleware(
  allowedOrigins: string[] = parseAllowedOrigins(config.CORS_ORIGIN),
): RequestHandler {
  const allowedSet = new Set(allowedOrigins.map((origin) => origin.toLowerCase()));

  const corsOptions: CorsOptions = {
    origin: (requestOrigin, callback) => {
      if (!requestOrigin) {
        callback(null, true);
        return;
      }

      const normalized = requestOrigin.trim().replace(/\/+$/, '').toLowerCase();
      if (allowedSet.has(normalized)) {
        callback(null, true);
        return;
      }

      callback(
        new ForbiddenError(
          'Origin not allowed by CORS policy',
          { origin: requestOrigin },
          'CORS_ORIGIN_FORBIDDEN',
        ),
      );
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'X-Request-Id',
      'X-Workspace-Id',
      'X-CSRF-Token',
    ],
    exposedHeaders: [
      'X-Request-Id',
      'RateLimit-Limit',
      'RateLimit-Remaining',
      'RateLimit-Reset',
      'Retry-After',
    ],
    maxAge: 600,
    optionsSuccessStatus: 204,
  };

  return cors(corsOptions);
}
