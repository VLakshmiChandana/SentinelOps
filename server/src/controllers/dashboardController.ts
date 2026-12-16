import type { Request, Response } from 'express';
import { analyticsRepo } from '../repositories/analyticsRepo.js';
import { incidentRepo } from '../repositories/incidentRepo.js';
import { serviceRepo } from '../repositories/serviceRepo.js';
import { runbookRepo } from '../repositories/runbookRepo.js';
import { authRepo } from '../repositories/authRepo.js';
import { aiRouterService } from '../services/aiRouterService.js';
import { getDb, safeJsonParse } from '../db/connection.js';

export const dashboardController = {
  overview(req: Request, res: Response) {
    const wsId = req.user!.workspaceId;
    const summary = analyticsRepo.getDashboardSummary(wsId);
    const activeIncidents = incidentRepo.list(wsId, { status: 'active', limit: 8 });
    const recentDeployments = serviceRepo.listDeployments(wsId, { limit: 6 });
    const services = serviceRepo.list(wsId);
    const telemetry = analyticsRepo.getTelemetry(wsId);
    const onCallTeam = (authRepo.listWorkspaceUsers(wsId) as Array<Record<string, unknown>>).filter(
      (u) => u.onCallActive === 1
    );
    const regions = getDb()
      .prepare('SELECT * FROM regions WHERE workspace_id = ? ORDER BY code ASC')
      .all(wsId);
    const benchmarkCount = (getDb().prepare('SELECT COUNT(*) AS c FROM outage_benchmarks').get() as { c: number }).c;

    res.json({
      summary,
      activeIncidents,
      recentDeployments,
      services,
      regions,
      benchmarkCount,
      dailyAiSeries: telemetry.dailySeries.slice(-10),
      byTier: telemetry.byTier,
      onCallTeam,
      aiMode: aiRouterService.getMode(wsId),
    });
  },

  benchmarks(req: Request, res: Response) {
    const provider = String(req.query.provider || '').trim();
    const rows = getDb()
      .prepare('SELECT * FROM outage_benchmarks ORDER BY occurred_date DESC')
      .all() as Array<Record<string, unknown>>;
    const items = rows
      .map((r) => ({ ...r, lessons: safeJsonParse<string[]>(r.lessons_json as string, []) }))
      .filter((r) => !provider || provider === 'all' || String((r as Record<string, unknown>).provider).toLowerCase() === provider.toLowerCase());
    res.json({ benchmarks: items });
  },

  telemetry(req: Request, res: Response) {
    const wsId = req.user!.workspaceId;
    const data = analyticsRepo.getTelemetry(wsId);
    const ws = authRepo.getWorkspace(wsId);
    res.json({
      ...data,
      monthlyBudgetUsd: ws?.monthly_ai_budget_usd ?? 250,
      aiMode: aiRouterService.getMode(wsId),
    });
  },

  globalSearch(req: Request, res: Response) {
    const wsId = req.user!.workspaceId;
    const q = String(req.query.q || '').trim();
    const incidents = incidentRepo.list(wsId, { q: q || undefined, limit: 8 });
    const services = serviceRepo
      .list(wsId)
      .filter((s) => !q || `${s.name} ${s.slug} ${s.owner_team}`.toLowerCase().includes(q.toLowerCase()))
      .slice(0, 6);
    const runbooks = runbookRepo.list(wsId, q || undefined).slice(0, 6);
    res.json({ incidents, services, runbooks });
  },
};
