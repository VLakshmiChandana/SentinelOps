import { getDb, safeJsonParse } from '../db/connection.js';
import type { ServiceHealth } from '../types/index.js';
import { newId } from '../utils/crypto.js';

export interface ServiceRow {
  id: string;
  workspace_id: string;
  slug: string;
  name: string;
  description: string;
  tier: string;
  owner_team: string;
  repo_url: string;
  language: string;
  health_status: ServiceHealth;
  uptime_30d: number;
  p95_latency_ms: number;
  error_rate_pct: number;
  pos_x: number;
  pos_y: number;
  open_incidents?: number;
}

export const serviceRepo = {
  list(workspaceId: string): ServiceRow[] {
    return getDb()
      .prepare(
        `SELECT s.*,
          (SELECT COUNT(*) FROM incidents i WHERE i.service_id = s.id AND i.workspace_id = s.workspace_id AND i.status != 'resolved') AS open_incidents
         FROM services s
         WHERE s.workspace_id = ?
         ORDER BY CASE s.tier WHEN 'tier-0' THEN 1 WHEN 'tier-1' THEN 2 ELSE 3 END, s.name ASC`
      )
      .all(workspaceId) as ServiceRow[];
  },

  findById(workspaceId: string, id: string): ServiceRow | null {
    const row = getDb()
      .prepare('SELECT * FROM services WHERE workspace_id = ? AND id = ?')
      .get(workspaceId, id) as ServiceRow | undefined;
    return row ?? null;
  },

  findBySlug(workspaceId: string, slug: string): ServiceRow | null {
    const row = getDb()
      .prepare('SELECT * FROM services WHERE workspace_id = ? AND lower(slug) = lower(?)')
      .get(workspaceId, slug) as ServiceRow | undefined;
    return row ?? null;
  },

  listDependencies(workspaceId: string) {
    return getDb()
      .prepare(
        `SELECT id, source_service_id, target_service_id, dependency_type
         FROM service_dependencies WHERE workspace_id = ?`
      )
      .all(workspaceId) as Array<{
      id: string;
      source_service_id: string;
      target_service_id: string;
      dependency_type: string;
    }>;
  },

  updateHealth(workspaceId: string, serviceId: string, health: ServiceHealth, metrics?: { p95?: number; err?: number }) {
    if (metrics) {
      getDb()
        .prepare(
          `UPDATE services SET health_status = ?, p95_latency_ms = COALESCE(?, p95_latency_ms), error_rate_pct = COALESCE(?, error_rate_pct)
           WHERE workspace_id = ? AND id = ?`
        )
        .run(health, metrics.p95 ?? null, metrics.err ?? null, workspaceId, serviceId);
    } else {
      getDb()
        .prepare(`UPDATE services SET health_status = ? WHERE workspace_id = ? AND id = ?`)
        .run(health, workspaceId, serviceId);
    }
  },

  listDeployments(workspaceId: string, opts?: { serviceId?: string; limit?: number }) {
    const limit = Math.min(opts?.limit ?? 20, 100);
    const rows = opts?.serviceId
      ? (getDb()
          .prepare(
            `SELECT d.*, s.name AS service_name, s.slug AS service_slug
             FROM deployments d JOIN services s ON s.id = d.service_id
             WHERE d.workspace_id = ? AND d.service_id = ?
             ORDER BY d.deployed_at DESC LIMIT ?`
          )
          .all(workspaceId, opts.serviceId, limit) as Array<Record<string, unknown>>)
      : (getDb()
          .prepare(
            `SELECT d.*, s.name AS service_name, s.slug AS service_slug
             FROM deployments d JOIN services s ON s.id = d.service_id
             WHERE d.workspace_id = ?
             ORDER BY d.deployed_at DESC LIMIT ?`
          )
          .all(workspaceId, limit) as Array<Record<string, unknown>>);

    return rows.map((r): Record<string, unknown> & { files_changed: string[] } => ({
      ...r,
      files_changed: safeJsonParse<string[]>(r.files_changed_json as string, []),
    }));
  },

  findDeploymentById(workspaceId: string, id: string) {
    const row = getDb()
      .prepare(
        `SELECT d.*, s.name AS service_name, s.slug AS service_slug
         FROM deployments d JOIN services s ON s.id = d.service_id
         WHERE d.workspace_id = ? AND d.id = ?`
      )
      .get(workspaceId, id) as Record<string, unknown> | undefined;
    if (!row) return null;
    return { ...row, files_changed: safeJsonParse<string[]>(row.files_changed_json as string, []) };
  },

  createDeployment(params: {
    workspaceId: string;
    serviceId: string;
    commitSha: string;
    branch?: string;
    authorName: string;
    commitMessage: string;
    filesChanged: string[];
    diffSummary: string;
    diffPatch: string;
    status?: string;
    deployedAt?: string;
  }): string {
    const id = newId();
    getDb()
      .prepare(
        `INSERT INTO deployments (id, workspace_id, service_id, commit_sha, branch, author_name, commit_message, files_changed_json, diff_summary, diff_patch, status, deployed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        params.workspaceId,
        params.serviceId,
        params.commitSha,
        params.branch ?? 'main',
        params.authorName,
        params.commitMessage,
        JSON.stringify(params.filesChanged),
        params.diffSummary,
        params.diffPatch,
        params.status ?? 'succeeded',
        params.deployedAt ?? new Date().toISOString()
      );
    return id;
  },

  markDeploymentRolledBack(workspaceId: string, deploymentId: string): boolean {
    const info = getDb()
      .prepare(`UPDATE deployments SET status = 'rolled_back' WHERE workspace_id = ? AND id = ?`)
      .run(workspaceId, deploymentId);
    return info.changes > 0;
  },
};
