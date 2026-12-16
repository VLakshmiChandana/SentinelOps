import { getDb, safeJsonParse, withTransaction } from '../db/connection.js';
import { incidentRepo } from '../repositories/incidentRepo.js';
import { serviceRepo } from '../repositories/serviceRepo.js';
import { investigationRepo } from '../repositories/investigationRepo.js';
import { jobRepo } from '../repositories/jobRepo.js';
import { sseHub } from '../events/sseHub.js';
import { computeFingerprint, newId } from '../utils/crypto.js';
import { SLA_MINUTES, type Severity } from '../types/index.js';

export interface IngestAlertInput {
  workspaceId: string;
  source: string;
  serviceSlug?: string;
  title: string;
  severity: Severity;
  message: string;
  stackTrace?: string;
  fingerprint?: string;
  idempotencyKey?: string;
  labels?: Record<string, unknown>;
  tags?: string[];
  rawPayload?: Record<string, unknown>;
  isSimulated?: boolean;
  skipAutoInvestigate?: boolean;
  suspectDeploymentId?: string | null;
}

export interface IngestAlertResult {
  status: 'idempotent_replay' | 'deduplicated' | 'incident_created';
  incidentId: string;
  incidentKey: string;
  alertId: string;
  queuedJobId?: string;
}

export const alertIngestionService = {
  ingest(input: IngestAlertInput): IngestAlertResult {
    const fingerprint =
      input.fingerprint?.trim() ||
      computeFingerprint([input.serviceSlug || 'unknown', input.source, input.title.replace(/\d+/g, '#')]);

    const result = withTransaction((db): IngestAlertResult & { autoInvestigate?: boolean; severity?: Severity } => {
      // 1. Idempotency check (safe webhook retries)
      if (input.idempotencyKey) {
        const existingAlert = incidentRepo.findAlertByIdempotency(db, input.workspaceId, input.idempotencyKey);
        if (existingAlert) {
          const inc = db.prepare('SELECT incident_key FROM incidents WHERE id = ?').get(existingAlert.incident_id) as {
            incident_key: string;
          };
          return {
            status: 'idempotent_replay',
            incidentId: existingAlert.incident_id,
            incidentKey: inc.incident_key,
            alertId: existingAlert.id,
          };
        }
      }

      const service = input.serviceSlug ? serviceRepo.findBySlug(input.workspaceId, input.serviceSlug) : null;
      const now = new Date();
      const nowIso = now.toISOString();

      // 2. Check for open incident with matching fingerprint (Deduplication)
      const openIncident = incidentRepo.findOpenByFingerprint(db, input.workspaceId, fingerprint);
      if (openIncident) {
        const incId = String(openIncident.id);
        const incKey = String(openIncident.incident_key);

        // Merge into existing alert if identical title+source+fingerprint, otherwise insert grouped alert row
        const sameAlert = db
          .prepare(
            `SELECT id FROM alerts WHERE incident_id = ? AND fingerprint = ? AND source = ? AND title = ? LIMIT 1`
          )
          .get(incId, fingerprint, input.source, input.title) as { id: string } | undefined;

        let alertId: string;
        if (sameAlert && !input.idempotencyKey) {
          alertId = sameAlert.id;
          db.prepare('UPDATE alerts SET occurrence_count = occurrence_count + 1, last_seen_at = ?, message = ? WHERE id = ?').run(
            nowIso,
            input.message,
            alertId
          );
        } else {
          alertId = newId();
          db.prepare(
            `INSERT INTO alerts (id, workspace_id, incident_id, service_id, idempotency_key, fingerprint, source, title, severity, message, stack_trace, labels_json, raw_payload_json, occurrence_count, first_seen_at, last_seen_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
          ).run(
            alertId,
            input.workspaceId,
            incId,
            service?.id ?? null,
            input.idempotencyKey ?? null,
            fingerprint,
            input.source,
            input.title,
            input.severity,
            input.message,
            input.stackTrace ?? '',
            JSON.stringify(input.labels ?? {}),
            JSON.stringify(input.rawPayload ?? input),
            nowIso,
            nowIso
          );
        }

        // Escalate severity if incoming alert is more severe
        const rank: Record<string, number> = { P0: 0, P1: 1, P2: 2, P3: 3 };
        const currentSev = String(openIncident.severity);
        const nextSev = (rank[input.severity] ?? 3) < (rank[currentSev] ?? 3) ? input.severity : currentSev;

        db.prepare(
          `UPDATE incidents SET alert_count = alert_count + 1, dedup_saved_count = dedup_saved_count + 1, severity = ? WHERE id = ?`
        ).run(nextSev, incId);

        if (!input.isSimulated) {
          incidentRepo.appendTimeline(db, {
            workspaceId: input.workspaceId,
            incidentId: incId,
            actorType: 'webhook',
            actorName: `${input.source} webhook`,
            eventType: 'alert_deduplicated',
            message: `Deduplicated alert "${input.title}" into ${incKey} (suppressed duplicate page).`,
            metadata: { alertId, source: input.source, fingerprint },
          });
        }

        return { status: 'deduplicated', incidentId: incId, incidentKey: incKey, alertId };
      }

      // 3. Create new canonical Incident with SLA timers
      const incId = newId();
      const incKey = incidentRepo.nextIncidentKey(db, input.workspaceId);
      const sla = SLA_MINUTES[input.severity];
      const ackDue = new Date(now.getTime() + sla.ack * 60_000).toISOString();
      const resDue = new Date(now.getTime() + sla.resolve * 60_000).toISOString();

      // Auto-assign primary on-call engineer for P0/P1
      let assigneeId: string | null = null;
      if (input.severity === 'P0' || input.severity === 'P1') {
        const oncall = db
          .prepare(`SELECT id FROM users WHERE workspace_id = ? AND on_call_active = 1 ORDER BY CASE role WHEN 'oncall' THEN 1 ELSE 2 END LIMIT 1`)
          .get(input.workspaceId) as { id: string } | undefined;
        assigneeId = oncall?.id ?? null;
      }

      const tags = Array.from(new Set([...(input.tags ?? []), input.source, input.serviceSlug].filter(Boolean) as string[]));

      db.prepare(
        `INSERT INTO incidents (
          id, workspace_id, incident_key, service_id, fingerprint, title, summary, severity, status,
          assignee_id, alert_count, dedup_saved_count, sla_ack_due_at, sla_resolve_due_at,
          suspect_deployment_id, tags_json, is_simulated, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'triggered', ?, 1, 0, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        incId,
        input.workspaceId,
        incKey,
        service?.id ?? null,
        fingerprint,
        input.title,
        input.message.slice(0, 320),
        input.severity,
        assigneeId,
        ackDue,
        resDue,
        input.suspectDeploymentId ?? null,
        JSON.stringify(tags),
        input.isSimulated ? 1 : 0,
        nowIso,
        nowIso
      );

      const alertId = newId();
      db.prepare(
        `INSERT INTO alerts (id, workspace_id, incident_id, service_id, idempotency_key, fingerprint, source, title, severity, message, stack_trace, labels_json, raw_payload_json, occurrence_count, first_seen_at, last_seen_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
      ).run(
        alertId,
        input.workspaceId,
        incId,
        service?.id ?? null,
        input.idempotencyKey ?? null,
        fingerprint,
        input.source,
        input.title,
        input.severity,
        input.message,
        input.stackTrace ?? '',
        JSON.stringify(input.labels ?? {}),
        JSON.stringify(input.rawPayload ?? input),
        nowIso,
        nowIso
      );

      if (service) {
        const targetHealth = input.severity === 'P0' ? 'outage' : 'degraded';
        const errBump = input.severity === 'P0' ? 14.2 : input.severity === 'P1' ? 4.6 : 1.1;
        const p95Bump = input.severity === 'P0' ? 3200 : input.severity === 'P1' ? 840 : 290;
        db.prepare(
          `UPDATE services SET health_status = ?, error_rate_pct = MAX(error_rate_pct, ?), p95_latency_ms = MAX(p95_latency_ms, ?) WHERE id = ?`
        ).run(targetHealth, errBump, p95Bump, service.id);
      }

      incidentRepo.appendTimeline(db, {
        workspaceId: input.workspaceId,
        incidentId: incId,
        actorType: 'webhook',
        actorName: input.isSimulated ? 'Outage Simulator' : `${input.source} webhook`,
        eventType: 'incident_triggered',
        message: `Incident ${incKey} triggered as ${input.severity} from ${input.source}: "${input.title}".`,
        metadata: { alertId, fingerprint, severity: input.severity, slaAckDue: ackDue },
      });

      incidentRepo.syncFts(db, incId);

      const policy = investigationRepo.getRoutingPolicy(input.workspaceId);
      const autoSevs = safeJsonParse<string[]>(policy.auto_investigate_severities_json, ['P0', 'P1']);
      const autoInvestigate = !input.skipAutoInvestigate && autoSevs.includes(input.severity);

      return { status: 'incident_created', incidentId: incId, incidentKey: incKey, alertId, autoInvestigate, severity: input.severity };
    });

    let queuedJobId: string | undefined;
    if (result.status === 'incident_created' && result.autoInvestigate) {
      queuedJobId = jobRepo.enqueue(input.workspaceId, 'run_investigation', {
        incidentId: result.incidentId,
        triggeredBy: `Auto-Triage Policy (${input.severity})`,
      });
    }

    if (result.status !== 'idempotent_replay') {
      sseHub.broadcast(input.workspaceId, result.status, {
        incidentId: result.incidentId,
        incidentKey: result.incidentKey,
        severity: input.severity,
        title: input.title,
      });
    }

    return {
      status: result.status,
      incidentId: result.incidentId,
      incidentKey: result.incidentKey,
      alertId: result.alertId,
      queuedJobId,
    };
  },

  findWebhookConfig(workspaceId: string, configId?: string) {
    if (configId) {
      return getDb()
        .prepare('SELECT * FROM webhook_configs WHERE workspace_id = ? AND id = ? AND is_active = 1')
        .get(workspaceId, configId) as Record<string, unknown> | undefined;
    }
    return getDb()
      .prepare('SELECT * FROM webhook_configs WHERE workspace_id = ? AND is_active = 1 ORDER BY created_at ASC LIMIT 1')
      .get(workspaceId) as Record<string, unknown> | undefined;
  },

  touchWebhookConfig(configId: string) {
    getDb()
      .prepare(`UPDATE webhook_configs SET received_count = received_count + 1, last_received_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`)
      .run(configId);
  },
};
