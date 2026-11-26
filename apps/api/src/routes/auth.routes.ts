import { Router, type RequestHandler } from 'express';
import {
  ForgotPasswordSchema,
  LoginUserSchema,
  RegisterUserSchema,
  ResendVerificationSchema,
  ResetPasswordSchema,
  VerifyEmailSchema,
} from '@yt-studio/shared';
import { AuthController, authController } from '../controllers/auth.controller.js';
import { validateBody } from '../middlewares/validate.middleware.js';
import { authenticate } from '../middlewares/auth.middleware.js';
import { requireCsrfForCookieSession } from '../middlewares/csrf.middleware.js';
import { noStoreCacheHeaders } from '../middlewares/security.middleware.js';
import {
  createAuthLoginRateLimiter,
  createAuthRefreshRateLimiter,
  createAuthSensitiveRateLimiter,
} from '../middlewares/rate-limit.middleware.js';
import { type IRateLimitStore } from '../services/rate-limit-store.js';

export interface AuthRouterRateLimiters {
  loginLimiter?: RequestHandler;
  sensitiveLimiter?: RequestHandler;
  refreshLimiter?: RequestHandler;
  store?: IRateLimitStore;
}

export function createAuthRouter(
  controller: AuthController = authController,
  limiters: AuthRouterRateLimiters = {},
): Router {
  const router = Router();
  const loginLimiter = limiters.loginLimiter ?? createAuthLoginRateLimiter(limiters.store);
  const sensitiveLimiter =
    limiters.sensitiveLimiter ?? createAuthSensitiveRateLimiter(limiters.store);
  const refreshLimiter = limiters.refreshLimiter ?? createAuthRefreshRateLimiter(limiters.store);

  router.use(noStoreCacheHeaders);

  router.get('/csrf-token', controller.csrfToken);
  router.post(
    '/register',
    sensitiveLimiter,
    validateBody(RegisterUserSchema),
    controller.register,
  );
  router.post('/verify-email', sensitiveLimiter, validateBody(VerifyEmailSchema), controller.verifyEmail);
  router.post(
    '/resend-verification',
    sensitiveLimiter,
    validateBody(ResendVerificationSchema),
    controller.resendVerification,
  );
  router.post(
    '/forgot-password',
    sensitiveLimiter,
    validateBody(ForgotPasswordSchema),
    controller.forgotPassword,
  );
  router.post(
    '/reset-password',
    sensitiveLimiter,
    validateBody(ResetPasswordSchema),
    controller.resetPassword,
  );
  router.post('/login', loginLimiter, validateBody(LoginUserSchema), controller.login);
  router.post('/refresh', refreshLimiter, requireCsrfForCookieSession, controller.refresh);
  router.post('/logout', requireCsrfForCookieSession, controller.logout);
  router.get('/me', authenticate, controller.me);

  return router;
}

export default createAuthRouter();
