import { Router } from 'express';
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

export function createAuthRouter(controller: AuthController = authController): Router {
  const router = Router();

  router.post('/register', validateBody(RegisterUserSchema), controller.register);
  router.post('/verify-email', validateBody(VerifyEmailSchema), controller.verifyEmail);
  router.post(
    '/resend-verification',
    validateBody(ResendVerificationSchema),
    controller.resendVerification,
  );
  router.post('/forgot-password', validateBody(ForgotPasswordSchema), controller.forgotPassword);
  router.post('/reset-password', validateBody(ResetPasswordSchema), controller.resetPassword);
  router.post('/login', validateBody(LoginUserSchema), controller.login);
  router.post('/refresh', controller.refresh);
  router.post('/logout', controller.logout);
  router.get('/me', authenticate, controller.me);

  return router;
}

export default createAuthRouter();
