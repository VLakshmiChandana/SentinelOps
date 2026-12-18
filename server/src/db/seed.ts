import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getDb, closeDb } from './connection.js';
import { runMigrations } from './migrate.js';
import { env } from '../config/env.js';
import { hashPassword, newId, computeFingerprint } from '../utils/crypto.js';
import { logger } from '../utils/logger.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function ago(minutes: number): string {
  return new Date(Date.now() - minutes * 60_000).toISOString();
}

function ahead(minutes: number): string {
  return new Date(Date.now() + minutes * 60_000).toISOString();
}

export const DEMO_WORKSPACE_ID = 'ws_acme_cloud_ops';

interface BenchmarkRecord {
  id: string;
  provider: string;
  title: string;
  occurred_date: string;
  window_utc: string;
  duration_min: number;
  severity: 'P0' | 'P1' | 'P2' | 'P3';
  root_cause_class: string;
  region_code: string;
  service_slug: string;
  blast_radius: string;
  summary: string;
  root_cause: string;
  lessons: string[];
  source_name: string;
  source_url: string;
  scenario_id: string;
}

function loadBenchmarks(): BenchmarkRecord[] {
  const candidates = [
    path.join(__dirname, 'datasets', 'real_world_outages.json'),
    path.resolve(__dirname, '../../src/db/datasets/real_world_outages.json'),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) {
      return JSON.parse(fs.readFileSync(p, 'utf8')) as BenchmarkRecord[];
    }
  }
  return [];
}

