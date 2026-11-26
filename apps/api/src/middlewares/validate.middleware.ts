import { type Request, type Response, type NextFunction } from 'express';
import { type ZodTypeAny } from 'zod';

export interface ValidatedQueryRequest<T = unknown> extends Request {
  validatedQuery?: T;
}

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

/**
 * Validates and sanitizes `req.query` against a Zod schema without mutating Express getter properties.
 */
export function validateQuery(schema: ZodTypeAny) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const result = schema.safeParse(req.query);
    if (!result.success) {
      next(result.error);
      return;
    }
    (req as ValidatedQueryRequest).validatedQuery = result.data;
    next();
  };
}
