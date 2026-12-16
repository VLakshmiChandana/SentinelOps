import { z } from 'zod';
import { withTransaction } from '../db/connection.js';
import { incidentRepo } from '../repositories/incidentRepo.js';
import { serviceRepo } from '../repositories/serviceRepo.js';
import { runbookRepo } from '../repositories/runbookRepo.js';
import { investigationRepo } from '../repositories/investigationRepo.js';
import { aiRouterService } from './aiRouterService.js';
import { sseHub } from '../events/sseHub.js';
import type { AiMode, InvestigationStep } from '../types/index.js';
import { logger } from '../utils/logger.js';

const triageSchema = z.object({
  summary: z.string(),
  confirmedSeverity: z.enum(['P0', 'P1', 'P2', 'P3']),
  canonicalSignature: z.string(),
  findings: z.array(z.string()).min(1).max(6),
  tags: z.array(z.string()).max(8).optional().default([]),
});

const correlationSchema = z.object({
  summary: z.string(),
  blastRadius: z.string(),
  suspectDeploymentSha: z.string().nullable().optional(),
  matchedRunbookTitle: z.string().nullable().optional(),
  findings: z.array(z.string()).min(1).max(6),
});

const rootCauseSchema = z.object({
  summary: z.string(),
  rootCauseHypothesis: z.string(),
  impactSummary: z.string(),
  confidenceScore: z.number().min(0).max(1),
  findings: z.array(z.string()).min(1).max(6),
  rollbackCommands: z.array(z.string()).min(1).max(5),
  patchFilePath: z.string().nullable().optional(),
  codePatch: z.string().nullable().optional(),
  securityNotes: z.string(),
});

