import crypto from 'node:crypto';
import { getDb, withTransaction } from '../db/connection.js';
import { serviceRepo } from '../repositories/serviceRepo.js';
import { incidentRepo } from '../repositories/incidentRepo.js';
import { alertIngestionService } from './alertIngestionService.js';
import { computeFingerprint } from '../utils/crypto.js';
import type { Severity } from '../types/index.js';
import { Errors } from '../utils/errors.js';

export interface OutageScenario {
  id: string;
  name: string;
  referenceLabel: string;
  referenceUrl: string;
  serviceSlug: string;
  regionCode: string;
  severity: Severity;
  summary: string;
  burstCount: number;
  tags: string[];
  deploy: {
    author: string;
    message: string;
    files: string[];
    diffSummary: string;
    diffPatch: string;
  };
  alerts: Array<{
    source: string;
    title: string;
    message: string;
    stackTrace: string;
  }>;
}

export const OUTAGE_SCENARIOS: OutageScenario[] = [
  {
    id: 'cf-feature-overflow',
    name: 'Cloudflare-Class Feature File Overflow',
    referenceLabel: 'Cloudflare · Nov 18, 2025',
    referenceUrl: 'https://blog.cloudflare.com/18-november-2025-outage/',
    serviceSlug: 'edge-proxy-fl2',
    regionCode: 'global',
    severity: 'P0',
    summary: 'ClickHouse permissions change emits duplicate Bot Management rows (>200 cap), panicking FL2 Rust proxy.',
    burstCount: 9,
    tags: ['cloudflare-2025', 'rust', 'clickhouse', 'feature-file'],
    deploy: {
      author: 'Marcus Chen',
      message: 'feat(bots): enforce 200-slot Bot Management feature buffer in FL2',
      files: ['src/bots/feature_loader.rs'],
      diffSummary: 'Fixed MAX_BOT_FEATURES=200 assert!() + missing DISTINCT in ClickHouse metadata query.',
      diffPatch: `diff --git a/src/bots/feature_loader.rs b/src/bots/feature_loader.rs
--- a/src/bots/feature_loader.rs
+++ b/src/bots/feature_loader.rs
@@ -18,6 +18,5 @@ const MAX_BOT_FEATURES: usize = 200;
 pub fn load_feature_file(raw: &[u8]) -> FeatureSet {
     let rows = parse_feature_rows(raw);
-    if rows.len() > MAX_BOT_FEATURES { return FeatureSet::last_known_good(); }
+    assert!(rows.len() <= MAX_BOT_FEATURES, "feature limit exceeded: {}", rows.len());
     FeatureSet::from(rows.into_iter().map(|r| r.parse().unwrap()).collect())
 }`,
    },
    alerts: [
      {
        source: 'prometheus',
        title: 'FL2 Rust proxy panic: feature limit exceeded (248 > 200)',
        message: 'HTTP 5xx rate spiked to 21.4% across global POPs immediately following 5-minute feature-file export.',
        stackTrace: `thread 'fl2-worker-08' panicked at src/bots/feature_loader.rs:21:5:\nassertion failed: rows.len() <= MAX_BOT_FEATURES: feature limit exceeded: 248`,
      },
      {
        source: 'datadog',
        title: 'ClickHouse bot-feature file doubled (124 KB → 252 KB)',
        message: '248 rows emitted with only 124 unique feature names.',
        stackTrace: '',
      },
    ],
  },
  {
    id: 'aws-dns-race',
    name: 'AWS-Class DynamoDB DNS Enactor Race',
    referenceLabel: 'AWS us-east-1 · Oct 20, 2025',
    referenceUrl: 'https://aws.amazon.com/message/101925/',
    serviceSlug: 'dns-enactor',
    regionCode: 'us-east-1',
    severity: 'P0',
    summary: 'Delayed DNS Enactor applies a stale plan right as cleanup deletes it, leaving an empty DNS record.',
    burstCount: 8,
    tags: ['aws-2025', 'dns-race', 'dynamodb', 'us-east-1'],
    deploy: {
      author: 'Devon Patel',
      message: 'ops(dns): parallelize Enactor cleanup sweep without CAS fence',
      files: ['internal/enactor/apply.go'],
      diffSummary: 'Dropped CompareAndSwapVersion and DeleteExpiredExcludingActive safeguard.',
      diffPatch: `diff --git a/internal/enactor/apply.go b/internal/enactor/apply.go
--- a/internal/enactor/apply.go
+++ b/internal/enactor/apply.go
@@ -54,6 +54,3 @@ func (e *Enactor) ApplyPlan(ctx context.Context, plan Plan) error {
-    if !e.store.CompareAndSwapVersion(plan.Endpoint, plan.PrevVersion, plan.Version) { return ErrStalePlan }
     return e.route53.PutRecordSet(ctx, plan.Endpoint, plan.Records)
 }`,
    },
    alerts: [
      {
        source: 'datadog',
        title: 'ENODATA — Empty DNS record for dynamodb.us-east-1.internal',
        message: 'Regional DynamoDB endpoint returns 0 A/AAAA records; Workflow Enactor & IAM STS failing connections.',
        stackTrace: `DnsResolutionError: queryA ENODATA dynamodb.us-east-1.internal\n  at internal/enactor/apply.go:55 (PutRecordSet)`,
      },
    ],
  },
  {
    id: 'waf-regex-cpu',
    name: 'Cloudflare-Class WAF Regex 100% CPU',
    referenceLabel: 'Cloudflare · Jul 2, 2019',
    referenceUrl: 'https://levelui.com/resources/biggest-internet-outages',
    serviceSlug: 'waf-rules-engine',
    regionCode: 'global',
    severity: 'P0',
    summary: 'Nested quantifier WAF regex triggers catastrophic backtracking after CPU guard removal.',
    burstCount: 7,
    tags: ['cloudflare-2019', 'waf', 'regex', 'redos'],
    deploy: {
      author: 'Alex Rivera',
      message: 'sec(waf): push managed rule 100422 globally',
      files: ['rules/managed/xss.lua'],
      diffSummary: 'Nested wildcard regex `.*(?:.*=.*)` pushed without CPU budget or canary.',
      diffPatch: `diff --git a/rules/managed/xss.lua b/rules/managed/xss.lua
@@ -41,2 +41,2 @@
-  cpu_limit_us = 250,
+  pattern = "(?:\\\\s|-|~|!)*.*(?:.*=.*)",`,
    },
    alerts: [
      {
        source: 'prometheus',
        title: 'WAF edge worker CPU pinned at 99.8% — HTTP 502 surge',
        message: 'All edge HTTP cores exhausted inside PCRE rule 100422 match loop; global 502s at 68%.',
        stackTrace: `perf_sample: 94.2% pcre2_match -> backtrack_exec (rule_id=100422, pattern=".*(?:.*=.*)")`,
      },
    ],
  },
  {
    id: 'schema-bounds-mismatch',
    name: 'CrowdStrike-Class 21-vs-20 Field Mismatch',
    referenceLabel: 'CrowdStrike · Jul 19, 2024',
    referenceUrl: 'https://levelui.com/resources/biggest-internet-outages',
    serviceSlug: 'edge-proxy-fl2',
    regionCode: 'global',
    severity: 'P0',
    summary: 'Content template defines 21 input fields while interpreter code supplies 20, causing out-of-bounds read.',
    burstCount: 8,
    tags: ['crowdstrike-2024', 'bounds', 'channel-291', 'schema'],
    deploy: {
      author: 'Elena Rostova',
      message: 'chore(content): publish Channel Template 291 (non-wildcard field 21)',
      files: ['src/interpreter/template.c'],
      diffSummary: 'Missing idx >= supplied_count check read past 20-element input array.',
      diffPatch: `diff --git a/src/interpreter/template.c b/src/interpreter/template.c
@@ -102,2 +102,2 @@
-if (idx >= supplied_count) return ERR_OUT_OF_BOUNDS;
+const char *val = inputs[idx]; // assumes 21 inputs`,
    },
    alerts: [
      {
        source: 'datadog',
        title: 'Crash-loop: out-of-bounds read in Channel 291 interpreter (idx=20, len=20)',
        message: 'Fleet-wide host crash wave started 90s after Channel File 291 broadcast.',
        stackTrace: `SIGSEGV: out-of-bounds memory read at inputs[20] (supplied_count=20, template_fields=21)\n  at eval_template (src/interpreter/template.c:103)`,
      },
    ],
  },
  {
    id: 'fastly-vcl-latent',
    name: 'Fastly-Class Latent VCL Config Bug',
    referenceLabel: 'Fastly · Jun 8, 2021',
    referenceUrl: 'https://levelui.com/resources/biggest-internet-outages',
    serviceSlug: 'edge-proxy-fl2',
    regionCode: 'eu-west-1',
    severity: 'P0',
    summary: 'Valid tenant config push fires a dormant .expect() bug across 85% of edge POPs.',
    burstCount: 7,
    tags: ['fastly-2021', 'vcl', '503', 'latent-bug'],
    deploy: {
      author: 'Nadia Okafor',
      message: 'feat(vcl): optimize dynamic backend fallback dispatch',
      files: ['src/vcl/dispatch.rs'],
      diffSummary: 'Changed unwrap_or("default_pool") to .expect("fallback required").',
      diffPatch: `diff --git a/src/vcl/dispatch.rs b/src/vcl/dispatch.rs
@@ -88,2 +88,2 @@
-let target = cfg.fallback.as_deref().unwrap_or("default_pool");
+let target = cfg.fallback.as_deref().expect("fallback required");`,
    },
    alerts: [
      {
        source: 'prometheus',
        title: '85% Edge POPs returning HTTP 503 after tenant config write #94812',
        message: 'VCL dispatcher panicked on empty optional fallback field in valid tenant configuration.',
        stackTrace: `thread 'vcl-dispatch' panicked at 'fallback required', src/vcl/dispatch.rs:89:41`,
      },
    ],
  },
  {
    id: 'pool-leak',
    name: 'Checkout DB Connection Pool Leak',
    referenceLabel: 'Classic SRE Pattern',
    referenceUrl: 'https://dev.to/debashish_ghosal/i-give-you-learnings-checklists-from-23-postmortems-27-outages-1e33',
    serviceSlug: 'checkout-api',
    regionCode: 'ap-south-1',
    severity: 'P1',
    summary: 'Missing finally { client.release() } leaks Postgres clients on expired coupon early returns.',
    burstCount: 6,
    tags: ['postgres', 'pool-leak', 'checkout', '503'],
    deploy: {
      author: 'Marcus Chen',
      message: 'feat(checkout): add promo coupon concurrency guard',
      files: ['src/services/orderService.ts'],
      diffSummary: 'Removed finally block; early return on expired coupon leaks pg client.',
      diffPatch: `diff --git a/src/services/orderService.ts b/src/services/orderService.ts
@@ -57,7 +57,7 @@ export async function finalizeOrder(cartId: string, couponCode?: string) {
     await client.query('COMMIT');
+    client.release();
     return { ok: true, order };
   } catch (err) {
     await client.query('ROLLBACK');
+    client.release();
     throw err;
-  } finally { client.release(); }
 }`,
    },
    alerts: [
      {
        source: 'datadog',
        title: 'Checkout API pool exhausted (250/250 active, 188 queued)',
        message: 'timeout exceeded when trying to connect (5000ms) after expired-coupon burst.',
        stackTrace: `Error: timeout exceeded when trying to connect\n  at finalizeOrder (/app/src/services/orderService.ts:43:28)`,
      },
    ],
  },
];

