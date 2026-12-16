import type { Request, Response } from 'express';
import { authService } from '../services/authService.js';
import { extractSessionCandidates } from '../middleware/auth.js';
import { aiRouterService } from '../services/aiRouterService.js';
import { getActiveOpenAiKey } from '../config/env.js';

export const authController = {
  register(req: Request, res: Response) {
    const { user, token } = authService.register(req.body, req, res);
    res.status(201).json({ user, token, aiMode: aiRouterService.getMode(user.workspaceId) });
  },

  login(req: Request, res: Response) {
    const { user, token } = authService.login(req.body, req, res);
    res.json({ user, token, aiMode: aiRouterService.getMode(user.workspaceId) });
  },

  demoLogin(req: Request, res: Response) {
    const { user, token } = authService.demoLogin(req.body.role, req, res);
    res.json({ user, token, aiMode: aiRouterService.getMode(user.workspaceId) });
  },

  logout(req: Request, res: Response) {
    const candidates = extractSessionCandidates(req);
    for (const t of candidates) {
      authService.logout(t, req, res);
    }
    if (candidates.length === 0) {
      authService.logout(undefined, req, res);
    }
    res.json({ ok: true });
  },

  me(req: Request, res: Response) {
    const keyInfo = getActiveOpenAiKey(req.user!.workspaceId);
    res.json({
      user: req.user,
      aiMode: keyInfo.key ? 'live' : 'demo',
      aiKeySource: keyInfo.source,
    });
  },
};