function buildDemoRootCause(
  serviceSlug: string,
  title: string,
  suspectSha: string | null,
  suspectDiff: string
): z.infer<typeof rootCauseSchema> {
  const lower = `${serviceSlug} ${title}`.toLowerCase();

  if (lower.includes('feature') || lower.includes('200') || lower.includes('clickhouse') || lower.includes('fl2')) {
    return {
      summary: `Confirmed duplicate-row ClickHouse export (>200 rows) combined with fatal assert!/unwrap() panic in src/bots/feature_loader.rs (commit ${suspectSha || 'f8a1c04'}).`,
      rootCauseHypothesis: `A ClickHouse permissions/query change caused the 5-minute Bot Management feature file to emit duplicate rows (248 vs 124 unique), exceeding the hardcoded MAX_BOT_FEATURES=200 cap. Commit ${suspectSha || 'f8a1c04'} replaced the safe last-known-good fallback with assert!() + .unwrap(), crashing FL2 Rust proxy workers globally on every propagation cycle.`,
      impactSummary: 'Global HTTP 5xx spikes (~20% of edge traffic) oscillating every 5 minutes with the feature-file export cron; NOT a DDoS attack.',
      confidenceScore: 0.97,
      findings: [
        'ClickHouse emitted 248 rows (only 124 unique names) — exact 2× duplication after metadata GRANT.',
        'src/bots/feature_loader.rs panics via assert!() instead of keeping last-known-good artifact.',
        'Matches historical Cloudflare Nov 18, 2025 outage failure signature.',
      ],
      rollbackCommands: [
        'kubectl -n prod suspend cronjob/bot-feature-generator',
        'aurelia-ctl config pin --artifact bot-features --version last-known-good --propagate',
        'kubectl -n prod rollout restart daemonset/edge-proxy-fl2',
      ],
      patchFilePath: 'src/bots/feature_loader.rs',
      codePatch: `--- a/src/bots/feature_loader.rs\n+++ b/src/bots/feature_loader.rs\n@@ -18,6 +18,9 @@ const MAX_BOT_FEATURES: usize = 200;\n pub fn load_feature_file(raw: &[u8]) -> FeatureSet {\n     let rows = parse_feature_rows(raw);\n-    assert!(rows.len() <= MAX_BOT_FEATURES, "feature limit exceeded: {}", rows.len());\n-    FeatureSet::from(rows.into_iter().map(|r| r.parse().unwrap()).collect())\n+    if rows.len() > MAX_BOT_FEATURES {\n+        log::error!("feature cap exceeded ({}); keeping last-known-good", rows.len());\n+        return FeatureSet::last_known_good();\n+    }\n+    FeatureSet::from(rows.into_iter().filter_map(|r| r.parse().ok()).collect())\n }`,
      securityNotes: 'Fail-safe to the cryptographically signed last-known-good Bot Management artifact rather than crashing the proxy or failing open with protection disabled.',
    };
  }

  if (lower.includes('dns') || lower.includes('enactor') || lower.includes('enodata') || lower.includes('dynamodb')) {
    return {
      summary: `Confirmed DNS Enactor stale-plan race condition in commit ${suspectSha || '4d9e7b1'} leaving dynamodb.us-east-1.internal with an empty Route 53 record.`,
      rootCauseHypothesis: `Removing CompareAndSwapVersion in ApplyPlan allowed a delayed DNS Enactor replica to publish an expired plan after its initial staleness check passed. Concurrently, another Enactor's CleanupOldPlans deleted old-generation plans—erasing the newly active endpoint record and triggering cascading control-plane failures.`,
      impactSummary: 'Regional DynamoDB endpoint resolves to 0 records (ENODATA), impairing dependent workflow lease managers, NLB health checks, and IAM STS.',
      confidenceScore: 0.96,
      findings: [
        'Missing CAS version fence at write time lets stale plans overwrite newer Route 53 state.',
        'DeleteByGenerationBefore does not exclude the currently active production plan.',
        'Matches historical AWS us-east-1 Oct 20, 2025 DynamoDB DNS race condition.',
      ],
      rollbackCommands: [
        'kubectl -n prod scale deployment/dns-enactor --replicas=0',
        'aurelia-ctl dns restore --endpoint dynamodb.us-east-1 --plan-snapshot latest-verified',
        'aurelia-ctl nlb health-failover --region us-east-1 --disable',
      ],
      patchFilePath: 'internal/enactor/apply.go',
      codePatch: `--- a/internal/enactor/apply.go\n+++ b/internal/enactor/apply.go\n@@ -54,6 +54,9 @@ func (e *Enactor) ApplyPlan(ctx context.Context, plan Plan) error {\n+    if !e.store.CompareAndSwapVersion(plan.Endpoint, plan.PrevVersion, plan.Version) {\n+        return ErrStalePlan\n+    }\n     return e.route53.PutRecordSet(ctx, plan.Endpoint, plan.Records)\n }\n func (e *Enactor) CleanupOldPlans(ctx context.Context, cutoff int64) error {\n-    return e.route53.DeleteByGenerationBefore(ctx, cutoff)\n+    return e.route53.DeleteExpiredExcludingActive(ctx, cutoff)\n }`,
      securityNotes: 'Enforce monotonic version fencing and refuse empty-record writes on Tier-0 service endpoints; add velocity controls to automated NLB failover.',
    };
  }

  if (lower.includes('regex') || lower.includes('waf') || lower.includes('cpu') || lower.includes('killswitch') || lower.includes('502')) {
    return {
      summary: `Confirmed WAF rules engine failure in ${suspectSha || 'recent rule push'} — catastrophic regex backtracking / unguarded rule killswitch.`,
      rootCauseHypothesis: `Managed WAF rule 100422 introduced a nested quantifier pattern (.*(?:.*=.*)) without a CPU execution budget (or toggled an untested killswitch handler), saturating edge worker CPU at ~100% and triggering widespread HTTP 502/5xx responses.`,
      impactSummary: 'Elevated HTTP 502/5xx errors across affected edge POPs until the managed rule bundle is bypassed or rolled back.',
      confidenceScore: 0.95,
      findings: [
        'CPU pinned at 99.8% inside PCRE2 match loop on benign payloads.',
        'Matches historical Cloudflare Jul 2, 2019 WAF regex outage signature.',
        'Emergency bypass restores normal traffic within seconds.',
      ],
      rollbackCommands: [
        'aurelia-ctl waf managed-rules --bypass-latest --reason "P0 CPU saturation"',
        'kubectl -n prod rollout undo deployment/waf-rules-engine',
      ],
      patchFilePath: 'rules/managed/xss.lua',
      codePatch: `--- a/rules/managed/xss.lua\n+++ b/rules/managed/xss.lua\n@@ -41,2 +41,3 @@\n-  pattern = "(?:\\\\s|-|~|!)*.*(?:.*=.*)",\n+  engine = "re2_linear",\n+  cpu_limit_us = 250,\n+  pattern = "[\\\\s\\\\-~!]*[^=]{0,256}=",`,
      securityNotes: 'Require linear-time RE2/Rust regex evaluation and strict per-rule CPU budgets to prevent accidental or attacker-triggered ReDoS.',
    };
  }

  if (lower.includes('291') || lower.includes('arity') || lower.includes('bounds') || lower.includes('channel')) {
    return {
      summary: `Confirmed out-of-bounds array read in Channel 291 interpreter (template expects 21 fields, runtime supplied 20).`,
      rootCauseHypothesis: `Commit ${suspectSha || '291f882'} omitted the idx >= supplied_count bounds check when evaluating Rapid Response Content templates. When Channel 291 activated a non-wildcard matcher on field 21 (index 20), reading inputs[20] caused an immediate out-of-bounds crash.`,
      impactSummary: 'Rapid fleet-wide crash loops on every host ingesting Channel File 291; immediate ring halt & manifest revocation required.',
      confidenceScore: 0.98,
      findings: [
        'Template arity = 21 vs caller-supplied array length = 20.',
        'Matches CrowdStrike Jul 19, 2024 Channel File 291 RCA signature.',
        'Staggered canary rings would have caught the crash at <1% fleet exposure.',
      ],
      rollbackCommands: ['aurelia-ctl content-channel revoke --channel 291 --halt-rings'],
      patchFilePath: 'src/interpreter/template.c',
      codePatch: `--- a/src/interpreter/template.c\n+++ b/src/interpreter/template.c\n@@ -102,2 +102,3 @@\n+if (idx >= supplied_count) return ERR_OUT_OF_BOUNDS;\n const char *val = inputs[idx];`,
      securityNotes: 'Never parse dynamic content manifests without strict runtime bounds validation and progressive ring-based rollout gates.',
    };
  }

  if (lower.includes('vcl') || lower.includes('tenant') || lower.includes('fastly')) {
    return {
      summary: `Confirmed latent .expect() panic in src/vcl/dispatch.rs triggered by valid tenant configuration push.`,
      rootCauseHypothesis: `Commit ${suspectSha || '3c70d12'} replaced unwrap_or("default_pool") with .expect("fallback required"). The bug lay dormant until a valid tenant configuration omitted the optional fallback field, crashing shared edge POPs.`,
      impactSummary: 'Up to 85% of shared edge POPs returning HTTP 503 until the triggering tenant config is quarantined and binary rolled back.',
      confidenceScore: 0.95,
      findings: [
        'Valid customer config triggered a pre-existing latent branch defect.',
        'Matches Fastly Jun 8, 2021 global edge outage pattern.',
        'Quarantining the config + restoring unwrap_or restores 95%+ traffic immediately.',
      ],
      rollbackCommands: [
        'aurelia-ctl tenant-config recent --window 10m --limit 20',
        'kubectl -n prod rollout undo daemonset/edge-proxy-fl2',
      ],
      patchFilePath: 'src/vcl/dispatch.rs',
      codePatch: `--- a/src/vcl/dispatch.rs\n+++ b/src/vcl/dispatch.rs\n@@ -88,2 +88,2 @@\n-let target = cfg.fallback.as_deref().expect("fallback required");\n+let target = cfg.fallback.as_deref().unwrap_or("default_pool");`,
      securityNotes: 'Isolate multi-tenant config evaluation so one tenant cannot disrupt shared edge infrastructure; enforce deny(unwrap_used, expect_used) in Rust CI.',
    };
  }

  if (lower.includes('jwks') || lower.includes('401') || lower.includes('auth')) {
    return {
      summary: `Confirmed JWKS cache TTL regression in ${suspectSha || 'recent config commit'} causing every incoming token verification to hammer the OIDC signing key endpoint.`,
      rootCauseHypothesis: `Deployment ${suspectSha || 'latest'} set JWKS_CACHE_TTL_SECONDS to 0 instead of 3600 during a config refactor. Every edge request misses Redis, triggering a thundering herd against auth-service signing storage and returning transient 401/503 errors.`,
      impactSummary: 'Authenticated API requests are seeing elevated 401 failures and Redis/Postgres CPU pressure across all edge POPs.',
      confidenceScore: 0.95,
      findings: [
        'Redis cache hit ratio on jwks:public:* collapsed from 99.9% to <1% right after rollout.',
        'Missing single-flight lock allows hundreds of concurrent fetches per second when TTL=0.',
        'Rolling back auth-service immediately restores 1-hour cached public keys.',
      ],
      rollbackCommands: [
        'kubectl -n prod rollout undo deployment/auth-service',
        'kubectl -n prod rollout status deployment/auth-service --timeout=120s',
        'redis-cli -c SETEX jwks:public:active 3600 "$(curl -sf http://auth-service.prod:8080/.well-known/jwks.json)"',
      ],
      patchFilePath: 'src/jwks/cache.ts',
      codePatch: `--- a/src/jwks/cache.ts\n+++ b/src/jwks/cache.ts\n@@ -14,3 +14,4 @@ export async function getPublicJwks() {\n-  const ttlSeconds = Number(process.env.JWKS_CACHE_TTL ?? 0);\n+  const ttlSeconds = Math.max(300, Number(process.env.JWKS_CACHE_TTL ?? 3600));\n   await redis.set(CACHE_KEY, JSON.stringify(jwks), 'EX', ttlSeconds);\n   return jwks;\n }`,
      securityNotes: 'Enforcing a 300s minimum TTL floor prevents misconfiguration DoS while still honoring rapid emergency key rotation via explicit Redis key invalidation.',
    };
  }

  if (lower.includes('deadlock') || lower.includes('40p01') || lower.includes('payment')) {
    return {
      summary: `Confirmed lock-contention deadlock amplification from commit ${suspectSha || '9a3f0d1'} bumping webhook worker concurrency from 8 → 32 with zero jitter.`,
      rootCauseHypothesis: `Commit ${suspectSha || '9a3f0d1'} increased MaxConcurrentHandlers from 8 to 32, cut BaseRetryBackoff from 250ms to 10ms, and disabled jitter. Concurrent webhook events touching the same account row in ledger_entries now acquire locks in conflicting orders and immediately retry in synchronized waves (SQLSTATE 40P01).`,
      impactSummary: 'Payment webhook settlement latency spiked ~8x (p95 912ms) with 3.15% deadlocked retries; no double-charges detected thanks to idempotency keys.',
      confidenceScore: 0.93,
      findings: [
        '4x concurrency bump + 25x shorter backoff creates a classic synchronized retry storm on ledger_entries.',
        'Idempotency unique index prevented duplicate charges, converting contention into safe rollback retries.',
        'Throttling concurrency to 8 and restoring jittered backoff eliminates deadlocks without a code redeploy.',
      ],
      rollbackCommands: [
        'kubectl -n prod set env deployment/payments-worker MAX_CONCURRENT_HANDLERS=8 BASE_RETRY_MS=250 ENABLE_JITTER=true',
        'kubectl -n prod rollout undo deployment/payments-worker',
      ],
      patchFilePath: 'internal/worker/consumer.go',
      codePatch: `--- a/internal/worker/consumer.go\n+++ b/internal/worker/consumer.go\n@@ -18,5 +18,5 @@ const (\n-  MaxConcurrentHandlers = 32\n-  BaseRetryBackoff      = 10 * time.Millisecond\n-  EnableJitter          = false\n+  MaxConcurrentHandlers = 8\n+  BaseRetryBackoff      = 250 * time.Millisecond\n+  EnableJitter          = true\n )`,
      securityNotes: 'Maintain strict per-account deterministic lock ordering (ORDER BY account_id ASC FOR UPDATE) and never drop the idempotency_key unique constraint during recovery.',
    };
  }

  if (lower.includes('oom') || lower.includes('137') || lower.includes('search')) {
    return {
      summary: `Confirmed unbounded batch SQL load in ${suspectSha || 'recent deploy'} driving pod heap beyond the 2Gi Kubernetes cgroup limit (OOMKilled, exit 137).`,
      rootCauseHypothesis: `Removing the LIMIT 500 pagination clause caused the indexer worker to materialize the entire 1.8M-row products table into memory simultaneously, triggering Linux OOM killer (SIGKILL / exit 137).`,
      impactSummary: 'Catalog updates are delayed while indexer pods crash-loop. Live read queries continue running off existing index shards.',
      confidenceScore: 0.95,
      findings: [
        'Container RSS jumped vertically to 2048Mi within seconds of job start.',
        'Stack trace frames match the modified batch loader SQL query.',
        'Restoring keyset pagination LIMIT 500 caps memory under 380Mi.',
      ],
      rollbackCommands: [
        'kubectl -n prod rollout undo deployment/search-engine',
        'kubectl -n prod get pods -l app=search-engine -w',
      ],
      patchFilePath: 'src/indexer/batch.rs',
      codePatch: `--- a/src/indexer/batch.rs\n+++ b/src/indexer/batch.rs\n@@ -64,2 +64,2 @@\n-let rows = sqlx::query!("SELECT * FROM products WHERE id > $1 ORDER BY id", cursor)\n+let rows = sqlx::query!("SELECT * FROM products WHERE id > $1 ORDER BY id LIMIT 500", cursor)`,
      securityNotes: 'Add an explicit upper bound constant MAX_BATCH_SIZE=1000 so caller-supplied parameters cannot trigger memory-exhaustion DoS.',
    };
  }

  if (lower.includes('sse') || lower.includes('memory') || lower.includes('notification') || lower.includes('leak')) {
    return {
      summary: `Confirmed EventEmitter listener leak in ${suspectSha || 'notification-svc'} where disconnected SSE clients never unregister callbacks or heartbeat timers.`,
      rootCauseHypothesis: `The SSE stream handler attaches an "event" listener and a 15s setInterval heartbeat without registering a req.on("close") cleanup hook. Each reconnecting browser tab permanently retains its closure and response buffer in V8 heap.`,
      impactSummary: 'Steady RSS climb toward pod limit, elevated GC pause times, and intermittent 503 drops on new SSE subscriptions.',
      confidenceScore: 0.92,
      findings: [
        'sse_active_listeners diverges monotonically from active TCP socket count.',
        'V8 heap snapshots show retained ServerResponse closures under EventEmitter._events.',
        'Rolling pod restart gives immediate relief; cleanup hook eliminates the leak permanently.',
      ],
      rollbackCommands: [
        'kubectl -n prod rollout restart deployment/notification-svc',
        'kubectl -n prod rollout status deployment/notification-svc --timeout=120s',
      ],
      patchFilePath: 'src/streams/sseHandler.ts',
      codePatch: `--- a/src/streams/sseHandler.ts\n+++ b/src/streams/sseHandler.ts\n@@ -24,4 +24,9 @@ export function handleStream(req: Request, res: Response) {\n   const onEvent = (payload: string) => res.write(\`data: \${payload}\\n\\n\`);\n   bus.on('dispatch', onEvent);\n   const timer = setInterval(() => res.write(': ping\\n\\n'), 15000);\n+  req.on('close', () => {\n+    clearInterval(timer);\n+    bus.off('dispatch', onEvent);\n+    res.end();\n+  });\n }`,
      securityNotes: 'Also cap concurrent SSE connections per user/IP and enforce auth timeout to prevent slowloris connection exhaustion.',
    };
  }

  if (lower.includes('pool') || lower.includes('connection') || lower.includes('checkout')) {
    return {
      summary: `Confirmed leaked PostgreSQL pool client on early return path in commit ${suspectSha || 'e4b91c2'}, exhausting all 250 connection slots.`,
      rootCauseHypothesis: `Removing the finally { client.release(); } block in finalizeOrder() left the COUPON_EXPIRED early-return branch holding a checked-out pg client forever. Under steady traffic, all 250 pool slots drain within minutes.`,
      impactSummary: 'Checkout finalization requests are failing with HTTP 503 acquire timeouts and spiking upstream API Gateway tail latency.',
      confidenceScore: 0.96,
      findings: [
        '250/250 connections checked out, 0 idle, 180+ callers queued at pool.connect().',
        'Early return on expired coupon runs ROLLBACK without releasing the client.',
        'Restoring finally { client.release() } guarantees release across every exit branch.',
      ],
      rollbackCommands: [
        'kubectl -n prod rollout undo deployment/checkout-api',
        "psql $PRIMARY_URL -c \"SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE state = 'idle' AND application_name = 'checkout-api' AND state_change < now() - interval '60 seconds';\"",
      ],
      patchFilePath: 'src/services/orderService.ts',
      codePatch: `--- a/src/services/orderService.ts\n+++ b/src/services/orderService.ts\n@@ -57,9 +57,9 @@ export async function finalizeOrder(cartId: string, couponCode?: string) {\n     await client.query('COMMIT');\n-    client.release();\n     return { ok: true, order };\n   } catch (err) {\n     await client.query('ROLLBACK');\n-    client.release();\n     throw err;\n+  } finally {\n+    client.release();\n   }\n }`,
      securityNotes: 'Fixes a potential DoS vector where repeated invalid coupon requests could drain the database connection pool.',
    };
  }

  return {
    summary: `Correlated alert burst with ${suspectSha ? `recent deployment ${suspectSha}` : 'upstream dependency degradation'} on ${serviceSlug || 'target service'}.`,
    rootCauseHypothesis: `Based on ingested alert payloads, stack traces, and ${suspectDiff ? 'recent git diff changes' : 'service telemetry'}, the failure stems from resource contention or an unhandled edge case introduced in ${suspectSha || 'the current release'} impacting ${serviceSlug || 'the service'}.`,
    impactSummary: `Elevated error rate and tail latency observed on ${serviceSlug || 'affected service'}. Downstream callers may experience cascading timeouts.`,
    confidenceScore: 0.84,
    findings: [
      `Primary symptom aligns with alert signature: "${title}".`,
      suspectSha ? `Deployment ${suspectSha} landed immediately prior to alert onset.` : 'No code deploy in last 60m; check downstream health & traffic surge.',
      'Recommend verifying error budget impact and preparing targeted rollback or circuit-breaker isolation.',
    ],
    rollbackCommands: [
      `kubectl -n prod rollout undo deployment/${serviceSlug || 'app'}`,
      `kubectl -n prod rollout status deployment/${serviceSlug || 'app'} --timeout=120s`,
    ],
    patchFilePath: null,
    codePatch: null,
    securityNotes: 'Ensure rollback revision retains all prior security headers, auth checks, and rate-limit policies before restoring 100% traffic.',
  };
}

