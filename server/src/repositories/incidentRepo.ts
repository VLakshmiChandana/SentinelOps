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
  split_from_incident_id?: string | null;
  split_from_incident_key?: string | null;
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
        `SELECT a.*,
          (SELECT COUNT(*) FROM alert_occurrences o WHERE o.alert_id = a.id) AS stored_occurrence_count
         FROM alerts a
         WHERE a.workspace_id = ? AND a.incident_id = ?
         ORDER BY a.last_seen_at DESC`
      )
      .all(workspaceId, incidentId) as Array<Record<string, unknown>>;
    return rows.map((r): Record<string, unknown> => ({
      ...r,
      labels: safeJsonParse<Record<string, unknown>>(r.labels_json as string, {}),
      raw_payload: safeJsonParse<Record<string, unknown>>(r.raw_payload_json as string, {}),
      match_tokens: safeJsonParse<Array<{ field: string; raw: string; normalized: string }>>(
        (r.match_tokens_json as string) || '[]',
        []
      ),
      stored_occurrence_count: Number(r.stored_occurrence_count ?? 0),
    }));
  },

  findAlertById(workspaceId: string, alertId: string) {
    const row = getDb()
      .prepare('SELECT * FROM alerts WHERE workspace_id = ? AND id = ?')
      .get(workspaceId, alertId) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      ...row,
      labels: safeJsonParse<Record<string, unknown>>(row.labels_json as string, {}),
      raw_payload: safeJsonParse<Record<string, unknown>>(row.raw_payload_json as string, {}),
      match_tokens: safeJsonParse<Array<{ field: string; raw: string; normalized: string }>>(
        (row.match_tokens_json as string) || '[]',
        []
      ),
    };
  },

  insertAlertOccurrence(
    db: Database.Database,
    params: {
      workspaceId: string;
      alertId: string;
      incidentId: string;
      idempotencyKey?: string | null;
      severity: Severity;
      title: string;
      message: string;
      rawPayload: unknown;
      receivedAt: string;
    }
  ) {
    const id = newId();
    db.prepare(
      `INSERT INTO alert_occurrences (id, workspace_id, alert_id, incident_id, idempotency_key, severity, title, message, raw_payload_json, received_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      params.workspaceId,
      params.alertId,
      params.incidentId,
      params.idempotencyKey ?? null,
      params.severity,
      params.title,
      params.message,
      JSON.stringify(params.rawPayload ?? {}),
      params.receivedAt
    );
    return id;
  },

  listAlertOccurrences(workspaceId: string, alertId: string, limit = 50) {
    const safeLimit = Math.max(1, Math.min(200, Math.floor(limit)));
    const rows = getDb()
      .prepare(
        `SELECT id, alert_id, incident_id, idempotency_key, severity, title, message, raw_payload_json, received_at
         FROM alert_occurrences
         WHERE workspace_id = ? AND alert_id = ?
         ORDER BY received_at DESC
         LIMIT ?`
      )
      .all(workspaceId, alertId, safeLimit) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      ...r,
      raw_payload: safeJsonParse<Record<string, unknown>>(r.raw_payload_json as string, {}),
    }));
  },

  findActiveDedupExclusion(
    db: Database.Database,
    workspaceId: string,
    sourceFingerprint: string,
    source: string,
    titleNorm: string
  ) {
    return db
      .prepare(
        `SELECT e.*,
          si.incident_key AS source_incident_key, si.status AS source_status,
          ti.incident_key AS target_incident_key, ti.status AS target_status
         FROM dedup_exclusions e
         JOIN incidents si ON si.id = e.source_incident_id
         JOIN incidents ti ON ti.id = e.target_incident_id
         WHERE e.workspace_id = ?
           AND e.source_fingerprint = ?
           AND lower(e.match_source) = lower(?)
           AND e.match_title_norm = ?
           AND (e.scope = 'permanent_workspace' OR si.status != 'resolved')
         ORDER BY e.created_at DESC
         LIMIT 1`
      )
      .get(workspaceId, sourceFingerprint, source, titleNorm) as
      | (Record<string, unknown> & {
          id: string;
          source_incident_id: string;
          target_incident_id: string;
          source_incident_key: string;
          target_incident_key: string;
          source_status: string;
          target_status: string;
          source_fingerprint: string;
          override_fingerprint: string;
          scope: 'open_incident' | 'permanent_workspace';
          reason: string;
        })
      | undefined;
  },

  listDedupExclusionsForIncident(workspaceId: string, incidentId: string) {
    return getDb()
      .prepare(
        `SELECT e.*,
          si.incident_key AS source_incident_key, si.status AS source_status,
          ti.incident_key AS target_incident_key, ti.status AS target_status
         FROM dedup_exclusions e
         JOIN incidents si ON si.id = e.source_incident_id
         JOIN incidents ti ON ti.id = e.target_incident_id
         WHERE e.workspace_id = ? AND (e.source_incident_id = ? OR e.target_incident_id = ?)
         ORDER BY e.created_at DESC`
      )
      .all(workspaceId, incidentId, incidentId) as Array<Record<string, unknown>>;
  },

  deleteDedupExclusion(workspaceId: string, exclusionId: string) {
    const existing = getDb()
      .prepare('SELECT * FROM dedup_exclusions WHERE workspace_id = ? AND id = ?')
      .get(workspaceId, exclusionId) as Record<string, unknown> | undefined;
    if (!existing) return null;
    getDb().prepare('DELETE FROM dedup_exclusions WHERE workspace_id = ? AND id = ?').run(workspaceId, exclusionId);
    return existing;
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
