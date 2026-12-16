import type { Request, Response } from 'express';
import { getActiveOpenAiKey, maskSecret, setRuntimeOpenAiKey } from '../config/env.js';
import { aiRouterService } from '../services/aiRouterService.js';
import { investigationRepo } from '../repositories/investigationRepo.js';
import { authRepo } from '../repositories/authRepo.js';
import { analyticsRepo } from '../repositories/analyticsRepo.js';
import { jobRepo } from '../repositories/jobRepo.js';
import { getDb, safeJsonParse } from '../db/connection.js';
import { Errors } from '../utils/errors.js';

export const settingsController = {
  get(req: Request, res: Response) {
    const wsId = req.user!.workspaceId;
    const keyInfo = getActiveOpenAiKey(wsId);
    const policy = investigationRepo.getRoutingPolicy(wsId);
    const ws = authRepo.getWorkspace(wsId);
    const monthlySpend = investigationRepo.getMonthlySpendUsd(wsId);
    const users = authRepo.listWorkspaceUsers(wsId);
    const webhooks = getDb()
      .prepare('SELECT id, name, source_type, signing_secret, is_active, last_received_at, received_count FROM webhook_configs WHERE workspace_id = ?')
      .all(wsId);
    const schema = analyticsRepo.getSchemaInspection(wsId);
    const jobs = jobRepo.listRecent(wsId, 12);

    res.json({
      workspace: ws,
      ai: {
        mode: keyInfo.key ? 'live' : 'demo',
        keySource: keyInfo.source,
        maskedKey: maskSecret(keyInfo.key),
        monthlySpendUsd: Number(monthlySpend.toFixed(4)),
        policy: {
          ...policy,
          autoInvestigateSeverities: safeJsonParse<string[]>(policy.auto_investigate_severities_json, ['P0', 'P1']),
          fallbackEnabled: policy.fallback_enabled === 1,
          budgetDowngradeEnabled: policy.budget_downgrade_enabled === 1,
        },
      },
      users,
      webhooks:
        req.user!.role === 'admin'
          ? webhooks
          : (webhooks as Array<Record<string, unknown>>).map((w) => ({
              ...w,
              signing_secret: maskSecret(String(w.signing_secret)),
            })),
      schema,
      jobs,
    });
  },

  updateAiKey(req: Request, res: Response) {
    const wsId = req.user!.workspaceId;
    const key = typeof req.body.apiKey === 'string' ? req.body.apiKey.trim() : '';
    setRuntimeOpenAiKey(key.length > 0 ? key : null, wsId);
    const info = getActiveOpenAiKey(wsId);
    res.json({
      mode: info.key ? 'live' : 'demo',
      keySource: info.source,
      maskedKey: maskSecret(info.key),
      note: 'Key is stored in server RAM only (scoped to this workspace) — never written to disk, database, or logs.',
    });
  },

  async testAiConnection(req: Request, res: Response) {
    const result = await aiRouterService.testConnection(req.body?.apiKey, req.user!.workspaceId);
    res.json(result);
  },

  updateRoutingPolicy(req: Request, res: Response) {
    const wsId = req.user!.workspaceId;
    const updated = investigationRepo.updateRoutingPolicy(wsId, req.body);
    if (typeof req.body.monthlyBudgetUsd === 'number') {
      authRepo.updateWorkspaceBudget(wsId, req.body.monthlyBudgetUsd);
    }
    res.json({ policy: updated });
  },

  updateUserRole(req: Request, res: Response) {
    if (req.params.userId === req.user!.id && req.body.role !== 'admin') {
      throw Errors.badRequest('You cannot demote your own active admin session.');
    }
    const ok = authRepo.updateUserRole(req.user!.workspaceId, req.params.userId, req.body.role);
    if (!ok) throw Errors.notFound('User');
    res.json({ ok: true });
  },

  toggleOnCall(req: Request, res: Response) {
    const ok = authRepo.toggleOnCall(req.user!.workspaceId, req.params.userId, Boolean(req.body.active));
    if (!ok) throw Errors.notFound('User');
    res.json({ ok: true });
  },

  listUsers(req: Request, res: Response) {
    res.json({ users: authRepo.listWorkspaceUsers(req.user!.workspaceId) });
  },
};
