import type { Request, Response } from 'express';
import { authRepo } from '../repositories/authRepo.js';
import { DEMO_WORKSPACE_ID } from '../db/seed.js';
import { env } from '../config/env.js';
import { generateOpaqueToken, hashPassword, sha256Hex, verifyPassword } from '../utils/crypto.js';
import { Errors } from '../utils/errors.js';
import { SESSION_COOKIE_NAME } from '../middleware/auth.js';
import type { AuthUser, UserRole } from '../types/index.js';

function isHttpsRequest(req?: Request): boolean {
  if (!req) return false;
  if (req.secure) return true;
  const proto = req.header('x-forwarded-proto');
  return typeof proto === 'string' && proto.split(',')[0].trim().toLowerCase() === 'https';
}

function attachSessionCookie(req: Request | undefined, res: Response, token: string): void {
  const https = isHttpsRequest(req);
  const maxAge = 7 * 24 * 60 * 60 * 1000;
  // Use SameSite=None; Secure; Partitioned on HTTPS so cross-site preview iframes accept the cookie,
  // while keeping Lax on local plain-HTTP http://127.0.0.1.
  res.cookie(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: https ? 'none' : 'lax',
    secure: https,
    path: '/',
    maxAge,
    ...(https ? ({ partitioned: true } as Record<string, unknown>) : {}),
  });
}

export const authService = {
  register(
    params: { workspaceName: string; name: string; email: string; password: string },
    req: Request,
    res: Response
  ): { user: AuthUser; token: string } {
    const existing = authRepo.findUserByEmail(params.email);
    if (existing) {
      throw Errors.conflict('An account with this email already exists.');
    }
    const user = authRepo.createWorkspaceWithAdmin({
      workspaceName: params.workspaceName.trim(),
      name: params.name.trim(),
      email: params.email.trim().toLowerCase(),
      passwordHash: hashPassword(params.password),
    });
    const token = generateOpaqueToken();
    authRepo.createSession(sha256Hex(token), user.id, user.workspaceId, req.header('user-agent'));
    attachSessionCookie(req, res, token);
    return { user, token };
  },

  login(params: { email: string; password: string }, req: Request, res: Response): { user: AuthUser; token: string } {
    const found = authRepo.findUserByEmail(params.email.trim());
    if (!found || !verifyPassword(params.password, found.passwordHash)) {
      throw Errors.unauthorized('Invalid email or password.');
    }
    const token = generateOpaqueToken();
    authRepo.createSession(sha256Hex(token), found.user.id, found.user.workspaceId, req.header('user-agent'));
    attachSessionCookie(req, res, token);
    return { user: found.user, token };
  },

  demoLogin(role: UserRole, req: Request, res: Response): { user: AuthUser; token: string } {
    if (!env.ENABLE_DEMO_LOGIN) {
      throw Errors.forbidden('Demo login is disabled in this environment.');
    }
    const user = authRepo.findDemoUserByRole(DEMO_WORKSPACE_ID, role);
    if (!user) {
      throw Errors.notFound(`Demo ${role} user`);
    }
    const token = generateOpaqueToken();
    authRepo.createSession(sha256Hex(token), user.id, user.workspaceId, req.header('user-agent'));
    attachSessionCookie(req, res, token);
    return { user, token };
  },

  logout(token: string | undefined, req: Request, res: Response): void {
    if (token) {
      authRepo.deleteSessionByHash(sha256Hex(token));
    }
    const https = isHttpsRequest(req);
    res.clearCookie(SESSION_COOKIE_NAME, {
      path: '/',
      sameSite: https ? 'none' : 'lax',
      secure: https,
      ...(https ? ({ partitioned: true } as Record<string, unknown>) : {}),
    });
  },
};
