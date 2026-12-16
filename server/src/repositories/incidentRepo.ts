import type Database from 'better-sqlite3';
import { getDb, safeJsonParse } from '../db/connection.js';
import type { IncidentStatus, Severity } from '../types/index.js';
import { newId } from '../utils/crypto.js';

export interface IncidentListRow {
  id: string;
  workspace_id: string;
  incident_key: string;
  service_id: string | null;
  service_name: string | null;
  service_slug: string | null;
  fingerprint: string;
  title: string;
  summary: string;
  severity: Severity;
  status: IncidentStatus;
  assignee_id: string | null;
  assignee_name: string | null;
  assignee_color: string | null;
  alert_count: number;
  dedup_saved_count: number;
  sla_ack_due_at: string;
  sla_resolve_due_at: string;
  sla_breached: number;
  acknowledged_at: string | null;
  mitigated_at: string | null;
  resolved_at: string | null;
  root_cause: string | null;
  suspect_deployment_id: string | null;
  suggested_rollback: string | null;
  suggested_patch: string | null;
  patch_file_path: string | null;
  confidence_score: number | null;
  tags_json: string;
  tags: string[];
  is_simulated: number;
  region_code: string | null;
  reference_label: string | null;
  reference_url: string | null;
  reference_date: string | null;
  root_cause_class: string | null;
  created_at: string;
  updated_at: string;
}

function hydrate(row: Record<string, unknown>): IncidentListRow {
  return {
    ...(row as unknown as IncidentListRow),
    tags: safeJsonParse<string[]>(row.tags_json as string, []),
  };
}

