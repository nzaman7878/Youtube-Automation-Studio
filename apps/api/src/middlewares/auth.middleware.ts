import { type Request, type Response, type NextFunction } from 'express';
import { type UserRole } from '@yt-studio/shared';
import { UnauthorizedError } from '../errors/app-error.js';
import { verifyAccessToken } from '../utils/jwt.js';

export interface AuthenticatedUser {
  id: string;
  email: string;
  role: UserRole;
}

export interface WorkspaceContext {
  workspaceId: string;
  role: UserRole;
}

export interface AuthenticatedRequest extends Request {
  authUser?: AuthenticatedUser;
  workspaceContext?: WorkspaceContext;
}

/**
 * Verifies the Bearer JWT access token and attaches `req.authUser`.
 */
export function authenticate(req: Request, _res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    next(new UnauthorizedError('Missing or invalid Authorization header'));
    return;
  }

  const token = authHeader.slice(7).trim();
  if (!token) {
    next(new UnauthorizedError('Access token is required'));
    return;
  }

  try {
    const payload = verifyAccessToken(token);
    (req as AuthenticatedRequest).authUser = {
      id: payload.sub,
      email: payload.email,
      role: payload.role,
    };
    next();
  } catch (err) {
    next(err);
  }
}