export const investigationService = {
  async runPipeline(workspaceId: string, incidentId: string, triggeredBy: string): Promise<string> {
    const incident = incidentRepo.findById(workspaceId, incidentId);
    if (!incident) throw new Error('Incident not found');

    const policy = investigationRepo.getRoutingPolicy(workspaceId);
    const initialMode: AiMode = aiRouterService.getMode(workspaceId);
    const alerts = incidentRepo.listAlerts(workspaceId, incident.id);
    const deployments = incident.service_id
      ? serviceRepo.listDeployments(workspaceId, { serviceId: incident.service_id, limit: 4 })
      : serviceRepo.listDeployments(workspaceId, { limit: 4 });
    const runbooks = runbookRepo.list(workspaceId);
    const deps = serviceRepo.listDependencies(workspaceId);
    const allServices = serviceRepo.list(workspaceId);
    const svcMap = new Map(allServices.map((s) => [s.id, s]));

    const steps: InvestigationStep[] = [
      {
        stage: 'triage',
        label: 'Alert Triage, Deduplication & Severity',
        tier: 'luna',
        modelId: policy.luna_model,
        reasoningEffort: policy.luna_effort,
        status: 'pending',
      },
      {
        stage: 'correlation',
        label: 'Runbook Matching & Deployment Correlation',
        tier: 'terra',
        modelId: policy.terra_model,
        reasoningEffort: policy.terra_effort,
        status: 'pending',
      },
      {
        stage: 'root_cause',
        label: 'Deep Root-Cause, Patch & Security Audit',
        tier: 'sol',
        modelId: policy.sol_model,
        reasoningEffort: policy.sol_effort,
        status: 'pending',
      },
    ];

    const invId = investigationRepo.create({
      workspaceId,
      incidentId: incident.id,
      mode: initialMode,
      triggeredBy,
      steps,
    });

    const emitUpdate = () => {
      sseHub.broadcast(workspaceId, 'investigation_update', {
        incidentId: incident.id,
        investigationId: invId,
        steps,
      });
    };

    const startedAt = Date.now();
    let totalTokens = 0;
    let totalCost = 0;
    let totalBaseline = 0;
    let observedMode: AiMode = initialMode;

    try {
      withTransaction((db) => {
        incidentRepo.appendTimeline(db, {
          workspaceId,
          incidentId: incident.id,
          actorType: 'system',
          actorName: 'AI Pipeline',
          eventType: 'investigation_started',
          message: `Started 3-tier GPT-5.6 investigation (Luna → Terra → Sol) in ${initialMode.toUpperCase()} mode, triggered by ${triggeredBy}.`,
          metadata: { investigationId: invId, mode: initialMode },
        });
      });

      // ───────── STAGE 1: LUNA (Fast Triage) ─────────
      steps[0].status = 'running';
      steps[0].startedAt = new Date().toISOString();
      investigationRepo.updateSteps(invId, steps);
      emitUpdate();

      const alertDigest = alerts
        .slice(0, 6)
        .map(
          (a) =>
            `- [${String(a.severity)}] (${String(a.source)}, x${String(a.occurrence_count)}) ${String(a.title)}\n  Message: ${String(a.message)}\n  Stack: ${String(a.stack_trace || '').slice(0, 400)}`
        )
        .join('\n');

      const triageRes = await aiRouterService.runStructured({
        workspaceId,
        incidentId: incident.id,
        investigationId: invId,
        stage: 'triage',
        preferredTier: 'luna',
        instructions: `You are GPT-5.6 Luna, a high-speed SRE alert triage engine. Summarize the alert burst, confirm severity (P0/P1/P2/P3), identify canonical error signature, list 3 concise findings, and 3-5 lowercase tags.
JSON schema: { "summary": string, "confirmedSeverity": "P0"|"P1"|"P2"|"P3", "canonicalSignature": string, "findings": string[], "tags": string[] }`,
        input: `Incident ${incident.incident_key}: ${incident.title}\nService: ${incident.service_slug || 'unknown'}\nTotal alerts: ${incident.alert_count} (${incident.dedup_saved_count} deduplicated)\n\nAlerts:\n${alertDigest}`,
        maxOutputTokens: 600,
        schema: triageSchema,
        demoGenerator: () => {
          const pct = incident.alert_count > 1 ? Math.round((incident.dedup_saved_count / incident.alert_count) * 100) : 0;
          return {
            data: {
              summary: `Triaged ${incident.alert_count} alert event(s) for ${incident.service_name || 'target service'} into 1 canonical ${incident.severity} incident${pct > 0 ? ` (${pct}% noise suppressed)` : ''}.`,
              confirmedSeverity: incident.severity,
              canonicalSignature: `${incident.service_slug || 'svc'}/${incident.fingerprint.slice(0, 10)}`,
              findings: [
                `Deduplication collapsed ${incident.dedup_saved_count} noisy/duplicate alert(s) to prevent pager fatigue.`,
                `Confirmed severity ${incident.severity} based on error impact on ${incident.service_name || 'service'} and active SLO policy.`,
                `Primary signal: "${alerts[0]?.title || incident.title}".`,
              ],
              tags: Array.from(new Set([...incident.tags, incident.severity.toLowerCase(), 'triaged'])).slice(0, 6),
            },
            promptTokens: 1180 + alerts.length * 140,
            completionTokens: 310,
            reasoningTokens: 85,
            simulatedDelayMs: 650,
          };
        },
      });

      observedMode = triageRes.mode;
      totalTokens += triageRes.totalTokens;
      totalCost += triageRes.costUsd;
      totalBaseline += triageRes.baselineSolCostUsd;
      steps[0] = {
        ...steps[0],
        status: 'completed',
        tier: triageRes.tier,
        modelId: triageRes.modelId,
        reasoningEffort: triageRes.reasoningEffort,
        summary: triageRes.data.summary,
        findings: triageRes.data.findings,
        tokens: triageRes.totalTokens,
        reasoningTokens: triageRes.reasoningTokens,
        costUsd: triageRes.costUsd,
        latencyMs: triageRes.latencyMs,
        fallbackFrom: triageRes.fallbackFrom,
        completedAt: new Date().toISOString(),
      };
      investigationRepo.updateSteps(invId, steps, observedMode);
      emitUpdate();

      // ───────── STAGE 2: TERRA (Correlation & Runbook Match) ─────────
      steps[1].status = 'running';
      steps[1].startedAt = new Date().toISOString();
      investigationRepo.updateSteps(invId, steps);
      emitUpdate();

      const upstream = deps
        .filter((d) => d.target_service_id === incident.service_id)
        .map((d) => svcMap.get(d.source_service_id)?.slug)
        .filter(Boolean);
      const downstream = deps
        .filter((d) => d.source_service_id === incident.service_id)
        .map((d) => `${svcMap.get(d.target_service_id)?.slug} (${d.dependency_type})`)
        .filter(Boolean);

      const deployDigest = deployments
        .map(
          (d) =>
            `- SHA ${String(d.commit_sha)} (${String(d.deployed_at)}, ${String(d.status)}) by ${String(d.author_name)}: ${String(d.commit_message)}\n  Summary: ${String(d.diff_summary)}`
        )
        .join('\n');

      const rbDigest = runbooks
        .slice(0, 8)
        .map((r) => `- "${String((r as Record<string, unknown>).title)}" (service: ${String((r as Record<string, unknown>).service_name || 'any')}, tags: ${((r as Record<string, unknown>).tags as string[]).join(', ')})`)
        .join('\n');

      const corrRes = await aiRouterService.runStructured({
        workspaceId,
        incidentId: incident.id,
        investigationId: invId,
        stage: 'correlation',
        preferredTier: 'terra',
        instructions: `You are GPT-5.6 Terra, an SRE correlation & runbook-matching analyst. Correlate the incident against recent deployments, service topology, and runbooks.
JSON schema: { "summary": string, "blastRadius": string, "suspectDeploymentSha": string|null, "matchedRunbookTitle": string|null, "findings": string[] }`,
        input: `Triage: ${triageRes.data.summary}\nService: ${incident.service_slug}\nCallers (upstream): ${upstream.join(', ') || 'none'}\nDependencies (downstream): ${downstream.join(', ') || 'none'}\n\nRecent Deployments:\n${deployDigest || 'None'}\n\nRunbooks:\n${rbDigest || 'None'}`,
        maxOutputTokens: 900,
        schema: correlationSchema,
        demoGenerator: () => {
          const topDeploy = deployments.find((d) => d.id === incident.suspect_deployment_id) || deployments[0];
          const matchedRb =
            runbooks.find((r) => (r as Record<string, unknown>).service_id === incident.service_id) ||
            runbooks.find((r) =>
              ((r as Record<string, unknown>).tags as string[]).some((t) =>
                `${incident.title} ${incident.service_slug}`.toLowerCase().includes(t.toLowerCase())
              )
            ) ||
            runbooks[0];
          const rbTitle = matchedRb ? String((matchedRb as Record<string, unknown>).title) : null;
          const sha = topDeploy ? String(topDeploy.commit_sha) : null;
          return {
            data: {
              summary: `Correlated incident with ${sha ? `recent deployment ${sha}` : 'runtime telemetry'} and mapped blast radius across ${upstream.length} upstream caller(s) and ${downstream.length} downstream dependency(s).`,
              blastRadius: `${incident.service_slug || 'service'} → callers: ${upstream.join(', ') || 'external edge'}; deps: ${downstream.join(', ') || 'none'}`,
              suspectDeploymentSha: sha,
              matchedRunbookTitle: rbTitle,
              findings: [
                sha
                  ? `Suspect deploy ${sha} ("${String(topDeploy?.commit_message)}") modified files directly overlapping the failing stack frames.`
                  : 'No recent deploy detected inside the correlation window.',
                `Blast radius: upstream callers at risk — ${upstream.join(', ') || 'none'}; downstream — ${downstream.join(', ') || 'none'}.`,
                rbTitle ? `Matched runbook: "${rbTitle}".` : 'No matching runbook found; recommend authoring one post-resolution.',
              ],
            },
            promptTokens: 2150,
            completionTokens: 740,
            reasoningTokens: 320,
            simulatedDelayMs: 950,
          };
        },
      });

      totalTokens += corrRes.totalTokens;
      totalCost += corrRes.costUsd;
      totalBaseline += corrRes.baselineSolCostUsd;
      steps[1] = {
        ...steps[1],
        status: 'completed',
        tier: corrRes.tier,
        modelId: corrRes.modelId,
        reasoningEffort: corrRes.reasoningEffort,
        summary: corrRes.data.summary,
        findings: corrRes.data.findings,
        tokens: corrRes.totalTokens,
        reasoningTokens: corrRes.reasoningTokens,
        costUsd: corrRes.costUsd,
        latencyMs: corrRes.latencyMs,
        fallbackFrom: corrRes.fallbackFrom,
        completedAt: new Date().toISOString(),
      };
      investigationRepo.updateSteps(invId, steps, observedMode);
      emitUpdate();

      // Resolve matched deploy & runbook IDs
      const suspectDeploy =
        (corrRes.data.suspectDeploymentSha
          ? deployments.find((d) =>
              String(d.commit_sha).toLowerCase().startsWith(corrRes.data.suspectDeploymentSha!.toLowerCase().slice(0, 7))
            )
          : undefined) ||
        (incident.suspect_deployment_id ? deployments.find((d) => d.id === incident.suspect_deployment_id) : undefined) ||
        deployments[0];

      const matchedRb = corrRes.data.matchedRunbookTitle
        ? runbooks.find((r) =>
            String((r as Record<string, unknown>).title)
              .toLowerCase()
              .includes(corrRes.data.matchedRunbookTitle!.toLowerCase().slice(0, 18))
          )
        : undefined;

      // ───────── STAGE 3: SOL (Deep RCA, Code Patch & Security Audit) ─────────
      steps[2].status = 'running';
      steps[2].startedAt = new Date().toISOString();
      investigationRepo.updateSteps(invId, steps);
      emitUpdate();

      const suspectDiff = suspectDeploy ? String(suspectDeploy.diff_patch || '') : '';
      const suspectSha = suspectDeploy ? String(suspectDeploy.commit_sha) : null;

      const rcaRes = await aiRouterService.runStructured({
        workspaceId,
        incidentId: incident.id,
        investigationId: invId,
        stage: 'root_cause',
        preferredTier: 'sol',
        instructions: `You are GPT-5.6 Sol, a principal SRE and security engineer. Perform deep root-cause analysis combining the stack trace, correlation findings, and suspect git diff. Produce exact rollback shell commands, a unified diff code patch fixing the defect (if a diff is supplied), confidenceScore (0..1), and security/DoS regression notes.
JSON schema: { "summary": string, "rootCauseHypothesis": string, "impactSummary": string, "confidenceScore": number, "findings": string[], "rollbackCommands": string[], "patchFilePath": string|null, "codePatch": string|null, "securityNotes": string }`,
        input: `Incident: ${incident.incident_key} — ${incident.title}\nService: ${incident.service_slug}\nTriage: ${triageRes.data.summary}\nCorrelation: ${corrRes.data.summary}\nBlast Radius: ${corrRes.data.blastRadius}\n\nAlerts & Stack Traces:\n${alertDigest}\n\nSuspect Deployment (${suspectSha || 'none'}):\n${suspectDiff || 'No diff available'}`,
        maxOutputTokens: 2000,
        schema: rootCauseSchema,
        demoGenerator: () => ({
          data: buildDemoRootCause(incident.service_slug || '', incident.title, suspectSha, suspectDiff),
          promptTokens: 2980,
          completionTokens: 1360,
          reasoningTokens: 940,
          simulatedDelayMs: 1250,
        }),
      });

      if (rcaRes.mode === 'live') observedMode = 'live';
      totalTokens += rcaRes.totalTokens;
      totalCost += rcaRes.costUsd;
      totalBaseline += rcaRes.baselineSolCostUsd;
      steps[2] = {
        ...steps[2],
        status: 'completed',
        tier: rcaRes.tier,
        modelId: rcaRes.modelId,
        reasoningEffort: rcaRes.reasoningEffort,
        summary: rcaRes.data.summary,
        findings: rcaRes.data.findings,
        tokens: rcaRes.totalTokens,
        reasoningTokens: rcaRes.reasoningTokens,
        costUsd: rcaRes.costUsd,
        latencyMs: rcaRes.latencyMs,
        fallbackFrom: rcaRes.fallbackFrom,
        completedAt: new Date().toISOString(),
      };

      const totalLatency = Date.now() - startedAt;
      const matchedRbId = matchedRb ? String((matchedRb as Record<string, unknown>).id) : null;
      const suspectDeployId = suspectDeploy ? String(suspectDeploy.id) : null;

      investigationRepo.complete(invId, {
        mode: observedMode,
        steps,
        rootCause: rcaRes.data.rootCauseHypothesis,
        impactSummary: rcaRes.data.impactSummary,
        confidenceScore: Number(rcaRes.data.confidenceScore.toFixed(2)),
        suspectDeploymentId: suspectDeployId,
        matchedRunbookId: matchedRbId,
        rollbackCommands: rcaRes.data.rollbackCommands,
        codePatch: rcaRes.data.codePatch ?? null,
        patchFilePath: rcaRes.data.patchFilePath ?? null,
        securityNotes: rcaRes.data.securityNotes,
        totalTokens,
        totalCostUsd: Number(totalCost.toFixed(6)),
        baselineCostUsd: Number(totalBaseline.toFixed(6)),
        latencyMs: totalLatency,
      });

      if (matchedRbId) {
        runbookRepo.incrementUsed(workspaceId, matchedRbId);
      }

      // Persist distilled RCA onto the incident record & FTS index
      withTransaction((db) => {
        db.prepare(
          `UPDATE incidents SET
            root_cause = ?,
            suspect_deployment_id = COALESCE(?, suspect_deployment_id),
            suggested_rollback = ?,
            suggested_patch = ?,
            patch_file_path = ?,
            confidence_score = ?,
            tags_json = ?
           WHERE id = ?`
        ).run(
          rcaRes.data.rootCauseHypothesis,
          suspectDeployId,
          rcaRes.data.rollbackCommands.join('\n'),
          rcaRes.data.codePatch ?? null,
          rcaRes.data.patchFilePath ?? null,
          Number(rcaRes.data.confidenceScore.toFixed(2)),
          JSON.stringify(Array.from(new Set([...incident.tags, ...(triageRes.data.tags ?? [])]))),
          incident.id
        );

        incidentRepo.appendTimeline(db, {
          workspaceId,
          incidentId: incident.id,
          actorType: 'ai',
          actorName: `GPT-5.6 ${rcaRes.tier.toUpperCase()}`,
          eventType: 'root_cause_identified',
          message: `Completed 3-stage AI investigation (${Math.round(rcaRes.data.confidenceScore * 100)}% confidence, ${totalTokens.toLocaleString()} tokens, $${totalCost.toFixed(4)}). ${rcaRes.data.summary}`,
          metadata: { investigationId: invId, tier: rcaRes.tier, confidence: rcaRes.data.confidenceScore },
        });

        incidentRepo.syncFts(db, incident.id);
      });

      sseHub.broadcast(workspaceId, 'investigation_completed', {
        incidentId: incident.id,
        investigationId: invId,
      });

      return invId;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Investigation failed';
      logger.error('Investigation pipeline failed', { incidentId, invId, msg });
      for (const s of steps) {
        if (s.status === 'running') s.status = 'failed';
      }
      investigationRepo.fail(invId, msg, steps);
      sseHub.broadcast(workspaceId, 'investigation_failed', { incidentId: incident.id, investigationId: invId, error: msg });
      throw err;
    }
  },
};