export const incidentRepo = {
  syncFts(db: Database.Database, incidentId: string): void {
    const row = db
      .prepare('SELECT id, workspace_id, incident_key, title, summary, root_cause, tags_json FROM incidents WHERE id = ?')
      .get(incidentId) as
      | {
          id: string;
          workspace_id: string;
          incident_key: string;
          title: string;
          summary: string;
          root_cause: string | null;
          tags_json: string;
        }
      | undefined;
    db.prepare('DELETE FROM incidents_fts WHERE incident_id = ?').run(incidentId);
    if (!row) return;
    const tags = safeJsonParse<string[]>(row.tags_json, []).join(' ');
    db.prepare(
      `INSERT INTO incidents_fts (incident_id, workspace_id, incident_key, title, summary, root_cause, tags)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(row.id, row.workspace_id, row.incident_key, row.title, row.summary, row.root_cause ?? '', tags);
  },

  nextIncidentKey(db: Database.Database, workspaceId: string): string {
    const row = db
      .prepare('SELECT next_incident_num FROM workspace_sequences WHERE workspace_id = ?')
      .get(workspaceId) as { next_incident_num: number } | undefined;
    const num = row?.next_incident_num ?? 1001;
    if (row) {
      db.prepare('UPDATE workspace_sequences SET next_incident_num = ? WHERE workspace_id = ?').run(num + 1, workspaceId);
    } else {
      db.prepare('INSERT INTO workspace_sequences (workspace_id, next_incident_num) VALUES (?, ?)').run(workspaceId, num + 1);
    }
    return `INC-${num}`;
  },

  list(
    workspaceId: string,
    filters: { status?: string; severity?: string; serviceId?: string; q?: string; limit?: number }
  ): IncidentListRow[] {
    const clauses: string[] = ['i.workspace_id = ?'];
    const params: unknown[] = [workspaceId];

    if (filters.status && filters.status !== 'all') {
      if (filters.status === 'active') {
        clauses.push("i.status != 'resolved'");
      } else {
        clauses.push('i.status = ?');
        params.push(filters.status);
      }
    }
    if (filters.severity && filters.severity !== 'all') {
      clauses.push('i.severity = ?');
      params.push(filters.severity);
    }
    if (filters.serviceId && filters.serviceId !== 'all') {
      clauses.push('i.service_id = ?');
      params.push(filters.serviceId);
    }

    let joinFts = '';
    if (filters.q && filters.q.trim().length > 0) {
      const cleaned = filters.q
        .trim()
        .replace(/["'*()]/g, ' ')
        .split(/\s+/)
        .filter(Boolean)
        .map((t) => `"${t}"*`)
        .join(' OR ');
      if (cleaned) {
        joinFts = 'JOIN incidents_fts fts ON fts.incident_id = i.id';
        clauses.push('fts.workspace_id = ? AND incidents_fts MATCH ?');
        params.push(workspaceId, cleaned);
      }
    }

    const rawLimit = filters.limit === undefined ? 50 : Number(filters.limit);
    const limit = Number.isFinite(rawLimit) && rawLimit >= 1 ? Math.min(Math.floor(rawLimit), 200) : 50;
    params.push(limit);

    const rows = getDb()
      .prepare(
        `SELECT i.*,
          s.name AS service_name, s.slug AS service_slug,
          u.name AS assignee_name, u.avatar_color AS assignee_color
         FROM incidents i
         ${joinFts}
         LEFT JOIN services s ON s.id = i.service_id
         LEFT JOIN users u ON u.id = i.assignee_id
         WHERE ${clauses.join(' AND ')}
         ORDER BY CASE WHEN i.status = 'resolved' THEN 1 ELSE 0 END,
                  CASE i.severity WHEN 'P0' THEN 1 WHEN 'P1' THEN 2 WHEN 'P2' THEN 3 ELSE 4 END,
                  i.created_at DESC
         LIMIT ?`
      )
      .all(...params) as Array<Record<string, unknown>>;

    return rows.map(hydrate);
  },

  findById(workspaceId: string, idOrKey: string): IncidentListRow | null {
    const row = getDb()
      .prepare(
        `SELECT i.*,
          s.name AS service_name, s.slug AS service_slug,
          u.name AS assignee_name, u.avatar_color AS assignee_color
         FROM incidents i
         LEFT JOIN services s ON s.id = i.service_id
         LEFT JOIN users u ON u.id = i.assignee_id
         WHERE i.workspace_id = ? AND (i.id = ? OR upper(i.incident_key) = upper(?))`
      )
      .get(workspaceId, idOrKey, idOrKey) as Record<string, unknown> | undefined;
    return row ? hydrate(row) : null;
  },

  findOpenByFingerprint(db: Database.Database, workspaceId: string, fingerprint: string) {
    return db
      .prepare(
        `SELECT * FROM incidents WHERE workspace_id = ? AND fingerprint = ? AND status != 'resolved' ORDER BY created_at DESC LIMIT 1`
      )
      .get(workspaceId, fingerprint) as Record<string, unknown> | undefined;
  },

  findAlertByIdempotency(db: Database.Database, workspaceId: string, key: string) {
    return db
      .prepare('SELECT id, incident_id FROM alerts WHERE workspace_id = ? AND idempotency_key = ?')
      .get(workspaceId, key) as { id: string; incident_id: string } | undefined;
  },

  listAlerts(workspaceId: string, incidentId: string) {
    const rows = getDb()
      .prepare(
        `SELECT * FROM alerts WHERE workspace_id = ? AND incident_id = ? ORDER BY last_seen_at DESC`
      )
      .all(workspaceId, incidentId) as Array<Record<string, unknown>>;
    return rows.map((r): Record<string, unknown> & { labels: Record<string, unknown>; raw_payload: Record<string, unknown> } => ({
      ...r,
      labels: safeJsonParse<Record<string, unknown>>(r.labels_json as string, {}),
      raw_payload: safeJsonParse<Record<string, unknown>>(r.raw_payload_json as string, {}),
    }));
  },

  listTimeline(workspaceId: string, incidentId: string) {
    const rows = getDb()
      .prepare(
        `SELECT * FROM timeline_events WHERE workspace_id = ? AND incident_id = ? ORDER BY created_at ASC`
      )
      .all(workspaceId, incidentId) as Array<Record<string, unknown>>;
    return rows.map((r): Record<string, unknown> & { metadata: Record<string, unknown> } => ({
      ...r,
      metadata: safeJsonParse<Record<string, unknown>>(r.metadata_json as string, {}),
    }));
  },

  appendTimeline(
    db: Database.Database,
    params: {
      workspaceId: string;
      incidentId: string;
      actorType: 'user' | 'ai' | 'system' | 'webhook';
      actorId?: string | null;
      actorName: string;
      eventType: string;
      message: string;
      metadata?: Record<string, unknown>;
    }
  ) {
    const id = newId();
    const createdAt = new Date().toISOString();
    db.prepare(
      `INSERT INTO timeline_events (id, workspace_id, incident_id, actor_type, actor_id, actor_name, event_type, message, metadata_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      params.workspaceId,
      params.incidentId,
      params.actorType,
      params.actorId ?? null,
      params.actorName,
      params.eventType,
      params.message,
      JSON.stringify(params.metadata ?? {}),
      createdAt
    );
    return { id, created_at: createdAt, ...params };
  },

  countOpenForService(workspaceId: string, serviceId: string): number {
    const r = getDb()
      .prepare(
        `SELECT COUNT(*) AS c FROM incidents WHERE workspace_id = ? AND service_id = ? AND status != 'resolved'`
      )
      .get(workspaceId, serviceId) as { c: number };
    return r.c;
  },
};
