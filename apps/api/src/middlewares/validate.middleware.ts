import { type Request, type Response, type NextFunction } from 'express';
import { type ZodTypeAny } from 'zod';

/**
 * Validates and sanitizes `req.body` against a Zod schema.
 * Strips unknown properties and forwards ZodError to the global error handler.
 */
export function validateBody(schema: ZodTypeAny) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const result = schema.safeParse(req.body);
    if (!result.success) {
      next(result.error);
      return;
    }
    req.body = result.data;
    next();
  };
}
