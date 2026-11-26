import crypto from 'node:crypto';
import {
  type CookieOptions,
  type NextFunction,
  type Request,
  type RequestHandler,
  type Response,
} from 'express';
import { config } from '../config.js';
import { ForbiddenError } from '../errors/app-error.js';
import { parseDurationToMs } from '../utils/jwt.js';

export const CSRF_COOKIE_NAME = 'yt_csrf_token';
export const CSRF_HEADER_NAME = 'x-csrf-token';
const SAFE_HTTP_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function generateCsrfToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

export function getCsrfCookieOptions(): CookieOptions {
  return {
    httpOnly: false,
    secure: config.NODE_ENV === 'production',
    sameSite: 'strict',
    path: '/',
    maxAge: parseDurationToMs(config.JWT_REFRESH_EXPIRES_IN),
  };
}

export function issueCsrfToken(res: Response): string {
  const token = generateCsrfToken();
  res.cookie(CSRF_COOKIE_NAME, token, getCsrfCookieOptions());
  return token;
}

export function clearCsrfToken(res: Response): void {
  res.clearCookie(CSRF_COOKIE_NAME, {
    httpOnly: false,
    secure: config.NODE_ENV === 'production',
    sameSite: 'strict',
    path: '/',
  });
}

function timingSafeTokenEqual(cookieToken: string, headerToken: string): boolean {
  const cookieBuf = Buffer.from(cookieToken, 'utf8');
  const headerBuf = Buffer.from(headerToken, 'utf8');
  if (cookieBuf.length === 0 || cookieBuf.length !== headerBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(cookieBuf, headerBuf);
}

export interface CsrfProtectionOptions {
  /**
   * When set, CSRF validation only triggers when any listed cookie is present on the request.
   * Useful for `/refresh` & `/logout` so unauthenticated cookie-less requests yield 401/idempotent 200.
   */
  protectCookiesNamed?: string[];
}

/**
 * Double-Submit Cookie CSRF protection verifying `X-CSRF-Token` header matches `yt_csrf_token` cookie.
 */
export function createCsrfProtection(options: CsrfProtectionOptions = {}): RequestHandler {
  const watchedCookies = options.protectCookiesNamed;

  return (req: Request, _res: Response, next: NextFunction): void => {
    if (SAFE_HTTP_METHODS.has(req.method.toUpperCase())) {
      next();
      return;
    }

    const cookies = (req.cookies ?? {}) as Record<string, unknown>;
    if (watchedCookies && watchedCookies.length > 0) {
      const hasProtectedCookie = watchedCookies.some(
        (name) => typeof cookies[name] === 'string' && String(cookies[name]).length > 0,
      );
      if (!hasProtectedCookie) {
        next();
        return;
      }
    }

    const cookieToken = cookies[CSRF_COOKIE_NAME];
    const headerToken = req.get(CSRF_HEADER_NAME);

    if (
      typeof cookieToken !== 'string' ||
      typeof headerToken !== 'string' ||
      !timingSafeTokenEqual(cookieToken, headerToken)
    ) {
      next(
        new ForbiddenError(
          'Invalid or missing CSRF token',
          undefined,
          'CSRF_TOKEN_INVALID',
        ),
      );
      return;
    }

    next();
  };
}

export const requireCsrfProtection = createCsrfProtection();
export const requireCsrfForCookieSession = createCsrfProtection({
  protectCookiesNamed: ['yt_refresh_token', CSRF_COOKIE_NAME],
});
