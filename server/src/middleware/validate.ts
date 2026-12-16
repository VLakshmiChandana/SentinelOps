import type { Request, Response, NextFunction } from 'express';
import type { ZodSchema } from 'zod';
import { Errors } from '../utils/errors.js';

export function validateBody<T>(schema: ZodSchema<T>) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      next(Errors.badRequest('Request body validation failed', parsed.error.flatten().fieldErrors));
      return;
    }
    req.body = parsed.data;
    next();
  };
}

export function validateQuery<T>(schema: ZodSchema<T>) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const parsed = schema.safeParse(req.query);
    if (!parsed.success) {
      next(Errors.badRequest('Query parameter validation failed', parsed.error.flatten().fieldErrors));
      return;
    }
    req.query = parsed.data as unknown as Request['query'];
    next();
  };
}
