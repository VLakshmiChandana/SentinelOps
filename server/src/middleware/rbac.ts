import type { Request, Response, NextFunction } from 'express';
import type { UserRole } from '../types/index.js';
import { Errors } from '../utils/errors.js';

export function requireRole(...allowed: UserRole[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      next(Errors.unauthorized());
      return;
    }
    if (!allowed.includes(req.user.role)) {
      next(
        Errors.forbidden(
          `Role "${req.user.role}" cannot perform this action. Required: ${allowed.join(' or ')}.`
        )
      );
      return;
    }
    next();
  };
}
