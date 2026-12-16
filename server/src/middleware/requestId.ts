import type { Request, Response, NextFunction } from 'express';
import { newId } from '../utils/crypto.js';
import { logger } from '../utils/logger.js';

declare global {
  namespace Express {
    interface Request {
      requestId?: string;
      rawBody?: string;
    }
  }
}

export function requestIdMiddleware(req: Request, res: Response, next: NextFunction): void {
  const id = (req.header('x-request-id') || newId()).slice(0, 64);
  req.requestId = id;
  res.setHeader('X-Request-Id', id);

  const start = Date.now();
  res.on('finish', () => {
    if (req.path.startsWith('/api')) {
      logger.info('http_request', {
        requestId: id,
        method: req.method,
        path: req.path,
        status: res.statusCode,
        durationMs: Date.now() - start,
      });
    }
  });
  next();
}
