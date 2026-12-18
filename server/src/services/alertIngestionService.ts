import { getDb, safeJsonParse, withTransaction } from '../db/connection.js';
import { incidentRepo } from '../repositories/incidentRepo.js';
import { serviceRepo } from '../repositories/serviceRepo.js';
import { investigationRepo } from '../repositories/investigationRepo.js';
import { jobRepo } from '../repositories/jobRepo.js';
import { sseHub } from '../events/sseHub.js';
import {
  computeFingerprint,
  deriveDedupKey,
  newId,
  normalizeAlertTitle,
  type DedupStrategy,
  type MatchToken,
} from '../utils/crypto.js';
import { SLA_MINUTES, type AuthUser, type Severity } from '../types/index.js';
import { AppError, Errors } from '../utils/errors.js';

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
  fingerprint: string;
  dedupStrategy?: DedupStrategy;
  matchReason?: string;
  matchTokens?: MatchToken[];
  queuedJobId?: string;
}

export interface SplitAlertOptions {
  reason?: string;
  scope?: 'open_incident' | 'permanent_workspace';
  severity?: Severity;
  title?: string;
  createExclusion?: boolean;
}

export const alertIngestionService = {
  ingest(input: IngestAlertInput): IngestAlertResult {
    const derived = deriveDedupKey({
      serviceSlug: input.serviceSlug,
      source: input.source,
      title: input.title,
      explicitFingerprint: input.fingerprint,
    });
    const rawPayload = input.rawPayload ?? input;

    const result = withTransaction((db): IngestAlertResult & { autoInvestigate?: boolean; severity?: Severity } => {
      // 1. Idempotency check (safe webhook retries)
      if (input.idempotencyKey) {
        const existingAlert = incidentRepo.findAlertByIdempotency(db, input.workspaceId, input.idempotencyKey);
        if (existingAlert) {
          const inc = db.prepare('SELECT incident_key, fingerprint FROM incidents WHERE id = ?').get(existingAlert.incident_id) as {
            incident_key: string;
            fingerprint: string;
          };
          return {
            status: 'idempotent_replay',
            incidentId: existingAlert.incident_id,
            incidentKey: inc.incident_key,
            alertId: existingAlert.id,
            fingerprint: inc.fingerprint,
            matchReason: `Replayed identical idempotency key "${input.idempotencyKey}" — ignored without incrementing occurrence count.`,
          };
        }
      }

      const service = input.serviceSlug ? serviceRepo.findBySlug(input.workspaceId, input.serviceSlug) : null;
      const now = new Date();
      const nowIso = now.toISOString();

      // 2. Check active "do not re-merge" split exclusions before looking up base fingerprint
      const activeExclusion = incidentRepo.findActiveDedupExclusion(
        db,
        input.workspaceId,
        derived.fingerprint,
        input.source,
        derived.titleNorm
      );
      const effectiveFp = activeExclusion ? activeExclusion.override_fingerprint : derived.fingerprint;
      const dedupStrategy: DedupStrategy = activeExclusion ? 'split_override' : derived.strategy;
      const tokens: MatchToken[] = activeExclusion
        ? [
            ...derived.tokens,
            {
              field: 'split_guard',
              raw: activeExclusion.source_incident_key,
              normalized: `exclude → ${activeExclusion.target_incident_key}`,
            },
          ]
        : derived.tokens;
      const scopeLabel = activeExclusion?.scope === 'permanent_workspace' ? 'permanent workspace rule' : 'open-incident window';
      const mergeReason = activeExclusion
        ? `Routed here by active split-exclusion (${scopeLabel}) — kept separate from ${activeExclusion.source_incident_key}.`
        : derived.mergeReason;

      // 3. Check for open incident with matching effective fingerprint (Deduplication)
      const openIncident = incidentRepo.findOpenByFingerprint(db, input.workspaceId, effectiveFp);
      if (openIncident) {
        const incId = String(openIncident.id);
        const incKey = String(openIncident.incident_key);

        // Merge into existing alert if identical title+source+fingerprint, otherwise insert grouped alert row
        const sameAlert = db
          .prepare(
            `SELECT id FROM alerts WHERE incident_id = ? AND fingerprint = ? AND source = ? AND title = ? LIMIT 1`
          )
          .get(incId, effectiveFp, input.source, input.title) as { id: string } | undefined;

        let alertId: string;
        if (sameAlert && !input.idempotencyKey) {
          alertId = sameAlert.id;
          db.prepare(
            `UPDATE alerts SET occurrence_count = occurrence_count + 1, last_seen_at = ?, message = ?, raw_payload_json = ? WHERE id = ?`
          ).run(nowIso, input.message, JSON.stringify(rawPayload), alertId);
        } else {
          alertId = newId();
          db.prepare(
            `INSERT INTO alerts (
              id, workspace_id, incident_id, service_id, idempotency_key, fingerprint, original_fingerprint,
              dedup_strategy, match_reason, match_tokens_json,
              source, title, severity, message, stack_trace, labels_json, raw_payload_json, occurrence_count, first_seen_at, last_seen_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
          ).run(
            alertId,
            input.workspaceId,
            incId,
            service?.id ?? null,
            input.idempotencyKey ?? null,
            effectiveFp,
            derived.fingerprint,
            dedupStrategy,
            mergeReason,
            JSON.stringify(tokens),
            input.source,
            input.title,
            input.severity,
            input.message,
            input.stackTrace ?? '',
            JSON.stringify(input.labels ?? {}),
            JSON.stringify(rawPayload),
            nowIso,
            nowIso
          );
        }

        // Always append immutable firing record so prior raw payloads are never lost
        incidentRepo.insertAlertOccurrence(db, {
          workspaceId: input.workspaceId,
          alertId,
          incidentId: incId,
          idempotencyKey: input.idempotencyKey ?? null,
          severity: input.severity,
          title: input.title,
          message: input.message,
          rawPayload,
          receivedAt: nowIso,
        });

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
            message: `Grouped "${input.title}" into ${incKey} — ${mergeReason}`,
            metadata: { alertId, source: input.source, fingerprint: effectiveFp, dedupStrategy, matchReason: mergeReason, matchTokens: tokens },
          });
        }

        return {
          status: 'deduplicated',
          incidentId: incId,
          incidentKey: incKey,
          alertId,
          fingerprint: effectiveFp,
          dedupStrategy,
          matchReason: mergeReason,
          matchTokens: tokens,
        };
      }

      // 4. Create new canonical Incident with SLA timers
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
      const triggerStrategy: DedupStrategy = activeExclusion ? 'split_override' : 'initial_trigger';
      const triggerReason = activeExclusion
        ? `Opened fresh ${incKey} due to active split-exclusion (${scopeLabel}) keeping this stream separate from ${activeExclusion.source_incident_key}.`
        : `Opened ${incKey} as primary trigger (no open incident matched fingerprint ${effectiveFp.slice(0, 20)}).`;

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
        effectiveFp,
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
        `INSERT INTO alerts (
          id, workspace_id, incident_id, service_id, idempotency_key, fingerprint, original_fingerprint,
          dedup_strategy, match_reason, match_tokens_json,
          source, title, severity, message, stack_trace, labels_json, raw_payload_json, occurrence_count, first_seen_at, last_seen_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
      ).run(
        alertId,
        input.workspaceId,
        incId,
        service?.id ?? null,
        input.idempotencyKey ?? null,
        effectiveFp,
        derived.fingerprint,
        triggerStrategy,
        triggerReason,
        JSON.stringify(tokens),
        input.source,
        input.title,
        input.severity,
        input.message,
        input.stackTrace ?? '',
        JSON.stringify(input.labels ?? {}),
        JSON.stringify(rawPayload),
        nowIso,
        nowIso
      );

      incidentRepo.insertAlertOccurrence(db, {
        workspaceId: input.workspaceId,
        alertId,
        incidentId: incId,
        idempotencyKey: input.idempotencyKey ?? null,
        severity: input.severity,
        title: input.title,
        message: input.message,
        rawPayload,
        receivedAt: nowIso,
      });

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
        metadata: { alertId, fingerprint: effectiveFp, severity: input.severity, dedupStrategy: triggerStrategy, matchTokens: tokens, slaAckDue: ackDue },
      });

      incidentRepo.syncFts(db, incId);

      const policy = investigationRepo.getRoutingPolicy(input.workspaceId);
      const autoSevs = safeJsonParse<string[]>(policy.auto_investigate_severities_json, ['P0', 'P1']);
      const autoInvestigate = !input.skipAutoInvestigate && autoSevs.includes(input.severity);

      return {
        status: 'incident_created',
        incidentId: incId,
        incidentKey: incKey,
        alertId,
        fingerprint: effectiveFp,
        dedupStrategy: triggerStrategy,
        matchReason: triggerReason,
        matchTokens: tokens,
        autoInvestigate,
        severity: input.severity,
      };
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
      fingerprint: result.fingerprint,
      dedupStrategy: result.dedupStrategy,
      matchReason: result.matchReason,
      matchTokens: result.matchTokens,
      queuedJobId,
    };
  },

  /**
   * 1-click split: detach a grouped alert stream into its own canonical incident
   * and optionally record a scoped "do not re-merge" guard so subsequent firings
   * route to the new incident instead of snapping back into the original one.
   */
  splitAlert(user: AuthUser, alertId: string, options: SplitAlertOptions = {}) {
    const scope = options.scope ?? 'open_incident';
    const createExclusion = options.createExclusion !== false;
    const reason = options.reason?.trim() || 'Separate root cause identified by on-call responder.';

    const outcome = withTransaction((db) => {
      const alert = db
        .prepare('SELECT * FROM alerts WHERE workspace_id = ? AND id = ?')
        .get(user.workspaceId, alertId) as Record<string, unknown> | undefined;
      if (!alert) throw Errors.notFound('Alert');

      const sourceIncident = db
        .prepare('SELECT * FROM incidents WHERE workspace_id = ? AND id = ?')
        .get(user.workspaceId, String(alert.incident_id)) as Record<string, unknown> | undefined;
      if (!sourceIncident) throw Errors.notFound('Incident');

      const groupCount = (
        db.prepare('SELECT COUNT(*) AS c FROM alerts WHERE workspace_id = ? AND incident_id = ?').get(user.workspaceId, String(sourceIncident.id)) as { c: number }
      ).c;
      if (groupCount <= 1) {
        throw new AppError(409, 'CANNOT_SPLIT_SOLE_ALERT', 'Cannot split the only remaining alert group from an incident.');
      }

      const now = new Date();
      const nowIso = now.toISOString();
      const sourceId = String(sourceIncident.id);
      const sourceKey = String(sourceIncident.incident_key);
      const alertSource = String(alert.source);
      const alertTitle = options.title?.trim() || String(alert.title);
      const alertSev = (options.severity ?? String(alert.severity)) as Severity;
      const occCount = Math.max(1, Number(alert.occurrence_count ?? 1));
      const origFp = String(alert.original_fingerprint || alert.fingerprint);
      const titleNorm = normalizeAlertTitle(String(alert.title));
      const overrideFp = computeFingerprint(['split', sourceId, alertId, alertSource, titleNorm]);

      const newIncId = newId();
      const newIncKey = incidentRepo.nextIncidentKey(db, user.workspaceId);
      const sla = SLA_MINUTES[alertSev];
      const ackDue = new Date(now.getTime() + sla.ack * 60_000).toISOString();
      const resDue = new Date(now.getTime() + sla.resolve * 60_000).toISOString();

      let assigneeId: string | null = null;
      if (alertSev === 'P0' || alertSev === 'P1') {
        const oncall = db
          .prepare(`SELECT id FROM users WHERE workspace_id = ? AND on_call_active = 1 ORDER BY CASE role WHEN 'oncall' THEN 1 ELSE 2 END LIMIT 1`)
          .get(user.workspaceId) as { id: string } | undefined;
        assigneeId = oncall?.id ?? null;
      }

      const serviceId = (alert.service_id as string | null) ?? (sourceIncident.service_id as string | null) ?? null;
      const tags = Array.from(new Set(['split', `from-${sourceKey.toLowerCase()}`, alertSource]));

      db.prepare(
        `INSERT INTO incidents (
          id, workspace_id, incident_key, service_id, region_code, fingerprint, title, summary, severity, status,
          assignee_id, alert_count, dedup_saved_count, sla_ack_due_at, sla_resolve_due_at,
          tags_json, is_simulated, split_from_incident_id, split_from_incident_key, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'triggered', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        newIncId,
        user.workspaceId,
        newIncKey,
        serviceId,
        (sourceIncident.region_code as string | null) ?? 'us-east-1',
        overrideFp,
        alertTitle,
        String(alert.message || '').slice(0, 320),
        alertSev,
        assigneeId,
        occCount,
        Math.max(0, occCount - 1),
        ackDue,
        resDue,
        JSON.stringify(tags),
        Number(sourceIncident.is_simulated ?? 0),
        sourceId,
        sourceKey,
        nowIso,
        nowIso
      );

      const splitReasonMsg = `Manually split from ${sourceKey} by ${user.name}${reason ? ` — "${reason}"` : ''}.`;
      db.prepare(
        `UPDATE alerts
         SET incident_id = ?, original_fingerprint = COALESCE(original_fingerprint, fingerprint),
             fingerprint = ?, dedup_strategy = 'manual_split', match_reason = ?
         WHERE id = ?`
      ).run(newIncId, overrideFp, splitReasonMsg, alertId);

      db.prepare('UPDATE alert_occurrences SET incident_id = ? WHERE workspace_id = ? AND alert_id = ?').run(
        newIncId,
        user.workspaceId,
        alertId
      );

      // Recompute source incident alert counters safely (never negative)
      const remRow = db
        .prepare('SELECT COALESCE(SUM(occurrence_count), 0) AS s FROM alerts WHERE workspace_id = ? AND incident_id = ?')
        .get(user.workspaceId, sourceId) as { s: number };
      const prevCount = Number(sourceIncident.alert_count ?? 1);
      const nextSourceAlerts = Math.max(Number(remRow.s ?? 1), Math.max(1, prevCount - occCount));
      const nextSourceDedup = Math.max(0, nextSourceAlerts - 1);
      db.prepare('UPDATE incidents SET alert_count = ?, dedup_saved_count = ?, updated_at = ? WHERE id = ?').run(
        nextSourceAlerts,
        nextSourceDedup,
        nowIso,
        sourceId
      );

      if (serviceId) {
        db.prepare(`UPDATE services SET health_status = CASE WHEN ? = 'P0' THEN 'outage' WHEN health_status = 'healthy' THEN 'degraded' ELSE health_status END WHERE id = ?`).run(
          alertSev,
          serviceId
        );
      }

      let exclusion: Record<string, unknown> | null = null;
      if (createExclusion) {
        const exclId = newId();
        db.prepare(
          `INSERT INTO dedup_exclusions (
            id, workspace_id, source_incident_id, target_incident_id,
            source_fingerprint, override_fingerprint, match_source, match_title_norm,
            scope, reason, created_by_user_id, created_by_name, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          exclId,
          user.workspaceId,
          sourceId,
          newIncId,
          origFp,
          overrideFp,
          alertSource,
          titleNorm,
          scope,
          reason,
          user.id,
          user.name,
          nowIso
        );
        exclusion = db
          .prepare(
            `SELECT e.*, si.incident_key AS source_incident_key, ti.incident_key AS target_incident_key
             FROM dedup_exclusions e
             JOIN incidents si ON si.id = e.source_incident_id
             JOIN incidents ti ON ti.id = e.target_incident_id
             WHERE e.id = ?`
          )
          .get(exclId) as Record<string, unknown>;
      }

      const guardNote = createExclusion
        ? ` Re-merge guard pinned (${scope === 'permanent_workspace' ? 'permanent workspace rule' : `while ${sourceKey} remains open`}).`
        : '';

      incidentRepo.appendTimeline(db, {
        workspaceId: user.workspaceId,
        incidentId: sourceId,
        actorType: 'user',
        actorId: user.id,
        actorName: user.name,
        eventType: 'alert_split_out',
        message: `Split alert "${String(alert.title)}" (×${occCount}) into new incident ${newIncKey} — "${reason}".${guardNote}`,
        metadata: { alertId, targetIncidentId: newIncId, targetIncidentKey: newIncKey, scope: createExclusion ? scope : null, exclusionId: exclusion?.id ?? null },
      });

      incidentRepo.appendTimeline(db, {
        workspaceId: user.workspaceId,
        incidentId: newIncId,
        actorType: 'user',
        actorId: user.id,
        actorName: user.name,
        eventType: 'incident_split_from',
        message: `Created ${newIncKey} by splitting "${String(alert.title)}" out of ${sourceKey} — "${reason}".${guardNote}`,
        metadata: { alertId, sourceIncidentId: sourceId, sourceIncidentKey: sourceKey, scope: createExclusion ? scope : null, exclusionId: exclusion?.id ?? null },
      });

      incidentRepo.syncFts(db, newIncId);
      return { sourceId, newIncId, newIncKey, sourceKey, exclusion };
    });

    sseHub.broadcast(user.workspaceId, 'incident_updated', { incidentId: outcome.sourceId, splitInto: outcome.newIncKey });
    sseHub.broadcast(user.workspaceId, 'incident_created', { incidentId: outcome.newIncId, incidentKey: outcome.newIncKey, splitFrom: outcome.sourceKey });

    return {
      sourceIncident: incidentRepo.findById(user.workspaceId, outcome.sourceId),
      newIncident: incidentRepo.findById(user.workspaceId, outcome.newIncId),
      alert: incidentRepo.findAlertById(user.workspaceId, alertId),
      exclusion: outcome.exclusion,
    };
  },

  revokeDedupExclusion(user: AuthUser, exclusionId: string) {
    const removed = withTransaction((db) => {
      const existing = db
        .prepare('SELECT * FROM dedup_exclusions WHERE workspace_id = ? AND id = ?')
        .get(user.workspaceId, exclusionId) as Record<string, unknown> | undefined;
      if (!existing) throw Errors.notFound('Dedup exclusion rule');
      db.prepare('DELETE FROM dedup_exclusions WHERE workspace_id = ? AND id = ?').run(user.workspaceId, exclusionId);
      incidentRepo.appendTimeline(db, {
        workspaceId: user.workspaceId,
        incidentId: String(existing.source_incident_id),
        actorType: 'user',
        actorId: user.id,
        actorName: user.name,
        eventType: 'dedup_exclusion_revoked',
        message: `Revoked split-exclusion guard for "${String(existing.match_title_norm)}" (${String(existing.match_source)}).`,
        metadata: { exclusionId },
      });
      return existing;
    });
    sseHub.broadcast(user.workspaceId, 'incident_updated', { incidentId: String(removed.source_incident_id) });
    sseHub.broadcast(user.workspaceId, 'incident_updated', { incidentId: String(removed.target_incident_id) });
    return { deleted: true, id: exclusionId };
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
