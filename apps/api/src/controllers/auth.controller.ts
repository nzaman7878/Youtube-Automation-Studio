import { type Request, type Response, type NextFunction, type CookieOptions } from 'express';
import {
  type ForgotPasswordInput,
  type LoginUserInput,
  type RegisterUserInput,
  type ResendVerificationInput,
  type ResetPasswordInput,
  type VerifyEmailInput,
} from '@yt-studio/shared';
import { authService, type AuthService } from '../services/auth.service.js';
import { sendCreated, sendSuccess } from '../utils/response.js';
import { UnauthorizedError } from '../errors/app-error.js';
import { type AuthenticatedRequest } from '../middlewares/auth.middleware.js';
import { clearCsrfToken, issueCsrfToken } from '../middlewares/csrf.middleware.js';
import { config } from '../config.js';
import { parseDurationToMs } from '../utils/jwt.js';

export const REFRESH_COOKIE_NAME = 'yt_refresh_token';

function getRefreshCookieOptions(): CookieOptions {
  return {
    httpOnly: true,
    secure: config.NODE_ENV === 'production',
    sameSite: 'strict',
    path: '/api/v1/auth',
    maxAge: parseDurationToMs(config.JWT_REFRESH_EXPIRES_IN),
  };
}

export class AuthController {
  private readonly service: AuthService;

  constructor(service: AuthService = authService) {
    this.service = service;
  }

  public register = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = await this.service.register(req.body as RegisterUserInput);
      sendCreated(res, { user });
    } catch (err) {
      next(err);
    }
  };

  public verifyEmail = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { token } = req.body as VerifyEmailInput;
      const user = await this.service.verifyEmail(token);
      sendSuccess(res, { user, verified: true });
    } catch (err) {
      next(err);
    }
  };

  public resendVerification = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const { email } = req.body as ResendVerificationInput;
      await this.service.resendVerification(email);
      sendSuccess(res, {
        message: 'If an unverified account exists for that email, a verification link has been sent.',
      });
    } catch (err) {
      next(err);
    }
  };

  public forgotPassword = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const { email } = req.body as ForgotPasswordInput;
      await this.service.forgotPassword(email);
      sendSuccess(res, {
        message: 'If an account exists for that email, a password reset link has been sent.',
      });
    } catch (err) {
      next(err);
    }
  };

  public resetPassword = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const { token, newPassword } = req.body as ResetPasswordInput;
      await this.service.resetPassword(token, newPassword);
      sendSuccess(res, { passwordReset: true });
    } catch (err) {
      next(err);
    }
  };

  public csrfToken = (_req: Request, res: Response): void => {
    const token = issueCsrfToken(res);
    sendSuccess(res, { csrfToken: token });
  };

  public login = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await this.service.login(req.body as LoginUserInput, {
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
      });

      res.cookie(REFRESH_COOKIE_NAME, result.refreshToken, getRefreshCookieOptions());
      const csrfToken = issueCsrfToken(res);
      sendSuccess(res, {
        user: result.user,
        accessToken: result.accessToken,
        csrfToken,
      });
    } catch (err) {
      next(err);
    }
  };

  public refresh = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const rawToken = req.cookies?.[REFRESH_COOKIE_NAME] as string | undefined;
    if (!rawToken) {
      next(new UnauthorizedError('Refresh token cookie missing'));
      return;
    }

    try {
      const result = await this.service.refreshSession(rawToken, {
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
      });

      res.cookie(REFRESH_COOKIE_NAME, result.refreshToken, getRefreshCookieOptions());
      const csrfToken = issueCsrfToken(res);
      sendSuccess(res, {
        accessToken: result.accessToken,
        csrfToken,
      });
    } catch (err) {
      res.clearCookie(REFRESH_COOKIE_NAME, {
        httpOnly: true,
        secure: config.NODE_ENV === 'production',
        sameSite: 'strict',
        path: '/api/v1/auth',
      });
      clearCsrfToken(res);
      next(err);
    }
  };

  public logout = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const rawToken = req.cookies?.[REFRESH_COOKIE_NAME] as string | undefined;
      await this.service.logout(rawToken);
      res.clearCookie(REFRESH_COOKIE_NAME, {
        httpOnly: true,
        secure: config.NODE_ENV === 'production',
        sameSite: 'strict',
        path: '/api/v1/auth',
      });
      clearCsrfToken(res);
      sendSuccess(res, { loggedOut: true });
    } catch (err) {
      next(err);
    }
  };

  public me = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!authReq.authUser) {
        throw new UnauthorizedError('Authentication required');
      }
      const user = await this.service.getProfile(authReq.authUser.id);
      sendSuccess(res, { user });
    } catch (err) {
      next(err);
    }
  };
}

export const authController = new AuthController();
