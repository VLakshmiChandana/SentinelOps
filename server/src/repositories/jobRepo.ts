import { getDb, withTransaction } from '../db/connection.js';
import { newId } from '../utils/crypto.js';

export interface BackgroundJob {
  id: string;
  workspace_id: string;
  job_type: string;
  payload_json: string;
  status: string;
  attempts: number;
  max_attempts: number;
}

export const jobRepo = {
  enqueue(workspaceId: string, jobType: string, payload: Record<string, unknown>, maxAttempts = 3): string {
    const id = newId();
    getDb()
      .prepare(
        `INSERT INTO background_jobs (id, workspace_id, job_type, payload_json, status, attempts, max_attempts)
         VALUES (?, ?, ?, ?, 'pending', 0, ?)`
      )
      .run(id, workspaceId, jobType, JSON.stringify(payload), maxAttempts);
    return id;
  },

  claimNext(): BackgroundJob | null {
    return withTransaction((db) => {
      const now = new Date().toISOString();
      const job = db
        .prepare(
          `SELECT * FROM background_jobs
           WHERE status = 'pending' AND run_after <= ?
           ORDER BY created_at ASC LIMIT 1`
        )
        .get(now) as BackgroundJob | undefined;
      if (!job) return null;

      db.prepare(
        `UPDATE background_jobs SET status = 'processing', attempts = attempts + 1, locked_at = ?, updated_at = ? WHERE id = ?`
      ).run(now, now, job.id);

      return { ...job, attempts: job.attempts + 1, status: 'processing' };
    });
  },

  markCompleted(id: string): void {
    getDb()
      .prepare(`UPDATE background_jobs SET status = 'completed', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`)
      .run(id);
  },

  markFailed(job: BackgroundJob, errorMessage: string): void {
    const shouldRetry = job.attempts < job.max_attempts;
    const backoffSec = Math.pow(2, job.attempts) * 3;
    const nextRun = new Date(Date.now() + backoffSec * 1000).toISOString();
    getDb()
      .prepare(
        `UPDATE background_jobs SET status = ?, run_after = ?, last_error = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`
      )
      .run(shouldRetry ? 'pending' : 'failed', nextRun, errorMessage.slice(0, 500), job.id);
  },

  listRecent(workspaceId: string, limit = 15) {
    return getDb()
      .prepare(
        `SELECT id, job_type, status, attempts, max_attempts, last_error, created_at, updated_at
         FROM background_jobs WHERE workspace_id = ? ORDER BY created_at DESC LIMIT ?`
      )
      .all(workspaceId, limit);
  },

  hasPendingInvestigation(workspaceId: string, incidentId: string): boolean {
    const rows = getDb()
      .prepare(
        `SELECT payload_json FROM background_jobs
         WHERE workspace_id = ? AND job_type = 'run_investigation' AND status IN ('pending', 'processing')`
      )
      .all(workspaceId) as Array<{ payload_json: string }>;
    return rows.some((r) => {
      try {
        const parsed = JSON.parse(r.payload_json) as { incidentId?: string };
        return parsed.incidentId === incidentId;
      } catch {
        return false;
      }
    });
  },

  recoverStale(): number {
    const cutoff = new Date(Date.now() - 5 * 60_000).toISOString();
    return getDb()
      .prepare(`UPDATE background_jobs SET status = 'pending', locked_at = NULL WHERE status = 'processing' AND locked_at < ?`)
      .run(cutoff).changes;
  },
};