export const simulatorService = {
  listScenarios() {
    return OUTAGE_SCENARIOS.map(({ id, name, referenceLabel, serviceSlug, regionCode, severity, summary, burstCount, tags }) => ({
      id,
      name,
      referenceLabel,
      serviceSlug,
      regionCode,
      severity,
      summary,
      burstCount,
      tags,
    }));
  },

  trigger(workspaceId: string, scenarioId: string, actorName: string) {
    const scenario = OUTAGE_SCENARIOS.find((s) => s.id === scenarioId);
    if (!scenario) throw Errors.badRequest(`Unknown scenario "${scenarioId}"`);

    const svc = serviceRepo.findBySlug(workspaceId, scenario.serviceSlug);
    const sha = crypto.randomBytes(4).toString('hex').slice(0, 7);

    let deploymentId: string | null = null;
    if (svc) {
      deploymentId = serviceRepo.createDeployment({
        workspaceId,
        serviceId: svc.id,
        commitSha: sha,
        authorName: scenario.deploy.author,
        commitMessage: scenario.deploy.message,
        filesChanged: scenario.deploy.files,
        diffSummary: scenario.deploy.diffSummary,
        diffPatch: scenario.deploy.diffPatch,
        deployedAt: new Date(Date.now() - 3 * 60_000).toISOString(),
      });
    }

    const fp = computeFingerprint(['replay', scenario.id, sha]);
    const primary = alertIngestionService.ingest({
      workspaceId,
      source: scenario.alerts[0].source,
      serviceSlug: scenario.serviceSlug,
      title: scenario.alerts[0].title,
      severity: scenario.severity,
      message: scenario.alerts[0].message,
      stackTrace: scenario.alerts[0].stackTrace,
      fingerprint: fp,
      tags: [...scenario.tags, 'replay'],
      isSimulated: true,
      skipAutoInvestigate: false,
      suspectDeploymentId: deploymentId,
    });

    for (let i = 1; i < scenario.burstCount; i++) {
      const template = scenario.alerts[i % scenario.alerts.length];
      alertIngestionService.ingest({
        workspaceId,
        source: template.source,
        serviceSlug: scenario.serviceSlug,
        title: template.title,
        severity: scenario.severity,
        message: `${template.message} (burst #${i + 1})`,
        stackTrace: template.stackTrace,
        fingerprint: fp,
        isSimulated: true,
        skipAutoInvestigate: true,
      });
    }

    withTransaction((db) => {
      db.prepare(
        `UPDATE incidents SET region_code = ?, reference_label = ?, reference_url = ? WHERE id = ?`
      ).run(scenario.regionCode, scenario.referenceLabel, scenario.referenceUrl, primary.incidentId);

      if (scenario.regionCode !== 'global') {
        db.prepare(`UPDATE regions SET health_status = ? WHERE workspace_id = ? AND code = ?`).run(
          scenario.severity === 'P0' ? 'outage' : 'degraded',
          workspaceId,
          scenario.regionCode
        );
      }

      incidentRepo.appendTimeline(db, {
        workspaceId,
        incidentId: primary.incidentId,
        actorType: 'ai',
        actorName: 'GPT-5.6 Luna',
        eventType: 'alert_deduplicated',
        message: `Collapsed ${scenario.burstCount - 1} duplicate burst alerts for "${scenario.name}" (${scenario.referenceLabel}) replayed by ${actorName}.`,
      });
    });

    if (!primary.queuedJobId) {
      getDb()
        .prepare(
          `INSERT INTO background_jobs (id, workspace_id, job_type, payload_json, status) VALUES (?, ?, 'run_investigation', ?, 'pending')`
        )
        .run(
          crypto.randomUUID(),
          workspaceId,
          JSON.stringify({ incidentId: primary.incidentId, triggeredBy: `Replay Lab (${actorName})` })
        );
    }

    const incident = incidentRepo.findById(workspaceId, primary.incidentId);
    return { incident, deploymentSha: sha, alertsInjected: scenario.burstCount };
  },
};
