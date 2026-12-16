import { getDb } from '../db/connection.js';

export const analyticsRepo = {
  getDashboardSummary(workspaceId: string) {
    const db = getDb();

    const activeCounts = db
      .prepare(
        `SELECT
          COUNT(*) AS total_active,
          SUM(CASE WHEN severity = 'P0' THEN 1 ELSE 0 END) AS p0,
          SUM(CASE WHEN severity = 'P1' THEN 1 ELSE 0 END) AS p1,
          SUM(CASE WHEN severity = 'P2' THEN 1 ELSE 0 END) AS p2,
          SUM(CASE WHEN severity = 'P3' THEN 1 ELSE 0 END) AS p3
         FROM incidents WHERE workspace_id = ? AND status != 'resolved'`
      )
      .get(workspaceId) as { total_active: number; p0: number; p1: number; p2: number; p3: number };

    const noiseStats = db
      .prepare(
        `SELECT COALESCE(SUM(alert_count), 0) AS total_alerts,
                COALESCE(SUM(dedup_saved_count), 0) AS dedup_saved,
                COUNT(*) AS total_incidents
         FROM incidents WHERE workspace_id = ?`
      )
      .get(workspaceId) as { total_alerts: number; dedup_saved: number; total_incidents: number };

    const mttaRow = db
      .prepare(
        `SELECT AVG((julianday(acknowledged_at) - julianday(created_at)) * 1440.0) AS avg_mtta_min
         FROM incidents WHERE workspace_id = ? AND acknowledged_at IS NOT NULL AND acknowledged_at >= created_at`
      )
      .get(workspaceId) as { avg_mtta_min: number | null };

    const mttrRow = db
      .prepare(
        `SELECT AVG((julianday(resolved_at) - julianday(created_at)) * 1440.0) AS avg_mttr_min
         FROM incidents WHERE workspace_id = ? AND resolved_at IS NOT NULL AND resolved_at >= created_at`
      )
      .get(workspaceId) as { avg_mttr_min: number | null };

    const slaRow = db
      .prepare(
        `SELECT COUNT(*) AS total, SUM(CASE WHEN sla_breached = 0 THEN 1 ELSE 0 END) AS within_sla
         FROM incidents WHERE workspace_id = ?`
      )
      .get(workspaceId) as { total: number; within_sla: number };

    const serviceHealth = db
      .prepare(
        `SELECT
          COUNT(*) AS total,
          SUM(CASE WHEN health_status = 'healthy' THEN 1 ELSE 0 END) AS healthy,
          SUM(CASE WHEN health_status = 'degraded' THEN 1 ELSE 0 END) AS degraded,
          SUM(CASE WHEN health_status = 'outage' THEN 1 ELSE 0 END) AS outage
         FROM services WHERE workspace_id = ?`
      )
      .get(workspaceId) as { total: number; healthy: number; degraded: number; outage: number };

    const aiCost = db
      .prepare(
        `SELECT
          COALESCE(SUM(cost_usd), 0) AS total_cost,
          COALESCE(SUM(baseline_sol_cost_usd), 0) AS baseline_cost,
          COALESCE(SUM(total_tokens), 0) AS total_tokens,
          COUNT(*) AS total_calls
         FROM ai_usage_logs WHERE workspace_id = ?`
      )
      .get(workspaceId) as { total_cost: number; baseline_cost: number; total_tokens: number; total_calls: number };

    const savingsUsd = Math.max(0, aiCost.baseline_cost - aiCost.total_cost);
    const savingsPct = aiCost.baseline_cost > 0 ? (savingsUsd / aiCost.baseline_cost) * 100 : 0;
    const noiseReductionPct = noiseStats.total_alerts > 0 ? (noiseStats.dedup_saved / noiseStats.total_alerts) * 100 : 0;

    return {
      activeIncidents: {
        total: activeCounts.total_active || 0,
        p0: activeCounts.p0 || 0,
        p1: activeCounts.p1 || 0,
        p2: activeCounts.p2 || 0,
        p3: activeCounts.p3 || 0,
      },
      mttaMinutes: Number((mttaRow.avg_mtta_min ?? 0).toFixed(1)),
      mttrMinutes: Number((mttrRow.avg_mttr_min ?? 0).toFixed(1)),
      slaCompliancePct: slaRow.total > 0 ? Number(((slaRow.within_sla / slaRow.total) * 100).toFixed(1)) : 100,
      noiseReductionPct: Number(noiseReductionPct.toFixed(1)),
      totalAlertsIngested: noiseStats.total_alerts,
      dedupSaved: noiseStats.dedup_saved,
      totalIncidents: noiseStats.total_incidents,
      serviceHealth: {
        total: serviceHealth.total || 0,
        healthy: serviceHealth.healthy || 0,
        degraded: serviceHealth.degraded || 0,
        outage: serviceHealth.outage || 0,
      },
      aiFinOps: {
        totalCostUsd: Number(aiCost.total_cost.toFixed(4)),
        baselineSolCostUsd: Number(aiCost.baseline_cost.toFixed(4)),
        savingsUsd: Number(savingsUsd.toFixed(4)),
        savingsPct: Number(savingsPct.toFixed(1)),
        totalTokens: aiCost.total_tokens,
        totalCalls: aiCost.total_calls,
      },
    };
  },

  getTelemetry(workspaceId: string) {
    const db = getDb();

    const byTier = db
      .prepare(
        `SELECT
          tier,
          COUNT(*) AS calls,
          COALESCE(SUM(prompt_tokens), 0) AS prompt_tokens,
          COALESCE(SUM(completion_tokens), 0) AS completion_tokens,
          COALESCE(SUM(reasoning_tokens), 0) AS reasoning_tokens,
          COALESCE(SUM(total_tokens), 0) AS total_tokens,
          COALESCE(SUM(cost_usd), 0) AS cost_usd,
          COALESCE(SUM(baseline_sol_cost_usd), 0) AS baseline_sol_cost_usd,
          COALESCE(AVG(latency_ms), 0) AS avg_latency_ms
         FROM ai_usage_logs
         WHERE workspace_id = ?
         GROUP BY tier`
      )
      .all(workspaceId) as Array<Record<string, unknown>>;

    const dailySeries = db
      .prepare(
        `SELECT
          substr(created_at, 1, 10) AS day,
          SUM(CASE WHEN tier = 'luna' THEN 1 ELSE 0 END) AS luna_calls,
          SUM(CASE WHEN tier = 'terra' THEN 1 ELSE 0 END) AS terra_calls,
          SUM(CASE WHEN tier = 'sol' THEN 1 ELSE 0 END) AS sol_calls,
          ROUND(SUM(cost_usd), 5) AS actual_cost,
          ROUND(SUM(baseline_sol_cost_usd), 5) AS baseline_cost,
          SUM(total_tokens) AS tokens
         FROM ai_usage_logs
         WHERE workspace_id = ?
         GROUP BY substr(created_at, 1, 10)
         ORDER BY day ASC`
      )
      .all(workspaceId);

    const byStage = db
      .prepare(
        `SELECT stage, tier, COUNT(*) AS calls, ROUND(AVG(latency_ms), 0) AS avg_latency_ms, ROUND(SUM(cost_usd), 5) AS cost_usd
         FROM ai_usage_logs
         WHERE workspace_id = ?
         GROUP BY stage, tier
         ORDER BY calls DESC`
      )
      .all(workspaceId);

    const recentLogs = db
      .prepare(
        `SELECT l.*, i.incident_key
         FROM ai_usage_logs l
         LEFT JOIN incidents i ON i.id = l.incident_id
         WHERE l.workspace_id = ?
         ORDER BY l.created_at DESC
         LIMIT 40`
      )
      .all(workspaceId);

    const totals = db
      .prepare(
        `SELECT
          COUNT(*) AS total_calls,
          COALESCE(SUM(cost_usd), 0) AS total_cost,
          COALESCE(SUM(baseline_sol_cost_usd), 0) AS baseline_cost,
          COALESCE(SUM(total_tokens), 0) AS total_tokens,
          COALESCE(SUM(reasoning_tokens), 0) AS reasoning_tokens,
          COALESCE(AVG(latency_ms), 0) AS avg_latency_ms,
          COALESCE(SUM(CASE WHEN mode = 'live' THEN 1 ELSE 0 END), 0) AS live_calls,
          COALESCE(SUM(CASE WHEN status = 'fallback' THEN 1 ELSE 0 END), 0) AS fallback_calls
         FROM ai_usage_logs WHERE workspace_id = ?`
      )
      .get(workspaceId) as Record<string, number>;

    return { totals, byTier, dailySeries, byStage, recentLogs };
  },

  getSchemaInspection(workspaceId?: string) {
    const db = getDb();
    const tables = db
      .prepare(
        `SELECT name FROM sqlite_master
         WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'incidents_fts_%'
         ORDER BY name ASC`
      )
      .all() as Array<{ name: string }>;

    const tableStats = tables.map((t) => {
      if (workspaceId) {
        if (t.name === 'workspaces') {
          const r = db.prepare(`SELECT COUNT(*) AS c FROM workspaces WHERE id = ?`).get(workspaceId) as { c: number };
          return { table: t.name, rows: r.c };
        }
        const cols = db.prepare(`PRAGMA table_info("${t.name}")`).all() as Array<{ name: string }>;
        if (cols.some((c) => c.name === 'workspace_id')) {
          const r = db.prepare(`SELECT COUNT(*) AS c FROM "${t.name}" WHERE workspace_id = ?`).get(workspaceId) as { c: number };
          return { table: t.name, rows: r.c };
        }
      }
      const countRow = db.prepare(`SELECT COUNT(*) AS c FROM "${t.name}"`).get() as { c: number };
      return { table: t.name, rows: countRow.c };
    });

    const migrations = db.prepare('SELECT version, name, applied_at FROM schema_migrations ORDER BY version ASC').all();
    const fk = db.pragma('foreign_keys', { simple: true });
    const journal = db.pragma('journal_mode', { simple: true });

    return { engine: 'SQLite 3 (PostgreSQL 17 DDL parity included)', foreignKeys: fk === 1, journalMode: journal, migrations, tables: tableStats };
  },
};
