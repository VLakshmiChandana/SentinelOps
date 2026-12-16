import { getDb, safeJsonParse } from '../db/connection.js';
import type { AiMode, InvestigationStep, ModelTier, ReasoningEffort, RoutingPolicy } from '../types/index.js';
import { newId } from '../utils/crypto.js';

export const investigationRepo = {
  create(params: {
    workspaceId: string;
    incidentId: string;
    mode: AiMode;
    triggeredBy: string;
    steps: InvestigationStep[];
  }): string {
    const id = newId();
    getDb()
      .prepare(
        `INSERT INTO ai_investigations (id, workspace_id, incident_id, status, mode, triggered_by, steps_json, started_at)
         VALUES (?, ?, ?, 'running', ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now'))`
      )
      .run(id, params.workspaceId, params.incidentId, params.mode, params.triggeredBy, JSON.stringify(params.steps));
    return id;
  },

  updateSteps(id: string, steps: InvestigationStep[], mode?: AiMode): void {
    if (mode) {
      getDb()
        .prepare('UPDATE ai_investigations SET steps_json = ?, mode = ? WHERE id = ?')
        .run(JSON.stringify(steps), mode, id);
    } else {
      getDb().prepare('UPDATE ai_investigations SET steps_json = ? WHERE id = ?').run(JSON.stringify(steps), id);
    }
  },

  complete(
    id: string,
    data: {
      mode: AiMode;
      steps: InvestigationStep[];
      rootCause: string;
      impactSummary: string;
      confidenceScore: number;
      suspectDeploymentId: string | null;
      matchedRunbookId: string | null;
      rollbackCommands: string[];
      codePatch: string | null;
      patchFilePath: string | null;
      securityNotes: string;
      totalTokens: number;
      totalCostUsd: number;
      baselineCostUsd: number;
      latencyMs: number;
    }
  ): void {
    getDb()
      .prepare(
        `UPDATE ai_investigations SET
          status = 'completed',
          mode = ?,
          steps_json = ?,
          root_cause_hypothesis = ?,
          impact_summary = ?,
          confidence_score = ?,
          suspect_deployment_id = ?,
          matched_runbook_id = ?,
          rollback_commands_json = ?,
          code_patch = ?,
          patch_file_path = ?,
          security_notes = ?,
          total_tokens = ?,
          total_cost_usd = ?,
          all_sol_baseline_cost_usd = ?,
          latency_ms = ?,
          completed_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
        WHERE id = ?`
      )
      .run(
        data.mode,
        JSON.stringify(data.steps),
        data.rootCause,
        data.impactSummary,
        data.confidenceScore,
        data.suspectDeploymentId,
        data.matchedRunbookId,
        JSON.stringify(data.rollbackCommands),
        data.codePatch,
        data.patchFilePath,
        data.securityNotes,
        data.totalTokens,
        data.totalCostUsd,
        data.baselineCostUsd,
        data.latencyMs,
        id
      );
  },

  fail(id: string, errorMessage: string, steps: InvestigationStep[]): void {
    getDb()
      .prepare(
        `UPDATE ai_investigations SET status = 'failed', error_message = ?, steps_json = ?, completed_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`
      )
      .run(errorMessage, JSON.stringify(steps), id);
  },

  listByIncident(workspaceId: string, incidentId: string) {
    const rows = getDb()
      .prepare(
        `SELECT * FROM ai_investigations WHERE workspace_id = ? AND incident_id = ? ORDER BY created_at DESC`
      )
      .all(workspaceId, incidentId) as Array<Record<string, unknown>>;
    return rows.map((r): Record<string, unknown> & { steps: InvestigationStep[]; rollback_commands: string[] } => ({
      ...r,
      steps: safeJsonParse<InvestigationStep[]>(r.steps_json as string, []),
      rollback_commands: safeJsonParse<string[]>(r.rollback_commands_json as string, []),
    }));
  },

  findById(workspaceId: string, id: string) {
    const r = getDb()
      .prepare('SELECT * FROM ai_investigations WHERE workspace_id = ? AND id = ?')
      .get(workspaceId, id) as Record<string, unknown> | undefined;
    if (!r) return null;
    return {
      ...r,
      steps: safeJsonParse<InvestigationStep[]>(r.steps_json as string, []),
      rollback_commands: safeJsonParse<string[]>(r.rollback_commands_json as string, []),
    };
  },

  logUsage(params: {
    workspaceId: string;
    incidentId?: string | null;
    investigationId?: string | null;
    stage: string;
    tier: ModelTier;
    modelId: string;
    reasoningEffort: ReasoningEffort;
    mode: AiMode;
    promptTokens: number;
    completionTokens: number;
    reasoningTokens: number;
    costUsd: number;
    baselineSolCostUsd: number;
    latencyMs: number;
    status: 'success' | 'fallback' | 'error';
    fallbackFrom?: string | null;
    errorMessage?: string | null;
  }): void {
    getDb()
      .prepare(
        `INSERT INTO ai_usage_logs (
          id, workspace_id, incident_id, investigation_id, stage, tier, model_id, reasoning_effort,
          mode, prompt_tokens, completion_tokens, reasoning_tokens, total_tokens,
          cost_usd, baseline_sol_cost_usd, latency_ms, status, fallback_from, error_message
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        newId(),
        params.workspaceId,
        params.incidentId ?? null,
        params.investigationId ?? null,
        params.stage,
        params.tier,
        params.modelId,
        params.reasoningEffort,
        params.mode,
        params.promptTokens,
        params.completionTokens,
        params.reasoningTokens,
        params.promptTokens + params.completionTokens,
        Number(params.costUsd.toFixed(6)),
        Number(params.baselineSolCostUsd.toFixed(6)),
        Math.round(params.latencyMs),
        params.status,
        params.fallbackFrom ?? null,
        params.errorMessage ?? null
      );
  },

  getRoutingPolicy(workspaceId: string): RoutingPolicy {
    const row = getDb()
      .prepare('SELECT * FROM ai_routing_policies WHERE workspace_id = ?')
      .get(workspaceId) as RoutingPolicy | undefined;
    if (row) return row;
    return {
      workspace_id: workspaceId,
      luna_model: 'gpt-5.6-luna',
      terra_model: 'gpt-5.6-terra',
      sol_model: 'gpt-5.6-sol',
      luna_effort: 'low',
      terra_effort: 'medium',
      sol_effort: 'high',
      auto_investigate_severities_json: '["P0","P1"]',
      fallback_enabled: 1,
      budget_downgrade_enabled: 1,
      updated_at: new Date().toISOString(),
    };
  },

  updateRoutingPolicy(
    workspaceId: string,
    patch: {
      lunaEffort?: ReasoningEffort;
      terraEffort?: ReasoningEffort;
      solEffort?: ReasoningEffort;
      autoInvestigateSeverities?: string[];
      fallbackEnabled?: boolean;
      budgetDowngradeEnabled?: boolean;
    }
  ): RoutingPolicy {
    getDb()
      .prepare(
        `UPDATE ai_routing_policies SET
          luna_effort = COALESCE(?, luna_effort),
          terra_effort = COALESCE(?, terra_effort),
          sol_effort = COALESCE(?, sol_effort),
          auto_investigate_severities_json = COALESCE(?, auto_investigate_severities_json),
          fallback_enabled = COALESCE(?, fallback_enabled),
          budget_downgrade_enabled = COALESCE(?, budget_downgrade_enabled),
          updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
         WHERE workspace_id = ?`
      )
      .run(
        patch.lunaEffort ?? null,
        patch.terraEffort ?? null,
        patch.solEffort ?? null,
        patch.autoInvestigateSeverities ? JSON.stringify(patch.autoInvestigateSeverities) : null,
        patch.fallbackEnabled === undefined ? null : patch.fallbackEnabled ? 1 : 0,
        patch.budgetDowngradeEnabled === undefined ? null : patch.budgetDowngradeEnabled ? 1 : 0,
        workspaceId
      );
    return this.getRoutingPolicy(workspaceId);
  },

  getMonthlySpendUsd(workspaceId: string): number {
    const monthStart = new Date();
    monthStart.setUTCDate(1);
    monthStart.setUTCHours(0, 0, 0, 0);
    const r = getDb()
      .prepare(
        `SELECT COALESCE(SUM(cost_usd), 0) AS total FROM ai_usage_logs WHERE workspace_id = ? AND created_at >= ?`
      )
      .get(workspaceId, monthStart.toISOString()) as { total: number };
    return r.total;
  },
};
