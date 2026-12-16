import { withTransaction } from '../db/connection.js';
import { incidentRepo } from '../repositories/incidentRepo.js';
import { serviceRepo } from '../repositories/serviceRepo.js';
import { authRepo } from '../repositories/authRepo.js';
import { sseHub } from '../events/sseHub.js';
import { ALLOWED_TRANSITIONS, type AuthUser, type IncidentStatus, type Severity } from '../types/index.js';
import { Errors } from '../utils/errors.js';

export const incidentService = {
  transitionStatus(user: AuthUser, incidentId: string, nextStatus: IncidentStatus, note?: string) {
    const existing = incidentRepo.findById(user.workspaceId, incidentId);
    if (!existing) throw Errors.notFound('Incident');

    if (existing.status === nextStatus) {
      return existing;
    }

    const allowed = ALLOWED_TRANSITIONS[existing.status] ?? [];
    if (!allowed.includes(nextStatus)) {
      throw Errors.conflict(
        `Illegal status transition from "${existing.status}" to "${nextStatus}". Allowed transitions: ${allowed.join(', ')}.`,
        { currentStatus: existing.status, requestedStatus: nextStatus, allowed }
      );
    }

    const nowIso = new Date().toISOString();
    withTransaction((db) => {
      const ackAt = nextStatus === 'acknowledged' && !existing.acknowledged_at ? nowIso : existing.acknowledged_at;
      const mitAt = nextStatus === 'mitigated' && !existing.mitigated_at ? nowIso : existing.mitigated_at;
      const resAt = nextStatus === 'resolved' ? nowIso : null;

      let breached = existing.sla_breached;
      if (nextStatus === 'acknowledged' && !existing.acknowledged_at && nowIso > existing.sla_ack_due_at) {
        breached = 1;
      }
      if (nextStatus === 'resolved' && nowIso > existing.sla_resolve_due_at) {
        breached = 1;
      }

      // If no assignee yet and engineer acknowledges/investigates, assign to them
      const assigneeId =
        !existing.assignee_id && (nextStatus === 'acknowledged' || nextStatus === 'investigating')
          ? user.id
          : existing.assignee_id;

      db.prepare(
        `UPDATE incidents SET status = ?, acknowledged_at = ?, mitigated_at = ?, resolved_at = ?, sla_breached = ?, assignee_id = ? WHERE id = ?`
      ).run(nextStatus, ackAt, mitAt, resAt, breached, assigneeId, existing.id);

      const suffix = note?.trim() ? ` — "${note.trim()}"` : '';
      incidentRepo.appendTimeline(db, {
        workspaceId: user.workspaceId,
        incidentId: existing.id,
        actorType: 'user',
        actorId: user.id,
        actorName: user.name,
        eventType: 'status_changed',
        message: `Transitioned status from ${existing.status} → ${nextStatus}${suffix}`,
        metadata: { from: existing.status, to: nextStatus },
      });

      // Restore service health when last open incident on that service is resolved
      if (existing.service_id && nextStatus === 'resolved') {
        const remaining = (
          db
            .prepare(`SELECT COUNT(*) AS c FROM incidents WHERE workspace_id = ? AND service_id = ? AND status != 'resolved'`)
            .get(user.workspaceId, existing.service_id) as { c: number }
        ).c;
        if (remaining === 0) {
          db.prepare(
            `UPDATE services SET health_status = 'healthy', error_rate_pct = 0.02, p95_latency_ms = CASE WHEN p95_latency_ms > 200 THEN 48 ELSE p95_latency_ms END WHERE id = ?`
          ).run(existing.service_id);
        }
      } else if (existing.service_id && existing.status === 'resolved' && nextStatus === 'investigating') {
        db.prepare(`UPDATE services SET health_status = 'degraded' WHERE id = ?`).run(existing.service_id);
      }
    });

    const updated = incidentRepo.findById(user.workspaceId, existing.id)!;
    sseHub.broadcast(user.workspaceId, 'incident_updated', {
      incidentId: updated.id,
      incidentKey: updated.incident_key,
      status: updated.status,
    });
    return updated;
  },

  updateMetadata(
    user: AuthUser,
    incidentId: string,
    patch: { severity?: Severity; assigneeId?: string | null; title?: string }
  ) {
    const existing = incidentRepo.findById(user.workspaceId, incidentId);
    if (!existing) throw Errors.notFound('Incident');

    let assigneeName: string | null = null;
    if (patch.assigneeId) {
      const targetUser = authRepo.findUserById(patch.assigneeId);
      if (!targetUser || targetUser.workspaceId !== user.workspaceId) {
        throw Errors.badRequest('Selected assignee does not belong to this workspace.');
      }
      assigneeName = targetUser.name;
    }

    withTransaction((db) => {
      const nextSev = patch.severity ?? existing.severity;
      const nextAssignee = patch.assigneeId === undefined ? existing.assignee_id : patch.assigneeId;
      const nextTitle = patch.title?.trim() || existing.title;

      db.prepare('UPDATE incidents SET severity = ?, assignee_id = ?, title = ? WHERE id = ?').run(
        nextSev,
        nextAssignee,
        nextTitle,
        existing.id
      );

      if (patch.severity && patch.severity !== existing.severity) {
        incidentRepo.appendTimeline(db, {
          workspaceId: user.workspaceId,
          incidentId: existing.id,
          actorType: 'user',
          actorId: user.id,
          actorName: user.name,
          eventType: 'severity_changed',
          message: `Changed severity from ${existing.severity} → ${patch.severity}.`,
          metadata: { from: existing.severity, to: patch.severity },
        });
      }
      if (patch.assigneeId !== undefined && patch.assigneeId !== existing.assignee_id) {
        incidentRepo.appendTimeline(db, {
          workspaceId: user.workspaceId,
          incidentId: existing.id,
          actorType: 'user',
          actorId: user.id,
          actorName: user.name,
          eventType: 'assignee_changed',
          message: assigneeName ? `Assigned incident to ${assigneeName}.` : 'Cleared incident assignee.',
        });
      }
      incidentRepo.syncFts(db, existing.id);
    });

    const updated = incidentRepo.findById(user.workspaceId, existing.id)!;
    sseHub.broadcast(user.workspaceId, 'incident_updated', { incidentId: updated.id, severity: updated.severity });
    return updated;
  },

  addNote(user: AuthUser, incidentId: string, message: string) {
    const existing = incidentRepo.findById(user.workspaceId, incidentId);
    if (!existing) throw Errors.notFound('Incident');

    const event = withTransaction((db) =>
      incidentRepo.appendTimeline(db, {
        workspaceId: user.workspaceId,
        incidentId: existing.id,
        actorType: 'user',
        actorId: user.id,
        actorName: user.name,
        eventType: 'note_added',
        message: message.trim(),
      })
    );

    sseHub.broadcast(user.workspaceId, 'timeline_appended', { incidentId: existing.id, event });
    return event;
  },

  executeRollback(user: AuthUser, incidentId: string, deploymentId: string) {
    const existing = incidentRepo.findById(user.workspaceId, incidentId);
    if (!existing) throw Errors.notFound('Incident');

    const dep = serviceRepo.findDeploymentById(user.workspaceId, deploymentId) as Record<string, unknown> | null;
    if (!dep) throw Errors.notFound('Deployment');

    serviceRepo.markDeploymentRolledBack(user.workspaceId, deploymentId);
    withTransaction((db) => {
      incidentRepo.appendTimeline(db, {
        workspaceId: user.workspaceId,
        incidentId: existing.id,
        actorType: 'user',
        actorId: user.id,
        actorName: user.name,
        eventType: 'rollback_executed',
        message: `Triggered rollback of deployment ${String(dep.commit_sha)} (${String(dep.service_name)}): "${String(dep.commit_message)}".`,
        metadata: { deploymentId, commitSha: dep.commit_sha },
      });
    });

    // If still investigating, move smoothly to mitigated
    if (existing.status === 'investigating' || existing.status === 'acknowledged') {
      return this.transitionStatus(user, existing.id, 'mitigated', `Rolled back ${String(dep.commit_sha)}`);
    }
    sseHub.broadcast(user.workspaceId, 'incident_updated', { incidentId: existing.id });
    return incidentRepo.findById(user.workspaceId, existing.id)!;
  },
};
