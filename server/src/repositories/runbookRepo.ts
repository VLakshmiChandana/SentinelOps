import { getDb, safeJsonParse, withTransaction } from '../db/connection.js';
import { newId } from '../utils/crypto.js';

export const runbookRepo = {
  list(workspaceId: string, q?: string) {
    const rows = getDb()
      .prepare(
        `SELECT r.*, s.name AS service_name, s.slug AS service_slug
         FROM runbooks r LEFT JOIN services s ON s.id = r.service_id
         WHERE r.workspace_id = ?
         ORDER BY r.times_used DESC, r.updated_at DESC`
      )
      .all(workspaceId) as Array<Record<string, unknown>>;

    const mapped = rows.map((r): Record<string, unknown> & { tags: string[]; steps: string[]; commands: string[] } => ({
      ...r,
      tags: safeJsonParse<string[]>(r.tags_json as string, []),
      steps: safeJsonParse<string[]>(r.steps_json as string, []),
      commands: safeJsonParse<string[]>(r.commands_json as string, []),
    }));

    if (!q?.trim()) return mapped;
    const needle = q.trim().toLowerCase();
    return mapped.filter((r) => {
      const m = r as Record<string, unknown>;
      return (
        String(m.title).toLowerCase().includes(needle) ||
        String(m.summary).toLowerCase().includes(needle) ||
        String(m.category).toLowerCase().includes(needle) ||
        (m.tags as string[]).some((t) => t.toLowerCase().includes(needle))
      );
    });
  },

  findById(workspaceId: string, id: string) {
    const r = getDb()
      .prepare(
        `SELECT r.*, s.name AS service_name FROM runbooks r LEFT JOIN services s ON s.id = r.service_id
         WHERE r.workspace_id = ? AND r.id = ?`
      )
      .get(workspaceId, id) as Record<string, unknown> | undefined;
    if (!r) return null;
    return {
      ...r,
      tags: safeJsonParse<string[]>(r.tags_json as string, []),
      steps: safeJsonParse<string[]>(r.steps_json as string, []),
      commands: safeJsonParse<string[]>(r.commands_json as string, []),
    };
  },

  create(params: {
    workspaceId: string;
    serviceId?: string | null;
    title: string;
    category: string;
    severityScope: string;
    summary: string;
    tags: string[];
    steps: string[];
    commands: string[];
    updatedBy: string;
  }) {
    const id = newId();
    const slug =
      params.title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 48) +
      '-' +
      id.slice(0, 5);
    getDb()
      .prepare(
        `INSERT INTO runbooks (id, workspace_id, service_id, slug, title, category, severity_scope, summary, tags_json, steps_json, commands_json, updated_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        params.workspaceId,
        params.serviceId ?? null,
        slug,
        params.title,
        params.category,
        params.severityScope,
        params.summary,
        JSON.stringify(params.tags),
        JSON.stringify(params.steps),
        JSON.stringify(params.commands),
        params.updatedBy
      );
    return this.findById(params.workspaceId, id);
  },

  update(
    workspaceId: string,
    id: string,
    patch: {
      serviceId?: string | null;
      title?: string;
      category?: string;
      severityScope?: string;
      summary?: string;
      tags?: string[];
      steps?: string[];
      commands?: string[];
      updatedBy: string;
    }
  ) {
    const hasServiceId = patch.serviceId !== undefined;
    const info = getDb()
      .prepare(
        `UPDATE runbooks SET
          service_id = CASE WHEN ? = 1 THEN ? ELSE service_id END,
          title = COALESCE(?, title),
          category = COALESCE(?, category),
          severity_scope = COALESCE(?, severity_scope),
          summary = COALESCE(?, summary),
          tags_json = COALESCE(?, tags_json),
          steps_json = COALESCE(?, steps_json),
          commands_json = COALESCE(?, commands_json),
          updated_by = ?
         WHERE workspace_id = ? AND id = ?`
      )
      .run(
        hasServiceId ? 1 : 0,
        hasServiceId ? patch.serviceId : null,
        patch.title ?? null,
        patch.category ?? null,
        patch.severityScope ?? null,
        patch.summary ?? null,
        patch.tags ? JSON.stringify(patch.tags) : null,
        patch.steps ? JSON.stringify(patch.steps) : null,
        patch.commands ? JSON.stringify(patch.commands) : null,
        patch.updatedBy,
        workspaceId,
        id
      );
    if (info.changes === 0) return null;
    return this.findById(workspaceId, id);
  },

  remove(workspaceId: string, id: string): boolean {
    return getDb().prepare('DELETE FROM runbooks WHERE workspace_id = ? AND id = ?').run(workspaceId, id).changes > 0;
  },

  incrementUsed(workspaceId: string, id: string): void {
    getDb().prepare('UPDATE runbooks SET times_used = times_used + 1 WHERE workspace_id = ? AND id = ?').run(workspaceId, id);
  },

  // Postmortems
  listPostmortems(workspaceId: string) {
    const rows = getDb()
      .prepare(
        `SELECT p.*, i.incident_key, i.severity, i.title AS incident_title, i.resolved_at, i.created_at AS incident_created_at,
          s.name AS service_name,
          (SELECT COUNT(*) FROM action_items a WHERE a.postmortem_id = p.id) AS action_total,
          (SELECT COUNT(*) FROM action_items a WHERE a.postmortem_id = p.id AND a.status = 'done') AS action_done
         FROM postmortems p
         JOIN incidents i ON i.id = p.incident_id
         LEFT JOIN services s ON s.id = i.service_id
         WHERE p.workspace_id = ?
         ORDER BY p.created_at DESC`
      )
      .all(workspaceId) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      ...r,
      what_went_well: safeJsonParse<string[]>(r.what_went_well_json as string, []),
      what_went_wrong: safeJsonParse<string[]>(r.what_went_wrong_json as string, []),
      lessons_learned: safeJsonParse<string[]>(r.lessons_learned_json as string, []),
    }));
  },

  findPostmortemByIncident(workspaceId: string, incidentId: string) {
    const r = getDb()
      .prepare('SELECT * FROM postmortems WHERE workspace_id = ? AND incident_id = ?')
      .get(workspaceId, incidentId) as Record<string, unknown> | undefined;
    if (!r) return null;
    const actionItems = getDb()
      .prepare('SELECT * FROM action_items WHERE postmortem_id = ? ORDER BY CASE priority WHEN \'critical\' THEN 1 WHEN \'high\' THEN 2 WHEN \'medium\' THEN 3 ELSE 4 END')
      .all(r.id);
    return {
      ...r,
      what_went_well: safeJsonParse<string[]>(r.what_went_well_json as string, []),
      what_went_wrong: safeJsonParse<string[]>(r.what_went_wrong_json as string, []),
      lessons_learned: safeJsonParse<string[]>(r.lessons_learned_json as string, []),
      action_items: actionItems,
    };
  },

  upsertPostmortem(params: {
    workspaceId: string;
    incidentId: string;
    title: string;
    executiveSummary: string;
    rootCause: string;
    impactDetails: string;
    detectionNotes: string;
    timelineMarkdown: string;
    whatWentWell: string[];
    whatWentWrong: string[];
    lessonsLearned: string[];
    authorName: string;
    actionItems: Array<{ title: string; owner: string; priority: string; dueDate?: string }>;
  }) {
    withTransaction((db) => {
      const existing = db
        .prepare('SELECT id FROM postmortems WHERE workspace_id = ? AND incident_id = ?')
        .get(params.workspaceId, params.incidentId) as { id: string } | undefined;

      const pmId = existing?.id ?? newId();
      if (existing) {
        db.prepare(
          `UPDATE postmortems SET title = ?, executive_summary = ?, root_cause = ?, impact_details = ?,
            detection_notes = ?, timeline_markdown = ?, what_went_well_json = ?, what_went_wrong_json = ?,
            lessons_learned_json = ?, author_name = ? WHERE id = ?`
        ).run(
          params.title,
          params.executiveSummary,
          params.rootCause,
          params.impactDetails,
          params.detectionNotes,
          params.timelineMarkdown,
          JSON.stringify(params.whatWentWell),
          JSON.stringify(params.whatWentWrong),
          JSON.stringify(params.lessonsLearned),
          params.authorName,
          pmId
        );
        db.prepare('DELETE FROM action_items WHERE postmortem_id = ?').run(pmId);
      } else {
        db.prepare(
          `INSERT INTO postmortems (id, workspace_id, incident_id, title, status, executive_summary, root_cause, impact_details, detection_notes, timeline_markdown, what_went_well_json, what_went_wrong_json, lessons_learned_json, author_name)
           VALUES (?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          pmId,
          params.workspaceId,
          params.incidentId,
          params.title,
          params.executiveSummary,
          params.rootCause,
          params.impactDetails,
          params.detectionNotes,
          params.timelineMarkdown,
          JSON.stringify(params.whatWentWell),
          JSON.stringify(params.whatWentWrong),
          JSON.stringify(params.lessonsLearned),
          params.authorName
        );
      }

      const ins = db.prepare(
        `INSERT INTO action_items (id, workspace_id, postmortem_id, incident_id, title, owner_name, priority, status, due_date)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?)`
      );
      for (const item of params.actionItems) {
        const prio = ['critical', 'high', 'medium', 'low'].includes(item.priority) ? item.priority : 'high';
        ins.run(
          newId(),
          params.workspaceId,
          pmId,
          params.incidentId,
          item.title,
          item.owner || params.authorName,
          prio,
          item.dueDate ?? new Date(Date.now() + 7 * 86400_000).toISOString().slice(0, 10)
        );
      }
    });

    return this.findPostmortemByIncident(params.workspaceId, params.incidentId);
  },

  updatePostmortemStatus(workspaceId: string, id: string, status: 'draft' | 'in_review' | 'published') {
    const publishedAt = status === 'published' ? new Date().toISOString() : null;
    const info = getDb()
      .prepare('UPDATE postmortems SET status = ?, published_at = COALESCE(?, published_at) WHERE workspace_id = ? AND id = ?')
      .run(status, publishedAt, workspaceId, id);
    return info.changes > 0;
  },

  updateActionItem(workspaceId: string, id: string, status: 'open' | 'in_progress' | 'done') {
    const info = getDb()
      .prepare('UPDATE action_items SET status = ?, updated_at = strftime(\'%Y-%m-%dT%H:%M:%fZ\',\'now\') WHERE workspace_id = ? AND id = ?')
      .run(status, workspaceId, id);
    return info.changes > 0;
  },

  listAllActionItems(workspaceId: string) {
    return getDb()
      .prepare(
        `SELECT a.*, i.incident_key, p.title AS postmortem_title
         FROM action_items a
         JOIN incidents i ON i.id = a.incident_id
         JOIN postmortems p ON p.id = a.postmortem_id
         WHERE a.workspace_id = ?
         ORDER BY CASE a.status WHEN 'open' THEN 1 WHEN 'in_progress' THEN 2 ELSE 3 END,
                  CASE a.priority WHEN 'critical' THEN 1 WHEN 'high' THEN 2 WHEN 'medium' THEN 3 ELSE 4 END`
      )
      .all(workspaceId);
  },

  // Status updates
  listStatusUpdates(workspaceId: string, incidentId?: string) {
    const rows = incidentId
      ? (getDb()
          .prepare('SELECT * FROM status_updates WHERE workspace_id = ? AND incident_id = ? ORDER BY created_at DESC')
          .all(workspaceId, incidentId) as Array<Record<string, unknown>>)
      : (getDb()
          .prepare('SELECT * FROM status_updates WHERE workspace_id = ? ORDER BY created_at DESC LIMIT 30')
          .all(workspaceId) as Array<Record<string, unknown>>);
    return rows.map((r) => ({
      ...r,
      affected_services: safeJsonParse<string[]>(r.affected_services_json as string, []),
    }));
  },

  createStatusUpdate(params: {
    workspaceId: string;
    incidentId?: string | null;
    title: string;
    body: string;
    statusPhase: string;
    affectedServices: string[];
    publishedBy: string;
  }) {
    const id = newId();
    getDb()
      .prepare(
        `INSERT INTO status_updates (id, workspace_id, incident_id, title, body, status_phase, affected_services_json, published_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        params.workspaceId,
        params.incidentId ?? null,
        params.title,
        params.body,
        params.statusPhase,
        JSON.stringify(params.affectedServices),
        params.publishedBy
      );
    const row = getDb().prepare('SELECT * FROM status_updates WHERE id = ?').get(id) as Record<string, unknown>;
    return { ...row, affected_services: safeJsonParse<string[]>(row.affected_services_json as string, []) };
  },
};
