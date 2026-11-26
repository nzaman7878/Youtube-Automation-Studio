import { type Request, type Response, type NextFunction } from 'express';
import { type RegisterUserInput } from '@yt-studio/shared';
import { authService, type AuthService } from '../services/auth.service.js';
import { sendCreated } from '../utils/response.js';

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
}

export const authController = new AuthController();
