import type { Request, Response, NextFunction } from 'express';
import { authRepo } from '../repositories/authRepo.js';
import { sha256Hex } from '../utils/crypto.js';
import { Errors } from '../utils/errors.js';
import { logger } from '../utils/logger.js';
import type { AuthUser } from '../types/index.js';

export const SESSION_COOKIE_NAME = 'sentinelops_sid';
export const SESSION_HEADER_NAME = 'x-sentinel-session';

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

export function extractSessionCandidates(req: Request): string[] {
  const cookieToken = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
  const customHeader = req.header(SESSION_HEADER_NAME)?.trim();
  const authHeader = req.header('authorization');
  const bearerToken = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : undefined;
  const queryToken =
    typeof req.query._st === 'string'
      ? req.query._st.trim()
      : typeof req.query.token === 'string'
        ? req.query.token.trim()
        : undefined;

  // Ordered priority: HTTP-only cookie -> dedicated custom header (not touched by reverse proxies)
  // -> query session param (for EventSource & proxies that strip auth headers) -> Authorization Bearer.
  const seen = new Set<string>();
  const list: string[] = [];
  for (const raw of [cookieToken, customHeader, queryToken, bearerToken]) {
    if (raw && raw.length >= 16 && !seen.has(raw)) {
      seen.add(raw);
      list.push(raw);
    }
  }
  return list;
}

export function requireAuth(req: Request, _res: Response, next: NextFunction): void {
  const candidates = extractSessionCandidates(req);

  for (const token of candidates) {
    const user = authRepo.findSessionUser(sha256Hex(token));
    if (user) {
      req.user = user;
      next();
      return;
    }
  }

  if (req.path !== '/auth/me') {
    logger.warn('auth_rejected', {
      method: req.method,
      path: req.path,
      hasCk: Boolean(req.cookies?.[SESSION_COOKIE_NAME]),
      hasXs: Boolean(req.header(SESSION_HEADER_NAME)),
      hasAu: Boolean(req.header('authorization')),
      hasQt: Boolean(req.query._st || req.query.token),
    });
  }

  next(
    Errors.unauthorized(
      candidates.length === 0 ? 'Please sign in to access SentinelOps' : 'Session expired or invalid. Please sign in again.'
    )
  );
}