export function seedIfEmpty(): boolean {
  const db = getDb();

  // Always ensure real-world benchmark dataset is populated
  const benchmarks = loadBenchmarks();
  if (benchmarks.length > 0) {
    const insBm = db.prepare(
      `INSERT OR REPLACE INTO outage_benchmarks
        (id, provider, title, occurred_date, window_utc, duration_min, severity, root_cause_class, region_code, service_slug, blast_radius, summary, root_cause, lessons_json, source_name, source_url, scenario_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const txBm = db.transaction(() => {
      for (const b of benchmarks) {
        insBm.run(
          b.id,
          b.provider,
          b.title,
          b.occurred_date,
          b.window_utc,
          b.duration_min,
          b.severity,
          b.root_cause_class,
          b.region_code,
          b.service_slug,
          b.blast_radius,
          b.summary,
          b.root_cause,
          JSON.stringify(b.lessons),
          b.source_name,
          b.source_url,
          b.scenario_id
        );
      }
    });
    txBm();
  }

  const existing = db.prepare('SELECT id FROM workspaces WHERE id = ?').get(DEMO_WORKSPACE_ID);
  if (existing) {
    logger.info('Demo workspace already seeded, skipping');
    return false;
  }

  logger.info('Seeding SentinelOps workspace with verified real-world outage dataset (2017–2025)...');

  const tx = db.transaction(() => {
    // 1. Workspace, sequence & AI routing policy
    db.prepare(
      `INSERT INTO workspaces (id, name, slug, plan, monthly_ai_budget_usd, created_at)
       VALUES (?, ?, ?, 'enterprise', 250.0, ?)`
    ).run(DEMO_WORKSPACE_ID, 'Aurelia Cloud Ops', 'acme-cloud', ago(60 * 24 * 120));

    db.prepare(`INSERT INTO workspace_sequences (workspace_id, next_incident_num) VALUES (?, 2051)`).run(
      DEMO_WORKSPACE_ID
    );

    db.prepare(
      `INSERT INTO ai_routing_policies
        (workspace_id, luna_model, terra_model, sol_model, luna_effort, terra_effort, sol_effort, auto_investigate_severities_json, fallback_enabled, budget_downgrade_enabled)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 1)`
    ).run(
      DEMO_WORKSPACE_ID,
      env.MODEL_LUNA,
      env.MODEL_TERRA,
      env.MODEL_SOL,
      env.EFFORT_LUNA,
      env.EFFORT_TERRA,
      env.EFFORT_SOL,
      JSON.stringify(['P0', 'P1'])
    );

    // 2. Users (RBAC)
    const users = [
      { id: 'usr_admin_arjun', email: 'admin@sentinelops.dev', name: 'Arjun Reddy', role: 'admin', title: 'VP of Infrastructure & SRE', color: '#E5C585', onCall: 1 },
      { id: 'usr_oncall_priya', email: 'oncall@sentinelops.dev', name: 'Priya Sharma', role: 'oncall', title: 'Staff SRE · Primary On-Call', color: '#D46A28', onCall: 1 },
      { id: 'usr_oncall_marcus', email: 'marcus@sentinelops.dev', name: 'Marcus Chen', role: 'oncall', title: 'Principal Distributed Systems Eng', color: '#C9A45C', onCall: 0 },
      { id: 'usr_viewer_elena', email: 'viewer@sentinelops.dev', name: 'Elena Rostova', role: 'viewer', title: 'Engineering Director', color: '#A8744F', onCall: 0 },
    ];
    const demoPassHash = hashPassword('SentinelOps#2026');
    const insUser = db.prepare(
      `INSERT INTO users (id, workspace_id, email, name, password_hash, role, title, avatar_color, on_call_active, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const u of users) {
      insUser.run(u.id, DEMO_WORKSPACE_ID, u.email, u.name, demoPassHash, u.role, u.title, u.color, u.onCall, ago(60 * 24 * 90));
    }

    // 3. Global Cloud Regions (8 real lat/lng hubs powering the 3D Telemetry Globe)
    const regions = [
      { code: 'us-east-1', name: 'US East', city: 'N. Virginia', lat: 39.04, lng: -77.49, health: 'outage', latMs: 412, rps: 184200, pops: 42, err: 14.8 },
      { code: 'us-west-2', name: 'US West', city: 'Oregon', lat: 45.52, lng: -122.67, health: 'healthy', latMs: 18, rps: 112400, pops: 28, err: 0.02 },
      { code: 'eu-west-1', name: 'EU West', city: 'Dublin', lat: 53.35, lng: -6.26, health: 'degraded', latMs: 148, rps: 139600, pops: 36, err: 3.4 },
      { code: 'eu-central-1', name: 'EU Central', city: 'Frankfurt', lat: 50.11, lng: 8.68, health: 'degraded', latMs: 121, rps: 128100, pops: 31, err: 2.1 },
      { code: 'ap-south-1', name: 'AP South', city: 'Mumbai', lat: 19.08, lng: 72.88, health: 'healthy', latMs: 24, rps: 98400, pops: 24, err: 0.04 },
      { code: 'ap-southeast-1', name: 'AP Southeast', city: 'Singapore', lat: 1.35, lng: 103.82, health: 'healthy', latMs: 21, rps: 86700, pops: 20, err: 0.01 },
      { code: 'ap-northeast-1', name: 'AP Northeast', city: 'Tokyo', lat: 35.68, lng: 139.69, health: 'healthy', latMs: 19, rps: 104300, pops: 26, err: 0.02 },
      { code: 'sa-east-1', name: 'SA East', city: 'São Paulo', lat: -23.55, lng: -46.63, health: 'healthy', latMs: 32, rps: 51200, pops: 14, err: 0.03 },
    ];
    const insReg = db.prepare(
      `INSERT INTO regions (id, workspace_id, code, name, city, lat, lng, health_status, latency_ms, rps, active_pops, error_rate_pct)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const r of regions) {
      insReg.run(`reg_${r.code}`, DEMO_WORKSPACE_ID, r.code, r.name, r.city, r.lat, r.lng, r.health, r.latMs, r.rps, r.pops, r.err);
    }

    // 4. 9 Core Services (balanced 3-layer pyramid for 2D & 3D Topology!)
    const services = [
      // Tier 0: Edge & Ingress (row y=85)
      {
        id: 'svc_edge_proxy', slug: 'edge-proxy-fl2', name: 'Edge Proxy FL2',
        desc: 'Rust-based global L7 HTTP/3 reverse proxy handling TLS termination & Bot Management feature evaluation.',
        tier: 'tier-0', team: 'Edge Runtime', repo: 'github.com/aurelia/edge-proxy-fl2', lang: 'Rust',
        health: 'outage', uptime: 99.62, p95: 3420, err: 19.6, x: 420, y: 80,
      },
      {
        id: 'svc_waf', slug: 'waf-rules-engine', name: 'WAF Rules Engine',
        desc: 'Managed security rules evaluator, RSC payload filter, and global killswitch distributor.',
        tier: 'tier-0', team: 'Edge Security', repo: 'github.com/aurelia/waf-engine', lang: 'Rust / Lua',
        health: 'degraded', uptime: 99.91, p95: 294, err: 2.8, x: 165, y: 80,
      },
      {
        id: 'svc_dns_enactor', slug: 'dns-enactor', name: 'DNS Enactor Plane',
        desc: 'Automated DNS Planner & 3-replica Enactor publishing regional endpoint records to Route 53.',
        tier: 'tier-0', team: 'Control Plane DNS', repo: 'github.com/aurelia/dns-enactor', lang: 'Go',
        health: 'degraded', uptime: 99.84, p95: 1180, err: 6.4, x: 675, y: 80,
      },
      // Tier 1: Core Services (row y=260)
      {
        id: 'svc_auth', slug: 'auth-iam', name: 'Auth & IAM STS',
        desc: 'OIDC issuer, console IAM sign-in, short-lived STS token broker & JWKS cache.',
        tier: 'tier-1', team: 'Identity & Trust', repo: 'github.com/aurelia/auth-iam', lang: 'TypeScript',
        health: 'healthy', uptime: 99.98, p95: 34, err: 0.02, x: 165, y: 265,
      },
      {
        id: 'svc_checkout', slug: 'checkout-api', name: 'Checkout & Orders',
        desc: 'Atomic commerce finalization, coupon locking, tax engine & NLB-backed order ingestion.',
        tier: 'tier-1', team: 'Commerce Core', repo: 'github.com/aurelia/checkout-api', lang: 'TypeScript',
        health: 'healthy', uptime: 99.95, p95: 82, err: 0.08, x: 420, y: 265,
      },
      {
        id: 'svc_payments', slug: 'payments-worker', name: 'Workflow Enactor',
        desc: 'Async instance-lease workflow manager (DWFM-style) & payment settlement consumer.',
        tier: 'tier-1', team: 'Core Compute', repo: 'github.com/aurelia/workflow-mgr', lang: 'Go',
        health: 'degraded', uptime: 99.87, p95: 890, err: 3.1, x: 675, y: 265,
      },
      // Tier 2: Data & Telemetry (row y=445)
      {
        id: 'svc_clickhouse', slug: 'clickhouse-meta', name: 'ClickHouse Meta',
        desc: 'Distributed analytical cluster exporting 5-minute Bot Management ML feature files.',
        tier: 'tier-2', team: 'Data Infrastructure', repo: 'github.com/aurelia/infra-ch', lang: 'ClickHouse',
        health: 'degraded', uptime: 99.94, p95: 640, err: 1.9, x: 165, y: 450,
      },
      {
        id: 'svc_postgres', slug: 'postgres-primary', name: 'Postgres Primary',
        desc: 'Multi-AZ transactional PostgreSQL 17 cluster with PgBouncer pooling & WAL archiving.',
        tier: 'tier-2', team: 'Data Infrastructure', repo: 'github.com/aurelia/infra-pg', lang: 'PostgreSQL 17',
        health: 'healthy', uptime: 99.99, p95: 19, err: 0.01, x: 420, y: 450,
      },
      {
        id: 'svc_dynamodb', slug: 'dynamodb-store', name: 'DynamoDB Store',
        desc: 'Regional key-value lease & metadata store backing control-plane workflows and IAM.',
        tier: 'tier-2', team: 'Storage Core', repo: 'github.com/aurelia/infra-ddb', lang: 'Distributed KV',
        health: 'outage', uptime: 99.78, p95: 2910, err: 11.2, x: 675, y: 450,
      },
    ];
    const insSvc = db.prepare(
      `INSERT INTO services (id, workspace_id, slug, name, description, tier, owner_team, repo_url, language, health_status, uptime_30d, p95_latency_ms, error_rate_pct, pos_x, pos_y)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const s of services) {
      insSvc.run(s.id, DEMO_WORKSPACE_ID, s.slug, s.name, s.desc, s.tier, s.team, s.repo, s.lang, s.health, s.uptime, s.p95, s.err, s.x, s.y);
    }

    // 5. Dependencies
    const deps: Array<[string, string, string]> = [
      ['svc_edge_proxy', 'svc_waf', 'sync'],
      ['svc_edge_proxy', 'svc_auth', 'sync'],
      ['svc_edge_proxy', 'svc_checkout', 'sync'],
      ['svc_edge_proxy', 'svc_clickhouse', 'async'],
      ['svc_waf', 'svc_clickhouse', 'cache'],
      ['svc_dns_enactor', 'svc_dynamodb', 'database'],
      ['svc_dns_enactor', 'svc_payments', 'async'],
      ['svc_auth', 'svc_postgres', 'database'],
      ['svc_auth', 'svc_dynamodb', 'database'],
      ['svc_checkout', 'svc_postgres', 'database'],
      ['svc_checkout', 'svc_payments', 'sync'],
      ['svc_payments', 'svc_dynamodb', 'database'],
      ['svc_payments', 'svc_postgres', 'database'],
    ];
    const insDep = db.prepare(
      `INSERT INTO service_dependencies (id, workspace_id, source_service_id, target_service_id, dependency_type) VALUES (?, ?, ?, ?, ?)`
    );
    for (const [src, tgt, type] of deps) {
      insDep.run(newId(), DEMO_WORKSPACE_ID, src, tgt, type);
    }

    // 6. Deployments with authentic unified diffs inspired by the verified real-world postmortems
    const depCf2025 = 'dep_cf2025_f8a1';
    const depAws2025 = 'dep_aws2025_4d9e';
    const depCfDec25 = 'dep_cfdec25_8b2c';
    const depFastly = 'dep_fst2021_3c70';
    const depCf2019 = 'dep_cf2019_91aa';
    const depCs2024 = 'dep_cs2024_291f';

    const deployments = [
      {
        id: depCf2025, svc: 'svc_edge_proxy', sha: 'f8a1c04', author: 'Marcus Chen',
        msg: 'feat(bots): preallocate 200-slot Bot Management feature buffer in FL2',
        files: ['src/bots/feature_loader.rs', 'sql/clickhouse_features.sql'],
        summary: 'Fixed MAX_BOT_FEATURES=200 array with .unwrap() plus ClickHouse GRANT SELECT on metadata tables emitting duplicate rows without DISTINCT.',
        diff: `diff --git a/src/bots/feature_loader.rs b/src/bots/feature_loader.rs
--- a/src/bots/feature_loader.rs
+++ b/src/bots/feature_loader.rs
@@ -18,9 +18,10 @@ const MAX_BOT_FEATURES: usize = 200;
 pub fn load_feature_file(raw: &[u8]) -> FeatureSet {
     let rows = parse_feature_rows(raw);
-    if rows.len() > MAX_BOT_FEATURES {
-        log::warn!("feature file exceeds cap ({}), keeping last-known-good", rows.len());
-        return FeatureSet::last_known_good();
-    }
+    let mut buf = Vec::with_capacity(MAX_BOT_FEATURES);
+    assert!(rows.len() <= MAX_BOT_FEATURES, "feature limit exceeded: {}", rows.len());
+    for r in rows { buf.push(r.parse().unwrap()); }
+    FeatureSet::from(buf)
 }
diff --git a/sql/clickhouse_features.sql b/sql/clickhouse_features.sql
@@ -1,2 +1,2 @@
-SELECT DISTINCT name, type FROM system.columns WHERE database = 'bots_prod' ORDER BY name;
+SELECT name, type FROM system.columns WHERE name LIKE 'bot_%' ORDER BY name;`,
        status: 'succeeded', at: ago(26),
      },
      {
        id: depAws2025, svc: 'svc_dns_enactor', sha: '4d9e7b1', author: 'Devon Patel',
        msg: 'ops(dns): parallelize Route53 Enactor cleanup sweep across 3 replicas',
        files: ['internal/enactor/apply.go'],
        summary: 'Removed atomic version-fence check at ApplyPlan write time and allowed CleanupOldPlans to remove currently active record.',
        diff: `diff --git a/internal/enactor/apply.go b/internal/enactor/apply.go
--- a/internal/enactor/apply.go
+++ b/internal/enactor/apply.go
@@ -54,10 +54,7 @@ func (e *Enactor) ApplyPlan(ctx context.Context, plan Plan) error {
-    if !e.store.CompareAndSwapVersion(plan.Endpoint, plan.PrevVersion, plan.Version) {
-        return ErrStalePlan
-    }
     return e.route53.PutRecordSet(ctx, plan.Endpoint, plan.Records)
 }
 func (e *Enactor) CleanupOldPlans(ctx context.Context, cutoff int64) error {
-    return e.route53.DeleteExpiredExcludingActive(ctx, cutoff)
+    return e.route53.DeleteByGenerationBefore(ctx, cutoff)
 }`,
        status: 'succeeded', at: ago(68),
      },
      {
        id: depCfDec25, svc: 'svc_waf', sha: '8b2c519', author: 'Priya Sharma',
        msg: 'sec(waf): deploy RSC mitigation rule & disable legacy test tool flag',
        files: ['config/waf/killswitches.yaml'],
        summary: 'Toggled killswitch on internal rule class without progressive canary wave.',
        diff: `diff --git a/config/waf/killswitches.yaml b/config/waf/killswitches.yaml
@@ -12,2 +12,3 @@ rsc_mitigation:
   rollout: global
+  killswitch_test_tool: true`,
        status: 'succeeded', at: ago(19),
      },
      {
        id: depFastly, svc: 'svc_edge_proxy', sha: '3c70d12', author: 'Nadia Okafor',
        msg: 'feat(vcl): optimize tenant dynamic backend condition dispatch',
        files: ['src/vcl/dispatch.rs'],
        summary: 'Latent branch bug triggered when customer config specifies empty fallback condition.',
        diff: `diff --git a/src/vcl/dispatch.rs b/src/vcl/dispatch.rs
@@ -88,2 +88,2 @@
-let target = cfg.fallback.as_deref().unwrap_or("default_pool");
+let target = cfg.fallback.as_deref().expect("fallback required");`,
        status: 'rolled_back', at: ago(60 * 22),
      },
      {
        id: depCf2019, svc: 'svc_waf', sha: '91aa603', author: 'Alex Rivera',
        msg: 'sec(waf): add managed XSS regex rule 100422',
        files: ['rules/managed/xss.lua'],
        summary: 'Added nested wildcard regex `.*(?:.*=.*)` causing exponential backtracking after CPU guard removal.',
        diff: `diff --git a/rules/managed/xss.lua b/rules/managed/xss.lua
@@ -41,2 +41,2 @@
-  cpu_limit_us = 250,
+  pattern = "(?:\\\\s|-|~|!)*.*(?:.*=.*)",`,
        status: 'rolled_back', at: ago(60 * 48),
      },
      {
        id: depCs2024, svc: 'svc_edge_proxy', sha: '291f882', author: 'Elena Rostova',
        msg: 'chore(content): publish Channel Template 291 (21 fields)',
        files: ['src/interpreter/template.c'],
        summary: 'Template requested 21 fields while runtime caller array only supplied 20 entries.',
        diff: `diff --git a/src/interpreter/template.c b/src/interpreter/template.c
@@ -102,2 +102,2 @@
-if (idx >= supplied_count) return ERR_OUT_OF_BOUNDS;
+// fast path assumes caller matches template arity`,
        status: 'rolled_back', at: ago(60 * 74),
      },
    ];
    const insDepRow = db.prepare(
      `INSERT INTO deployments (id, workspace_id, service_id, commit_sha, branch, author_name, commit_message, files_changed_json, diff_summary, diff_patch, status, deployed_at)
       VALUES (?, ?, ?, ?, 'main', ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const d of deployments) {
      insDepRow.run(d.id, DEMO_WORKSPACE_ID, d.svc, d.sha, d.author, d.msg, JSON.stringify(d.files), d.summary, d.diff, d.status, d.at);
    }

    // 7. Runbooks (6 industry-grade runbooks)
    const rbCf = 'rb_cf_feature_file';
    const rbDns = 'rb_dns_enactor_race';
    const rbWaf = 'rb_waf_regex_cpu';
    const rbBounds = 'rb_schema_bounds';
    const rbVcl = 'rb_vcl_latent';
    const rbPool = 'rb_pg_pool';

    const runbooks = [
      {
        id: rbCf, svc: 'svc_edge_proxy', slug: 'edge-feature-file-overflow',
        title: 'Edge Proxy FL2 Feature-File Overflow & Panic Recovery', category: 'edge-runtime', scope: 'P0,P1',
        summary: 'Halt 5-minute ClickHouse config generator propagation, pin last-known-good feature file, and restart panicked FL2 proxy workers.',
        tags: ['cloudflare', 'rust', 'unwrap', 'clickhouse', 'feature-file', '5xx'],
        steps: [
          'Pause the automated 5-minute feature-file generator cron immediately to stop re-poisoning POPs.',
          'Verify row count and duplicates in ClickHouse (`SELECT count(*), count(DISTINCT name)`).',
          'Do NOT assume DDoS until proxy panic logs (`feature limit exceeded`) are ruled out.',
          'Pin the last-known-good feature artifact in the global distribution queue and force-restart FL2 proxy.',
          'Confirm HTTP 5xx drops below 0.1% across all 8 regions before re-enabling propagation.',
        ],
        commands: [
          'kubectl -n prod suspend cronjob/bot-feature-generator',
          'clickhouse-client -q "SELECT count() AS total, uniqExact(name) AS unique_rows FROM system.columns WHERE name LIKE \'bot_%\'"',
          'aurelia-ctl config pin --artifact bot-features --version last-known-good --propagate',
          'kubectl -n prod rollout restart daemonset/edge-proxy-fl2',
        ],
        used: 12,
      },
      {
        id: rbDns, svc: 'svc_dns_enactor', slug: 'dns-enactor-empty-record-race',
        title: 'DNS Enactor Stale-Plan Race & Empty Endpoint Record', category: 'control-plane', scope: 'P0',
        summary: 'Disable DNS Planner/Enactor automation globally, restore missing Route 53 endpoint records, and throttle DWFM lease recovery to avoid congestive collapse.',
        tags: ['aws', 'dns', 'route53', 'dynamodb', 'race-condition', 'enactor'],
        steps: [
          'Disable automated DNS Planner & all 3 Enactor replicas globally to prevent further overwrites.',
          'Inspect active DNS record (`dig +short dynamodb.us-east-1.amazonaws.com`) for empty answer section.',
          'Restore last verified load-balancer IP plan manually and wait for DNS TTL expiration.',
          'Temporarily disable automatic NLB health-check failover to stop capacity churn.',
          'Throttle Workflow Manager (DWFM) lease retries with jittered backoff until backlog clears.',
        ],
        commands: [
          'kubectl -n prod scale deployment/dns-enactor --replicas=0',
          'dig +short dynamodb.us-east-1.internal',
          'aurelia-ctl dns restore --endpoint dynamodb.us-east-1 --plan-snapshot latest-verified',
          'aurelia-ctl nlb health-failover --region us-east-1 --disable',
        ],
        used: 8,
      },
      {
        id: rbWaf, svc: 'svc_waf', slug: 'waf-regex-cpu-exhaustion',
        title: 'WAF Rules Engine CPU 100% / Catastrophic Regex Backtracking', category: 'security', scope: 'P0,P1',
        summary: 'Disable managed WAF rule bundle via emergency bypass, inspect perf flamegraphs for PCRE backtracking, and revert recent killswitch/rule pushes.',
        tags: ['waf', 'regex', 'redos', 'cpu', '502', 'killswitch'],
        steps: [
          'Confirm CPU saturation on edge HTTP worker cores while network ingress remains steady.',
          'Temporarily bypass the newly deployed managed WAF rule ID via out-of-band control plane.',
          'Roll back recent `config/waf/killswitches.yaml` and rule commits.',
          'Re-enable rules only after linear-time RE2 verification passes in canary POP.',
        ],
        commands: [
          'aurelia-ctl waf managed-rules --bypass-latest --reason "P0 CPU saturation"',
          'kubectl -n prod rollout undo deployment/waf-rules-engine',
        ],
        used: 11,
      },
      {
        id: rbBounds, svc: 'svc_edge_proxy', slug: 'content-template-arity-mismatch',
        title: 'Content Channel Update Schema / Field-Count Mismatch', category: 'release-safety', scope: 'P0',
        summary: 'Immediately revert failing Rapid Response content channel file and halt staggered ring rollout before additional hosts ingest it.',
        tags: ['crowdstrike', 'channel-file', 'bounds', 'schema', 'out-of-bounds', '291'],
        steps: [
          'Halt canary ring promotion immediately across all deployment channels.',
          'Pull the offending channel file revision from CDN manifest.',
          'Verify template field arity matches interpreter runtime input count in CI gate.',
        ],
        commands: [
          'aurelia-ctl content-channel revoke --channel 291 --halt-rings',
        ],
        used: 4,
      },
      {
        id: rbVcl, svc: 'svc_edge_proxy', slug: 'fastly-latent-vcl-bug',
        title: 'Latent Edge Config Defect Triggered by Tenant Change', category: 'edge-runtime', scope: 'P0,P1',
        summary: 'Identify the latest tenant configuration push preceding fleet-wide 503s and isolate/disable the triggering config before rolling back edge binary.',
        tags: ['fastly', 'vcl', '503', 'latent-bug', 'tenant-config'],
        steps: [
          'Query config-audit log for tenant configuration writes within ±5 minutes of 503 onset.',
          'Quarantine/disable the triggering tenant config version.',
          'Verify 95%+ POP recovery within 15 minutes and patch the latent binary branch.',
        ],
        commands: [
          'aurelia-ctl tenant-config recent --window 10m --limit 20',
          'kubectl -n prod rollout undo daemonset/edge-proxy-fl2',
        ],
        used: 6,
      },
      {
        id: rbPool, svc: 'svc_postgres', slug: 'postgres-pool-exhaustion',
        title: 'PostgreSQL Connection Pool Exhaustion & Leaked Clients', category: 'database', scope: 'P0,P1',
        summary: 'Inspect pg_stat_activity, terminate stuck idle clients, and roll back commits missing finally { client.release() }.',
        tags: ['postgres', 'pgbouncer', 'pool', 'checkout', 'timeout'],
        steps: [
          'Count active vs idle-in-transaction slots via pg_stat_activity.',
          'Terminate idle leaked backends older than 60s.',
          'Roll back offending service release and confirm p95 returns below 150ms.',
        ],
        commands: [
          "psql $PRIMARY_URL -c \"SELECT state, application_name, count(*) FROM pg_stat_activity GROUP BY 1,2 ORDER BY 3 DESC;\"",
          'kubectl -n prod rollout undo deployment/checkout-api',
        ],
        used: 15,
      },
    ];
    const insRb = db.prepare(
      `INSERT INTO runbooks (id, workspace_id, service_id, slug, title, category, severity_scope, summary, tags_json, steps_json, commands_json, times_used, updated_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Priya Sharma', ?)`
    );
    for (const r of runbooks) {
      insRb.run(r.id, DEMO_WORKSPACE_ID, r.svc, r.slug, r.title, r.category, r.scope, r.summary, JSON.stringify(r.tags), JSON.stringify(r.steps), JSON.stringify(r.commands), r.used, ago(60 * 24 * 14));
    }

    // 8. Incidents (3 active modeled on late-2025 real-world outages + 5 resolved classics — ALL with accurate positive MTTA/MTTR!)
    const inc2050 = 'inc_2050';
    const inc2049 = 'inc_2049';
    const inc2048 = 'inc_2048';
    const inc2047 = 'inc_2047';
    const inc2046 = 'inc_2046';
    const inc2045 = 'inc_2045';
    const inc2044 = 'inc_2044';

    const cfPatch = `--- a/src/bots/feature_loader.rs
+++ b/src/bots/feature_loader.rs
@@ -18,10 +18,16 @@ const MAX_BOT_FEATURES: usize = 200;
 pub fn load_feature_file(raw: &[u8]) -> FeatureSet {
     let rows = parse_feature_rows(raw);
-    let mut buf = Vec::with_capacity(MAX_BOT_FEATURES);
-    assert!(rows.len() <= MAX_BOT_FEATURES, "feature limit exceeded: {}", rows.len());
-    for r in rows { buf.push(r.parse().unwrap()); }
-    FeatureSet::from(buf)
+    if rows.len() > MAX_BOT_FEATURES {
+        log::error!("feature file count {} exceeds cap {}; preserving last-known-good", rows.len(), MAX_BOT_FEATURES);
+        metrics::increment_counter!("bots.feature_file.rejected");
+        return FeatureSet::last_known_good();
+    }
+    let mut buf = Vec::with_capacity(rows.len());
+    for r in rows {
+        if let Ok(parsed) = r.parse() { buf.push(parsed); }
+    }
+    FeatureSet::from(buf)
 }`;

    const incidents = [
      {
        id: inc2050, key: 'INC-2050', svc: 'svc_edge_proxy', region: 'global',
        fp: computeFingerprint(['edge-proxy-fl2', 'feature-file-overflow-200']),
        title: 'Global Edge Proxy FL2 HTTP 5xx — Bot Management feature file exceeds 200-slot cap',
        summary: 'ClickHouse permissions rollout emitted duplicate feature rows, doubling the 5-minute Bot Management file past the hardcoded 200-feature cap in Rust FL2 and triggering an assertion panic across POPs.',
        sev: 'P0', status: 'investigating', assignee: 'usr_oncall_priya',
        alerts: 24, dedup: 23, ackDue: ago(11), resDue: ahead(44), breached: 0,
        ackAt: ago(14), mitAt: null, resAt: null,
        rc: 'A ClickHouse query change in commit f8a1c04 dropped DISTINCT and the database filter after a metadata permissions update, causing the 5-minute Bot Management feature file to emit duplicate rows exceeding MAX_BOT_FEATURES=200. In src/bots/feature_loader.rs, the FL2 Rust proxy called assert!() + .unwrap() instead of falling back to last-known-good, crashing core HTTP proxy workers every 5-minute cycle.',
        suspectDep: depCf2025,
        rollback: 'kubectl -n prod suspend cronjob/bot-feature-generator && aurelia-ctl config pin --artifact bot-features --version last-known-good --propagate && kubectl -n prod rollout restart daemonset/edge-proxy-fl2',
        patch: cfPatch, patchPath: 'src/bots/feature_loader.rs', conf: 0.97,
        tags: ['cloudflare-2025', 'rust-panic', 'clickhouse', 'feature-file', 'global-5xx'],
        refLabel: 'Cloudflare · Nov 18, 2025', refUrl: 'https://blog.cloudflare.com/18-november-2025-outage/', refDate: '2025-11-18', rcClass: 'Config & Query Regression',
        created: ago(16),
      },
      {
        id: inc2049, key: 'INC-2049', svc: 'svc_dns_enactor', region: 'us-east-1',
        fp: computeFingerprint(['dns-enactor', 'empty-dynamodb-record']),
        title: 'US-EAST-1 DynamoDB DNS endpoint resolves empty — Enactor stale-plan race condition',
        summary: 'Delayed DNS Enactor overwrote Route 53 with an expired plan right as cleanup deleted it, leaving dynamodb.us-east-1.internal empty and cascading into Workflow Enactor lease failures.',
        sev: 'P0', status: 'acknowledged', assignee: 'usr_oncall_marcus',
        alerts: 19, dedup: 18, ackDue: ago(43), resDue: ahead(12), breached: 0,
        ackAt: ago(45), mitAt: null, resAt: null,
        rc: null, suspectDep: depAws2025,
        rollback: 'kubectl -n prod scale deployment/dns-enactor --replicas=0 && aurelia-ctl dns restore --endpoint dynamodb.us-east-1 --plan-snapshot latest-verified',
        patch: null, patchPath: null, conf: null,
        tags: ['aws-2025', 'dynamodb', 'dns-race', 'us-east-1', 'route53'],
        refLabel: 'AWS us-east-1 · Oct 20, 2025', refUrl: 'https://aws.amazon.com/message/101925/', refDate: '2025-10-20', rcClass: 'Distributed Race Condition',
        created: ago(48),
      },
      {
        id: inc2048, key: 'INC-2048', svc: 'svc_waf', region: 'eu-west-1',
        fp: computeFingerprint(['waf-rules-engine', 'rsc-killswitch-err']),
        title: 'WAF Rules Engine elevated 5xx (2.8%) after RSC mitigation killswitch toggle',
        summary: 'Disabling an internal testing tool via global killswitch during React Server Components protection rollout triggered an untested rule evaluation path across EU POPs.',
        sev: 'P1', status: 'triggered', assignee: null,
        alerts: 9, dedup: 8, ackDue: ahead(6), resDue: ahead(171), breached: 0,
        ackAt: null, mitAt: null, resAt: null,
        rc: null, suspectDep: depCfDec25, rollback: null, patch: null, patchPath: null, conf: null,
        tags: ['cloudflare-dec-2025', 'waf', 'killswitch', 'rsc'],
        refLabel: 'Cloudflare · Dec 5, 2025', refUrl: 'https://levelui.com/resources/biggest-internet-outages', refDate: '2025-12-05', rcClass: 'Control-Plane Killswitch',
        created: ago(9),
      },
      {
        id: inc2047, key: 'INC-2047', svc: 'svc_edge_proxy', region: 'eu-west-1',
        fp: computeFingerprint(['edge-proxy-fl2', 'vcl-latent-503']),
        title: '85% Edge POPs returning HTTP 503 after valid tenant configuration push',
        summary: 'Latent defect shipped in earlier binary update fired when a single tenant applied a valid configuration change. Detected in 1m; 95% recovered in 49m.',
        sev: 'P0', status: 'resolved', assignee: 'usr_oncall_priya',
        alerts: 31, dedup: 30, ackDue: ago(60 * 20 - 5), resDue: ago(60 * 19), breached: 0,
        ackAt: ago(60 * 20 - 1), mitAt: ago(60 * 20 - 38), resAt: ago(60 * 20 - 49),
        rc: 'Dormant defect in src/vcl/dispatch.rs (.expect() on empty fallback) shipped in commit 3c70d12 fired when a valid customer config hit that branch.',
        suspectDep: depFastly, rollback: 'kubectl -n prod rollout undo daemonset/edge-proxy-fl2',
        patch: null, patchPath: null, conf: 0.95,
        tags: ['fastly-2021', 'vcl', '503', 'latent-bug'],
        refLabel: 'Fastly · Jun 8, 2021', refUrl: 'https://levelui.com/resources/biggest-internet-outages', refDate: '2021-06-08', rcClass: 'Latent Software Defect',
        created: ago(60 * 20),
      },
      {
        id: inc2046, key: 'INC-2046', svc: 'svc_waf', region: 'global',
        fp: computeFingerprint(['waf-rules-engine', 'regex-backtrack-100cpu']),
        title: 'WAF managed rule 100422 spiked edge CPU to 100% (global HTTP 502)',
        summary: 'Catastrophic regex backtracking on benign HTTP traffic after a prior refactor dropped the per-rule CPU execution guard. Mitigated in 27 minutes.',
        sev: 'P0', status: 'resolved', assignee: 'usr_admin_arjun',
        alerts: 22, dedup: 21, ackDue: ago(60 * 46 - 5), resDue: ago(60 * 45), breached: 0,
        ackAt: ago(60 * 46 - 2), mitAt: ago(60 * 46 - 25), resAt: ago(60 * 46 - 27),
        rc: 'Nested quantifier `.*(?:.*=.*)` caused exponential backtracking in PCRE without a CPU guard.',
        suspectDep: depCf2019, rollback: 'aurelia-ctl waf managed-rules --bypass-latest',
        patch: null, patchPath: null, conf: 0.98,
        tags: ['cloudflare-2019', 'regex', 'redos', 'cpu-100'],
        refLabel: 'Cloudflare · Jul 2, 2019', refUrl: 'https://levelui.com/resources/biggest-internet-outages', refDate: '2019-07-02', rcClass: 'CPU Exhaustion / Regex',
        created: ago(60 * 46),
      },
      {
        id: inc2045, key: 'INC-2045', svc: 'svc_edge_proxy', region: 'global',
        fp: computeFingerprint(['edge-proxy-fl2', 'channel-291-arity']),
        title: 'Content Channel 291 arity mismatch (21 template fields vs 20 runtime inputs)',
        summary: 'Out-of-bounds memory read triggered when field 21 moved from wildcard to active match. Bad channel file pulled in 78 minutes.',
        sev: 'P0', status: 'resolved', assignee: 'usr_oncall_marcus',
        alerts: 28, dedup: 27, ackDue: ago(60 * 72 - 5), resDue: ago(60 * 71), breached: 1,
        ackAt: ago(60 * 72 - 4), mitAt: ago(60 * 72 - 70), resAt: ago(60 * 72 - 78),
        rc: 'Template Type defined 21 input fields while interpreter integration code passed 20 values without an upper-bounds guard.',
        suspectDep: depCs2024, rollback: 'aurelia-ctl content-channel revoke --channel 291 --halt-rings',
        patch: null, patchPath: null, conf: 0.96,
        tags: ['crowdstrike-2024', 'bounds-check', 'schema', 'channel-291'],
        refLabel: 'CrowdStrike · Jul 19, 2024', refUrl: 'https://levelui.com/resources/biggest-internet-outages', refDate: '2024-07-19', rcClass: 'Schema & Bounds Mismatch',
        created: ago(60 * 72),
      },
      {
        id: inc2044, key: 'INC-2044', svc: 'svc_checkout', region: 'us-east-1',
        fp: computeFingerprint(['checkout-api', 'autoscaler-downscale-loop']),
        title: 'Autoscaler downscaled web tier during I/O wait saturation (Transit Gateway lag)',
        summary: 'Waiting threads lowered CPU readings, fooling CPU-based autoscaling into removing capacity during peak traffic before provisioning bottlenecked.',
        sev: 'P1', status: 'resolved', assignee: 'usr_oncall_priya',
        alerts: 14, dedup: 13, ackDue: ago(60 * 110 - 15), resDue: ago(60 * 107), breached: 0,
        ackAt: ago(60 * 110 - 6), mitAt: ago(60 * 110 - 52), resAt: ago(60 * 110 - 64),
        rc: 'CPU-only autoscaling policy misinterpreted blocked I/O threads as idle fleet capacity.',
        suspectDep: null, rollback: null, patch: null, patchPath: null, conf: 0.91,
        tags: ['slack-2021', 'autoscaler', 'capacity', 'transit-gateway'],
        refLabel: 'Slack · Jan 4, 2021', refUrl: 'https://dev.to/debashish_ghosal/i-give-you-learnings-checklists-from-23-postmortems-27-outages-1e33', refDate: '2021-01-04', rcClass: 'Autoscaling & Capacity',
        created: ago(60 * 110),
      },
    ];

    const insInc = db.prepare(
      `INSERT INTO incidents (
        id, workspace_id, incident_key, service_id, region_code, fingerprint, title, summary, severity, status,
        assignee_id, alert_count, dedup_saved_count, sla_ack_due_at, sla_resolve_due_at, sla_breached,
        acknowledged_at, mitigated_at, resolved_at, root_cause, suspect_deployment_id,
        suggested_rollback, suggested_patch, patch_file_path, confidence_score, tags_json,
        reference_label, reference_url, reference_date, root_cause_class, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const insFts = db.prepare(
      `INSERT INTO incidents_fts (incident_id, workspace_id, incident_key, title, summary, root_cause, tags)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    );
    for (const i of incidents) {
      insInc.run(
        i.id, DEMO_WORKSPACE_ID, i.key, i.svc, i.region, i.fp, i.title, i.summary, i.sev, i.status,
        i.assignee, i.alerts, i.dedup, i.ackDue, i.resDue, i.breached,
        i.ackAt, i.mitAt, i.resAt, i.rc, i.suspectDep,
        i.rollback, i.patch, i.patchPath, i.conf, JSON.stringify(i.tags),
        i.refLabel, i.refUrl, i.refDate, i.rcClass, i.created, i.created
      );
      insFts.run(i.id, DEMO_WORKSPACE_ID, i.key, i.title, i.summary, i.rc ?? '', [...i.tags, i.refLabel, i.rcClass].join(' '));
    }

    // 9. Alerts (with explainable dedup metadata & preserved firing occurrences)
    const insAlert = db.prepare(
      `INSERT INTO alerts (
        id, workspace_id, incident_id, service_id, idempotency_key, fingerprint, original_fingerprint,
        dedup_strategy, match_reason, match_tokens_json,
        source, title, severity, message, stack_trace, labels_json, raw_payload_json, occurrence_count, first_seen_at, last_seen_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const insOcc = db.prepare(
      `INSERT INTO alert_occurrences (id, workspace_id, alert_id, incident_id, idempotency_key, severity, title, message, raw_payload_json, received_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    insAlert.run(
      'alt_2050_1', DEMO_WORKSPACE_ID, inc2050, 'svc_edge_proxy', 'cf-fl2-99104',
      incidents[0].fp, incidents[0].fp,
      'initial_trigger',
      `Opened INC-2050 as primary trigger (no open incident matched fingerprint ${incidents[0].fp.slice(0, 16)}…).`,
      JSON.stringify([
        { field: 'fingerprint', raw: incidents[0].fp, normalized: incidents[0].fp },
        { field: 'service', raw: 'edge-proxy-fl2', normalized: 'edge-proxy-fl2' },
        { field: 'source', raw: 'prometheus', normalized: 'prometheus' },
      ]),
      'prometheus',
      'FL2 Rust proxy worker panic: feature limit exceeded (248 > 200)', 'P0',
      '19.6% of global HTTP/3 requests returning 500 Internal Server Error every 5-minute config propagation cycle.',
      `thread 'fl2-worker-14' panicked at src/bots/feature_loader.rs:22:5:\nassertion failed: rows.len() <= MAX_BOT_FEATURES: feature limit exceeded: 248\nnote: run with \`RUST_BACKTRACE=1\` environment variable to display a backtrace`,
      JSON.stringify({ env: 'production', engine: 'fl2-rust', rows_received: 248, cap: 200, generator: 'clickhouse-5m' }),
      JSON.stringify({ alertname: 'FL2FeatureFilePanic', rows: 248 }), 16, ago(16), ago(1)
    );
    insOcc.run(newId(), DEMO_WORKSPACE_ID, 'alt_2050_1', inc2050, 'cf-fl2-99104', 'P0', 'FL2 Rust proxy worker panic: feature limit exceeded (248 > 200)', 'Initial wave on fl2-worker-14 (ord-01): 11.4% HTTP/3 500 after config pull bot-features-1763464800.bin.', JSON.stringify({ worker: 'fl2-worker-14', pop: 'ord-01', err_pct: 11.4, rows: 248 }), ago(16));
    insOcc.run(newId(), DEMO_WORKSPACE_ID, 'alt_2050_1', inc2050, null, 'P0', 'FL2 Rust proxy worker panic: feature limit exceeded (248 > 200)', 'Cycle +5m on fl2-worker-29 (fra-02): 16.8% HTTP/3 500 across 142 POPs.', JSON.stringify({ worker: 'fl2-worker-29', pop: 'fra-02', err_pct: 16.8, rows: 248 }), ago(11));
    insOcc.run(newId(), DEMO_WORKSPACE_ID, 'alt_2050_1', inc2050, null, 'P0', 'FL2 Rust proxy worker panic: feature limit exceeded (248 > 200)', 'Cycle +15m on fl2-worker-07 (sin-01): 19.6% global HTTP/3 500 Internal Server Error.', JSON.stringify({ worker: 'fl2-worker-07', pop: 'sin-01', err_pct: 19.6, rows: 248 }), ago(1));

    insAlert.run(
      'alt_2050_2', DEMO_WORKSPACE_ID, inc2050, 'svc_clickhouse', 'ch-meta-44021',
      incidents[0].fp, incidents[0].fp,
      'explicit_fingerprint',
      `Matched explicit correlation fingerprint "${incidents[0].fp}" supplied by datadog (ClickHouse metadata emitter). Split if unrelated.`,
      JSON.stringify([
        { field: 'fingerprint', raw: incidents[0].fp, normalized: incidents[0].fp },
        { field: 'service', raw: 'clickhouse-meta', normalized: 'clickhouse-meta' },
        { field: 'source', raw: 'datadog', normalized: 'datadog' },
        { field: 'title', raw: 'ClickHouse bot-feature export payload size doubled (124 KB → 252 KB)', normalized: 'clickhouse bot-feature export payload size doubled (<val> → <val>)' },
      ]),
      'datadog',
      'ClickHouse bot-feature export payload size doubled (124 KB → 252 KB)', 'P0',
      '5-minute metadata query emitted duplicate feature entries immediately after GRANT SELECT rollout on shard-group-b.',
      `WARN duplicate key detected in exported artifact bot-features-1763464800.bin (248 rows, 124 unique)`,
      JSON.stringify({ cluster: 'clickhouse-meta', unique_rows: 124, emitted_rows: 248 }),
      JSON.stringify({ bytes: 258048 }), 8, ago(17), ago(2)
    );
    insOcc.run(newId(), DEMO_WORKSPACE_ID, 'alt_2050_2', inc2050, 'ch-meta-44021', 'P0', 'ClickHouse bot-feature export payload size doubled (124 KB → 252 KB)', 'First doubled export observed on shard-group-b (124 unique → 248 emitted rows, 258,048 bytes).', JSON.stringify({ shard: 'shard-group-b', unique_rows: 124, emitted_rows: 248, bytes: 258048 }), ago(17));
    insOcc.run(newId(), DEMO_WORKSPACE_ID, 'alt_2050_2', inc2050, null, 'P0', 'ClickHouse bot-feature export payload size doubled (124 KB → 252 KB)', 'Re-confirmed on cron cycle #8: duplicate join rows still present (258,048 bytes).', JSON.stringify({ shard: 'shard-group-b', cycle: 8, emitted_rows: 248, bytes: 258048 }), ago(2));

    insAlert.run(
      'alt_2049_1', DEMO_WORKSPACE_ID, inc2049, 'svc_dns_enactor', 'aws-dns-101925',
      incidents[1].fp, incidents[1].fp,
      'initial_trigger',
      `Opened INC-2049 as primary trigger (no open incident matched fingerprint ${incidents[1].fp.slice(0, 16)}…).`,
      JSON.stringify([
        { field: 'fingerprint', raw: incidents[1].fp, normalized: incidents[1].fp },
        { field: 'service', raw: 'dns-enactor', normalized: 'dns-enactor' },
        { field: 'source', raw: 'datadog', normalized: 'datadog' },
      ]),
      'datadog',
      'NXDOMAIN / empty answer set for dynamodb.us-east-1.internal', 'P0',
      'All regional probes report 0 A/AAAA records for DynamoDB endpoint. Enactor-2 logged stale plan apply concurrently with Enactor-1 cleanup.',
      `DnsResolutionError: queryA ENODATA dynamodb.us-east-1.internal\n  at internal/enactor/apply.go:57 (PutRecordSet)\n  at internal/enactor/cleanup.go:61 (DeleteByGenerationBefore)`,
      JSON.stringify({ region: 'us-east-1', endpoint: 'dynamodb.us-east-1.internal', enactors: 3 }),
      JSON.stringify({ record_count: 0 }), 19, ago(48), ago(3)
    );
    insOcc.run(newId(), DEMO_WORKSPACE_ID, 'alt_2049_1', inc2049, 'aws-dns-101925', 'P0', 'NXDOMAIN / empty answer set for dynamodb.us-east-1.internal', 'Probe iad-az1 returned ENODATA (0 A/AAAA records) after Enactor-1 cleanup cycle.', JSON.stringify({ az: 'iad-az1', record_count: 0 }), ago(48));

    insAlert.run(
      'alt_2048_1', DEMO_WORKSPACE_ID, inc2048, 'svc_waf', 'waf-rsc-120525',
      incidents[2].fp, incidents[2].fp,
      'initial_trigger',
      `Opened INC-2048 as primary trigger (no open incident matched fingerprint ${incidents[2].fp.slice(0, 16)}…).`,
      JSON.stringify([
        { field: 'fingerprint', raw: incidents[2].fp, normalized: incidents[2].fp },
        { field: 'service', raw: 'waf-rules-engine', normalized: 'waf-rules-engine' },
        { field: 'source', raw: 'prometheus', normalized: 'prometheus' },
      ]),
      'prometheus',
      'WAF Rules Engine 5xx elevated to 2.8% in eu-west-1 after killswitch toggle', 'P1',
      'Internal testing tool killswitch activated via global config push 8b2c519.',
      `WafEvalError: nil rule handler for disabled test_tool_v1 in rsc_mitigation pipeline`,
      JSON.stringify({ region: 'eu-west-1', commit: '8b2c519' }), JSON.stringify({ error_rate: 0.028 }), 9, ago(9), ago(1)
    );
    insOcc.run(newId(), DEMO_WORKSPACE_ID, 'alt_2048_1', inc2048, 'waf-rsc-120525', 'P1', 'WAF Rules Engine 5xx elevated to 2.8% in eu-west-1 after killswitch toggle', 'eu-west-1 WAF 5xx jumped 0.02% → 2.8% following config push 8b2c519.', JSON.stringify({ region: 'eu-west-1', commit: '8b2c519', error_rate: 0.028 }), ago(9));

    // 10. Timeline Events
    const insTl = db.prepare(
      `INSERT INTO timeline_events (id, workspace_id, incident_id, actor_type, actor_name, event_type, message, metadata_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const tl2050 = [
      ['webhook', 'Prometheus Alertmanager', 'incident_triggered', 'INC-2050 triggered as P0: FL2 Rust proxy panic (feature limit exceeded: 248 > 200). Modeled on Cloudflare Nov 18, 2025 postmortem.', {}, 16],
      ['ai', 'GPT-5.6 Luna', 'alert_deduplicated', 'Auto-grouped 23 correlated Prometheus & Datadog alerts (95.8% noise reduction) and flagged 5-minute periodic oscillation matching config cron.', { tier: 'luna' }, 15.5],
      ['user', 'Priya Sharma', 'status_changed', 'Transitioned triggered → acknowledged (MTTA: 2m 00s, inside 5m P0 SLA).', {}, 14],
      ['ai', 'GPT-5.6 Terra', 'runbook_matched', 'Ruled out DDoS hypothesis; correlated with ClickHouse metadata rollout & commit f8a1c04. Matched runbook "Edge Proxy FL2 Feature-File Overflow".', { tier: 'terra' }, 13.5],
      ['ai', 'GPT-5.6 Sol', 'root_cause_identified', 'Verified duplicate-row SQL query + missing last-known-good fallback (assert!/unwrap() panic) in src/bots/feature_loader.rs (97% confidence).', { tier: 'sol' }, 12.8],
      ['user', 'Arjun Reddy', 'note_added', 'Pausing bot-feature-generator cron and pinning last-known-good artifact across global POPs.', {}, 7],
    ] as const;
    for (const [at, an, et, msg, meta, m] of tl2050) {
      insTl.run(newId(), DEMO_WORKSPACE_ID, inc2050, at, an, et, msg, JSON.stringify(meta), ago(m));
    }

    insTl.run(newId(), DEMO_WORKSPACE_ID, inc2049, 'webhook', 'Datadog Webhook', 'incident_triggered', 'INC-2049 triggered as P0: empty DNS record for dynamodb.us-east-1.internal (modeled on AWS Oct 20, 2025 post-event summary).', '{}', ago(48));
    insTl.run(newId(), DEMO_WORKSPACE_ID, inc2049, 'user', 'Marcus Chen', 'status_changed', 'Transitioned triggered → acknowledged (MTTA: 3m 00s). Click "Run AI Investigation" to trace Enactor CAS race.', '{}', ago(45));
    insTl.run(newId(), DEMO_WORKSPACE_ID, inc2048, 'webhook', 'Prometheus Alertmanager', 'incident_triggered', 'INC-2048 triggered as P1: WAF Rules Engine 5xx elevated to 2.8% after RSC killswitch toggle.', '{}', ago(9));

    // 11. Pre-seeded completed 3-stage AI Investigation on INC-2050
    const inv2050 = 'inv_2050_01';
    const steps2050 = [
      {
        stage: 'triage', label: 'Alert Triage, Deduplication & Severity', tier: 'luna', modelId: env.MODEL_LUNA, reasoningEffort: 'low', status: 'completed',
        summary: 'Consolidated 24 global proxy & ClickHouse alerts into 1 canonical P0 incident (95.8% noise reduction) and noticed a repeating 5-minute oscillation.',
        findings: [
          '23 duplicate POP/ClickHouse symptom alerts suppressed before paging secondary engineers.',
          'Periodic 5-minute error oscillation aligns with the feature-file export cron, NOT an external volumetric DDoS.',
          'Canonical panic: assertion failed rows.len() <= MAX_BOT_FEATURES (248 > 200).',
        ],
        tokens: 1920, reasoningTokens: 130, costUsd: 0.00422, latencyMs: 390,
      },
      {
        stage: 'correlation', label: 'Runbook Matching & Deployment Correlation', tier: 'terra', modelId: env.MODEL_TERRA, reasoningEffort: 'medium', status: 'completed',
        summary: 'Correlated ClickHouse payload doubling (124 KB → 252 KB) with commit f8a1c04 deployed 10m before onset. Matched runbook rb_cf_feature_file.',
        findings: [
          'Blast radius: edge-proxy-fl2 (outage) → WAF, Auth/IAM & Checkout ingress degraded across us-east-1 and EU POPs.',
          'ClickHouse emitted 248 rows with only 124 unique names — exact 2× duplication matching missing DISTINCT after metadata GRANT.',
          'Matched runbook: "Edge Proxy FL2 Feature-File Overflow & Panic Recovery" (used 12× previously).',
        ],
        tokens: 3540, reasoningTokens: 510, costUsd: 0.0234, latencyMs: 1120,
      },
      {
        stage: 'root_cause', label: 'Deep Root-Cause, Patch & Security Audit', tier: 'sol', modelId: env.MODEL_SOL, reasoningEffort: 'high', status: 'completed',
        summary: 'Confirmed two-factor fault: duplicate-row ClickHouse query paired with fatal assert!/unwrap() panic in src/bots/feature_loader.rs when rows > 200.',
        findings: [
          'sql/clickhouse_features.sql dropped DISTINCT and database scoping, outputting duplicate rows across updated ClickHouse shards.',
          'src/bots/feature_loader.rs:22 calls assert!(rows.len() <= 200) + .unwrap(), crashing the entire FL2 worker instead of retaining last-known-good.',
          'Security note: restoring last-known-good fallback keeps existing Bot Management protections active while rejecting malformed/oversized dynamic configs.',
        ],
        tokens: 4820, reasoningTokens: 1180, costUsd: 0.0706, latencyMs: 2790,
      },
    ];
    db.prepare(
      `INSERT INTO ai_investigations (
        id, workspace_id, incident_id, status, mode, triggered_by, steps_json,
        root_cause_hypothesis, impact_summary, confidence_score, suspect_deployment_id,
        matched_runbook_id, rollback_commands_json, code_patch, patch_file_path, security_notes,
        total_tokens, total_cost_usd, all_sol_baseline_cost_usd, latency_ms, started_at, completed_at, created_at
      ) VALUES (?, ?, ?, 'completed', 'demo', 'Auto-Triage Policy (P0)', ?, ?, ?, 0.97, ?, ?, ?, ?, ?, ?, 10280, 0.09822, 0.1545, 4300, ?, ?, ?)`
    ).run(
      inv2050, DEMO_WORKSPACE_ID, inc2050, JSON.stringify(steps2050),
      incidents[0].rc,
      '~19.6% of global HTTP/3 edge traffic returning 5xx during each 5-minute propagation cycle; Workers KV, Access, and Turnstile-style callers impacted.',
      depCf2025, rbCf,
      JSON.stringify([
        'kubectl -n prod suspend cronjob/bot-feature-generator',
        'aurelia-ctl config pin --artifact bot-features --version last-known-good --propagate',
        'kubectl -n prod rollout restart daemonset/edge-proxy-fl2',
      ]),
      cfPatch, 'src/bots/feature_loader.rs',
      'Never fail-open (disabling Bot Management) or fail-crash (panicking the entire proxy) on malformed dynamic configs. Fail-safe to the cryptographically signed last-known-good artifact and page data-pipeline owners.',
      ago(13.8), ago(12.8), ago(13.8)
    );

    // 12. Published Postmortems (based on Fastly 2021 & Cloudflare 2019!)
    const pm2047 = 'pm_2047';
    db.prepare(
      `INSERT INTO postmortems (id, workspace_id, incident_id, title, status, executive_summary, root_cause, impact_details, detection_notes, timeline_markdown, what_went_well_json, what_went_wrong_json, lessons_learned_json, author_name, published_at, created_at)
       VALUES (?, ?, ?, ?, 'published', ?, ?, ?, ?, ?, ?, ?, ?, 'Priya Sharma · Ref: Fastly Jun 8, 2021', ?, ?)`
    ).run(
      pm2047, DEMO_WORKSPACE_ID, inc2047,
      'Postmortem: INC-2047 — Latent Edge Config Bug (Fastly Jun 2021 Benchmark)',
      'A dormant defect shipped in commit 3c70d12 remained inert until a single valid tenant configuration push triggered .expect() panics across 85% of edge POPs. Detected within 1 minute; 95% of network traffic recovered within 49 minutes.',
      'src/vcl/dispatch.rs assumed cfg.fallback was always populated and called .expect("fallback required") instead of falling back safely to default_pool.',
      '85% of global edge POPs served HTTP 503 during peak impact. Zero customer data loss occurred.',
      'Detected in 60 seconds by synthetic edge probes; 31 alert streams consolidated into 1 incident.',
      '- **T+0m:** Valid tenant config pushed.\n- **T+1m:** 503 surge detected across 85% of POPs.\n- **T+38m:** Triggering tenant config isolated and disabled.\n- **T+49m:** 95%+ traffic restored; binary rolled back.',
      JSON.stringify(['1-minute time-to-detect and rapid 49-minute recovery.', '30 duplicate POP alerts automatically suppressed.']),
      JSON.stringify(['Single-tenant valid config could trigger a shared-POP crash.', '27-day latency between code release and trigger masked root cause during initial deploy-window scan.']),
      JSON.stringify(['Correlate incidents with BOTH code deploys and recent tenant config writes.', 'Eliminate .expect()/.unwrap() on multi-tenant runtime evaluation paths.']),
      ago(60 * 14), ago(60 * 16)
    );

    const pm2046 = 'pm_2046';
    db.prepare(
      `INSERT INTO postmortems (id, workspace_id, incident_id, title, status, executive_summary, root_cause, impact_details, detection_notes, timeline_markdown, what_went_well_json, what_went_wrong_json, lessons_learned_json, author_name, published_at, created_at)
       VALUES (?, ?, ?, ?, 'published', ?, ?, ?, ?, ?, ?, ?, ?, 'Arjun Reddy · Ref: Cloudflare Jul 2, 2019', ?, ?)`
    ).run(
      pm2046, DEMO_WORKSPACE_ID, inc2046,
      'Postmortem: INC-2046 — WAF Regex Backtracking 100% CPU (Cloudflare Jul 2019 Benchmark)',
      'Managed WAF rule 100422 introduced a regex with catastrophic backtracking, driving HTTP worker CPU to ~100% globally for 27 minutes until managed rules were bypassed.',
      'Nested quantifier pattern `.*(?:.*=.*)` executed without a CPU safeguard because an earlier refactor accidentally removed the per-rule execution cap.',
      'Global HTTP 502 responses for 27 minutes. DNS and static cached bypasses remained intact.',
      'Detected within 2 minutes via edge CPU saturation monitor; bypassed in 25m, fully recovered in 27m.',
      '- **T+0m:** WAF rule 100422 pushed globally without canary.\n- **T+2m:** CPU hit 100% across edge HTTP cores.\n- **T+25m:** Emergency managed-rule bypass executed.\n- **T+27m:** Global traffic fully recovered.',
      JSON.stringify(['Rapid 27-minute global recovery using emergency bypass.', 'Clear flamegraph confirmation of PCRE backtracking.']),
      JSON.stringify(['Per-rule CPU cap was silently removed in an earlier refactor.', 'Global push skipped canary POP stage.']),
      JSON.stringify(['Migrate WAF rules to linear-time RE2 / Rust regex engines.', 'Require automated ReDoS static analysis & canary POP soak in CI.']),
      ago(60 * 38), ago(60 * 40)
    );

    const insAi = db.prepare(
      `INSERT INTO action_items (id, workspace_id, postmortem_id, incident_id, title, owner_name, priority, status, due_date)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    insAi.run(newId(), DEMO_WORKSPACE_ID, pm2047, inc2047, 'Enable Clippy deny(unwrap_used, expect_used) on edge-proxy-fl2 CI', 'Nadia Okafor', 'critical', 'in_progress', ahead(60 * 24 * 2).slice(0, 10));
    insAi.run(newId(), DEMO_WORKSPACE_ID, pm2047, inc2047, 'Index tenant config writes alongside deploys in SentinelOps correlation', 'Marcus Chen', 'high', 'open', ahead(60 * 24 * 5).slice(0, 10));
    insAi.run(newId(), DEMO_WORKSPACE_ID, pm2046, inc2046, 'Switch managed WAF engine from PCRE to linear-time Rust regex crate', 'Priya Sharma', 'critical', 'done', ago(60 * 12).slice(0, 10));
    insAi.run(newId(), DEMO_WORKSPACE_ID, pm2046, inc2046, 'Require 15-minute canary POP soak before global WAF rule rollout', 'Arjun Reddy', 'high', 'open', ahead(60 * 24 * 4).slice(0, 10));

    // 13. Public Status Updates
    const insSu = db.prepare(
      `INSERT INTO status_updates (id, workspace_id, incident_id, title, body, status_phase, affected_services_json, published_by, is_public, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
    );
    insSu.run(
      newId(), DEMO_WORKSPACE_ID, inc2050,
      'Identified: Global Edge Proxy intermittent HTTP 5xx errors',
      'We have identified the root cause of elevated 5xx errors across our global edge network. This is NOT a security attack — an automated configuration file exceeded its expected size limit. We are pinning a verified prior configuration file and restoring normal traffic.',
      'identified', JSON.stringify(['Edge Proxy FL2', 'WAF Rules Engine']), 'Priya Sharma', ago(6)
    );
    insSu.run(
      newId(), DEMO_WORKSPACE_ID, inc2049,
      'Investigating US-EAST-1 DynamoDB endpoint resolution errors',
      'We are investigating DNS resolution failures affecting the US-EAST-1 regional database endpoint and dependent control-plane workflows. Automated DNS updates have been paused while operators restore verified records.',
      'investigating', JSON.stringify(['DNS Enactor Plane', 'DynamoDB Store', 'Workflow Enactor']), 'Marcus Chen', ago(22)
    );
    insSu.run(
      newId(), DEMO_WORKSPACE_ID, inc2047,
      'Resolved: Edge network 503 disruption (Fastly-class replay)',
      'The earlier edge configuration issue has been fully mitigated and 100% of POPs are serving normally. A full blameless postmortem has been published.',
      'resolved', JSON.stringify(['Edge Proxy FL2']), 'Priya Sharma', ago(60 * 18)
    );

    // 14. Webhooks
    const insWh = db.prepare(
      `INSERT INTO webhook_configs (id, workspace_id, name, source_type, signing_secret, is_active, last_received_at, received_count)
       VALUES (?, ?, ?, ?, ?, 1, ?, ?)`
    );
    insWh.run('wh_datadog', DEMO_WORKSPACE_ID, 'Datadog Global Monitors', 'datadog', env.DEMO_WEBHOOK_SECRET, ago(1), 1842);
    insWh.run('wh_prom', DEMO_WORKSPACE_ID, 'Prometheus Alertmanager (Multi-Region)', 'prometheus', 'whsec_prom_' + env.DEMO_WEBHOOK_SECRET.slice(-12), ago(1), 1294);
    insWh.run('wh_github', DEMO_WORKSPACE_ID, 'GitHub Actions Deployments', 'github', 'whsec_gh_' + env.DEMO_WEBHOOK_SECRET.slice(-12), ago(19), 418);

    // 15. 14-day AI Usage & FinOps Telemetry
    const insUsage = db.prepare(
      `INSERT INTO ai_usage_logs (
        id, workspace_id, incident_id, investigation_id, stage, tier, model_id, reasoning_effort,
        mode, prompt_tokens, completion_tokens, reasoning_tokens, total_tokens,
        cost_usd, baseline_sol_cost_usd, latency_ms, status, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'demo', ?, ?, ?, ?, ?, ?, ?, 'success', ?)`
    );
    const logUsage = (tier: 'luna' | 'terra' | 'sol', stage: string, effort: string, pt: number, ct: number, rt: number, lat: number, mAgo: number, incId: string | null = null, invId: string | null = null) => {
      const rates = tier === 'luna' ? [1, 6] : tier === 'terra' ? [2.5, 15] : [5, 30];
      const modelId = tier === 'luna' ? env.MODEL_LUNA : tier === 'terra' ? env.MODEL_TERRA : env.MODEL_SOL;
      const cost = (pt * rates[0] + ct * rates[1]) / 1_000_000;
      const base = (pt * 5 + ct * 30) / 1_000_000;
      insUsage.run(newId(), DEMO_WORKSPACE_ID, incId, invId, stage, tier, modelId, effort, pt, ct, rt, pt + ct, Number(cost.toFixed(6)), Number(base.toFixed(6)), lat, ago(mAgo));
    };

    logUsage('luna', 'triage', 'low', 1480, 440, 130, 390, 13.7, inc2050, inv2050);
    logUsage('terra', 'correlation', 'medium', 2560, 980, 510, 1120, 13.3, inc2050, inv2050);
    logUsage('sol', 'root_cause', 'high', 3260, 1560, 1180, 2790, 12.8, inc2050, inv2050);

    for (let day = 0; day < 14; day++) {
      const baseMin = day * 60 * 24 + 160;
      const lunaCount = 5 + (day % 4);
      for (let k = 0; k < lunaCount; k++) {
        logUsage('luna', k % 2 === 0 ? 'alert_dedup' : 'triage', 'low', 1050 + ((day * 173 + k * 91) % 850), 270 + k * 40, 60 + k * 14, 280 + ((day * 37 + k * 53) % 210), baseMin + k * 120);
      }
      const terraCount = 2 + (day % 2);
      for (let k = 0; k < terraCount; k++) {
        logUsage('terra', k === 0 ? 'correlation' : 'postmortem', 'medium', 2000 + ((day * 211 + k * 130) % 1300), 700 + k * 180, 290 + k * 85, 920 + ((day * 83 + k * 71) % 480), baseMin + 280 + k * 210);
      }
      if (day % 2 === 0 || day === 1) {
        logUsage('sol', 'root_cause', 'high', 2800 + ((day * 307) % 1500), 1280 + ((day * 97) % 580), 860 + ((day * 67) % 420), 2300 + ((day * 149) % 980), baseMin + 500);
      }
    }
  });

  tx();
  logger.info('Seeded Aurelia Cloud Ops with 10 real-world outage benchmarks & 8 global regions');
  return true;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    runMigrations();
    seedIfEmpty();
  } finally {
    closeDb();
  }
}
