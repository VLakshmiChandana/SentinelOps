import type { Request, Response, NextFunction } from 'express';
import { AppError } from '../utils/errors.js';
import { logger } from '../utils/logger.js';
import { env } from '../config/env.js';

export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction): void {
  if (res.headersSent) return;

  if (err instanceof AppError) {
    res.status(err.statusCode).json({
      error: {
        code: err.code,
        message: err.message,
        ...(err.details ? { details: err.details } : {}),
        requestId: req.requestId,
      },
    });
    return;
  }

  // Malformed JSON request body from express.json()
  const parseErr = err as { type?: string; status?: number };
  if (parseErr?.type === 'entity.parse.failed' || (err instanceof SyntaxError && parseErr?.status === 400)) {
    res.status(400).json({
      error: {
        code: 'INVALID_JSON',
        message: 'Malformed JSON request body.',
        requestId: req.requestId,
      },
    });
    return;
  }

  // SQLite constraint handling
  const sqliteErr = err as { code?: string; message?: string };
  if (sqliteErr?.code === 'SQLITE_CONSTRAINT_UNIQUE') {
    res.status(409).json({
      error: {
        code: 'CONFLICT',
        message: 'A record with this unique identifier already exists.',
        requestId: req.requestId,
      },
    });
    return;
  }
  if (sqliteErr?.code === 'SQLITE_CONSTRAINT_FOREIGNKEY') {
    res.status(400).json({
      error: {
        code: 'INVALID_REFERENCE',
        message: 'Referenced record does not exist.',
        requestId: req.requestId,
      },
    });
    return;
  }

  logger.error('unhandled_error', {
    requestId: req.requestId,
    path: req.path,
    message: err instanceof Error ? err.message : String(err),
    stack: err instanceof Error ? err.stack : undefined,
  });

  res.status(500).json({
    error: {
      code: 'INTERNAL_ERROR',
      message: env.NODE_ENV === 'production' ? 'Unexpected server error' : (err as Error)?.message || 'Unknown error',
      requestId: req.requestId,
    },
  });
}
