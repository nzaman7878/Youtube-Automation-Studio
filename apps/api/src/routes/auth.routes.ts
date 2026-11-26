import { Router } from 'express';
import { RegisterUserSchema } from '@yt-studio/shared';
import { AuthController, authController } from '../controllers/auth.controller.js';
import { validateBody } from '../middlewares/validate.middleware.js';

export function createAuthRouter(controller: AuthController = authController): Router {
  const router = Router();

  router.post('/register', validateBody(RegisterUserSchema), controller.register);

  return router;
}

export default createAuthRouter();
