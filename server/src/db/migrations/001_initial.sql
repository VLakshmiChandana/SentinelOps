-- SentinelOps Initial Relational Schema (SQLite 3, WAL/DELETE safe, FK enforced)
-- Mirror of server/src/db/postgres/001_initial.sql

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS schema_migrations (
  version TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- 1. Multi-tenant Workspaces
CREATE TABLE IF NOT EXISTS workspaces (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  plan TEXT NOT NULL DEFAULT 'enterprise' CHECK (plan IN ('starter', 'growth', 'enterprise')),
  monthly_ai_budget_usd REAL NOT NULL DEFAULT 250.0 CHECK (monthly_ai_budget_usd >= 0),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- 2. Users with RBAC
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin', 'oncall', 'viewer')),
  title TEXT NOT NULL DEFAULT 'Site Reliability Engineer',
  avatar_color TEXT NOT NULL DEFAULT '#06B6D4',
  on_call_active INTEGER NOT NULL DEFAULT 0 CHECK (on_call_active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (workspace_id, email)
);
CREATE INDEX IF NOT EXISTS idx_users_workspace ON users(workspace_id);
CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);

-- 3. DB-backed HTTP-only Sessions (hashed opaque tokens)
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_agent TEXT,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);

-- 4. Services Catalog
CREATE TABLE IF NOT EXISTS services (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  slug TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  tier TEXT NOT NULL CHECK (tier IN ('tier-0', 'tier-1', 'tier-2')),
  owner_team TEXT NOT NULL,
  repo_url TEXT NOT NULL DEFAULT '',
  language TEXT NOT NULL DEFAULT 'TypeScript',
  health_status TEXT NOT NULL DEFAULT 'healthy' CHECK (health_status IN ('healthy', 'degraded', 'outage', 'maintenance')),
  uptime_30d REAL NOT NULL DEFAULT 99.99 CHECK (uptime_30d >= 0 AND uptime_30d <= 100),
  p95_latency_ms INTEGER NOT NULL DEFAULT 42 CHECK (p95_latency_ms >= 0),
  error_rate_pct REAL NOT NULL DEFAULT 0.02 CHECK (error_rate_pct >= 0 AND error_rate_pct <= 100),
  pos_x INTEGER NOT NULL DEFAULT 0,
  pos_y INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (workspace_id, slug)
);
CREATE INDEX IF NOT EXISTS idx_services_workspace_health ON services(workspace_id, health_status);

-- 5. Service Dependency Topology Graph
CREATE TABLE IF NOT EXISTS service_dependencies (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  source_service_id TEXT NOT NULL REFERENCES services(id) ON DELETE CASCADE,
  target_service_id TEXT NOT NULL REFERENCES services(id) ON DELETE CASCADE,
  dependency_type TEXT NOT NULL CHECK (dependency_type IN ('sync', 'async', 'database', 'cache')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK (source_service_id != target_service_id),
  UNIQUE (workspace_id, source_service_id, target_service_id)
);

-- 6. Deployments & Git Diffs
CREATE TABLE IF NOT EXISTS deployments (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  service_id TEXT NOT NULL REFERENCES services(id) ON DELETE CASCADE,
  commit_sha TEXT NOT NULL,
  branch TEXT NOT NULL DEFAULT 'main',
  author_name TEXT NOT NULL,
  commit_message TEXT NOT NULL,
  files_changed_json TEXT NOT NULL DEFAULT '[]',
  diff_summary TEXT NOT NULL DEFAULT '',
  diff_patch TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'succeeded' CHECK (status IN ('succeeded', 'rolled_back', 'failed', 'in_progress')),
  deployed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_deployments_service_time ON deployments(workspace_id, service_id, deployed_at DESC);

-- 7. Incident Sequence Counters (per workspace for clean INC-1001 numbering)
CREATE TABLE IF NOT EXISTS workspace_sequences (
  workspace_id TEXT PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  next_incident_num INTEGER NOT NULL DEFAULT 1001
);

-- 8. Incidents (Core Entity with Strict State Machine & SLA Tracking)
CREATE TABLE IF NOT EXISTS incidents (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  incident_key TEXT NOT NULL,
  service_id TEXT REFERENCES services(id) ON DELETE SET NULL,
  fingerprint TEXT NOT NULL,
  title TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  severity TEXT NOT NULL CHECK (severity IN ('P0', 'P1', 'P2', 'P3')),
  status TEXT NOT NULL DEFAULT 'triggered' CHECK (status IN ('triggered', 'acknowledged', 'investigating', 'mitigated', 'resolved')),
  assignee_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  alert_count INTEGER NOT NULL DEFAULT 1 CHECK (alert_count >= 0),
  dedup_saved_count INTEGER NOT NULL DEFAULT 0 CHECK (dedup_saved_count >= 0),
  sla_ack_due_at TEXT NOT NULL,
  sla_resolve_due_at TEXT NOT NULL,
  sla_breached INTEGER NOT NULL DEFAULT 0 CHECK (sla_breached IN (0, 1)),
  acknowledged_at TEXT,
  mitigated_at TEXT,
  resolved_at TEXT,
  root_cause TEXT,
  suspect_deployment_id TEXT REFERENCES deployments(id) ON DELETE SET NULL,
  suggested_rollback TEXT,
  suggested_patch TEXT,
  patch_file_path TEXT,
  confidence_score REAL CHECK (confidence_score IS NULL OR (confidence_score >= 0 AND confidence_score <= 1)),
  tags_json TEXT NOT NULL DEFAULT '[]',
  is_simulated INTEGER NOT NULL DEFAULT 0 CHECK (is_simulated IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (workspace_id, incident_key)
);
CREATE INDEX IF NOT EXISTS idx_incidents_ws_status ON incidents(workspace_id, status, severity, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_incidents_ws_fingerprint_open ON incidents(workspace_id, fingerprint) WHERE status != 'resolved';
CREATE INDEX IF NOT EXISTS idx_incidents_ws_service ON incidents(workspace_id, service_id);

-- 9. Alerts (Ingested Webhook Events with Idempotency & Deduplication)
CREATE TABLE IF NOT EXISTS alerts (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  incident_id TEXT NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
  service_id TEXT REFERENCES services(id) ON DELETE SET NULL,
  idempotency_key TEXT,
  fingerprint TEXT NOT NULL,
  source TEXT NOT NULL,
  title TEXT NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('P0', 'P1', 'P2', 'P3')),
  message TEXT NOT NULL,
  stack_trace TEXT NOT NULL DEFAULT '',
  labels_json TEXT NOT NULL DEFAULT '{}',
  raw_payload_json TEXT NOT NULL DEFAULT '{}',
  occurrence_count INTEGER NOT NULL DEFAULT 1 CHECK (occurrence_count >= 1),
  first_seen_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  last_seen_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_alerts_ws_idempotency ON alerts(workspace_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_alerts_incident ON alerts(incident_id, last_seen_at DESC);
CREATE INDEX IF NOT EXISTS idx_alerts_fingerprint ON alerts(workspace_id, fingerprint);

-- 10. Immutable Audit Timeline Events
CREATE TABLE IF NOT EXISTS timeline_events (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  incident_id TEXT NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
  actor_type TEXT NOT NULL CHECK (actor_type IN ('user', 'ai', 'system', 'webhook')),
  actor_id TEXT,
  actor_name TEXT NOT NULL,
  event_type TEXT NOT NULL,
  message TEXT NOT NULL,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_timeline_incident ON timeline_events(incident_id, created_at ASC);

-- 11. AI Investigations (Multi-stage Luna -> Terra -> Sol Runs)
CREATE TABLE IF NOT EXISTS ai_investigations (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  incident_id TEXT NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'completed', 'failed')),
  mode TEXT NOT NULL DEFAULT 'demo' CHECK (mode IN ('live', 'demo')),
  triggered_by TEXT NOT NULL,
  steps_json TEXT NOT NULL DEFAULT '[]',
  root_cause_hypothesis TEXT,
  impact_summary TEXT,
  confidence_score REAL,
  suspect_deployment_id TEXT REFERENCES deployments(id) ON DELETE SET NULL,
  matched_runbook_id TEXT,
  rollback_commands_json TEXT NOT NULL DEFAULT '[]',
  code_patch TEXT,
  patch_file_path TEXT,
  security_notes TEXT,
  total_tokens INTEGER NOT NULL DEFAULT 0,
  total_cost_usd REAL NOT NULL DEFAULT 0,
  all_sol_baseline_cost_usd REAL NOT NULL DEFAULT 0,
  latency_ms INTEGER NOT NULL DEFAULT 0,
  error_message TEXT,
  started_at TEXT,
  completed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_investigations_incident ON ai_investigations(incident_id, created_at DESC);

-- 12. AI Usage & FinOps Cost Telemetry Ledger
CREATE TABLE IF NOT EXISTS ai_usage_logs (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  incident_id TEXT REFERENCES incidents(id) ON DELETE SET NULL,
  investigation_id TEXT REFERENCES ai_investigations(id) ON DELETE SET NULL,
  stage TEXT NOT NULL,
  tier TEXT NOT NULL CHECK (tier IN ('luna', 'terra', 'sol')),
  model_id TEXT NOT NULL,
  reasoning_effort TEXT NOT NULL DEFAULT 'medium',
  mode TEXT NOT NULL CHECK (mode IN ('live', 'demo')),
  prompt_tokens INTEGER NOT NULL DEFAULT 0,
  completion_tokens INTEGER NOT NULL DEFAULT 0,
  reasoning_tokens INTEGER NOT NULL DEFAULT 0,
  total_tokens INTEGER NOT NULL DEFAULT 0,
  cost_usd REAL NOT NULL DEFAULT 0,
  baseline_sol_cost_usd REAL NOT NULL DEFAULT 0,
  latency_ms INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL CHECK (status IN ('success', 'fallback', 'error')),
  fallback_from TEXT,
  error_message TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_ai_usage_ws_time ON ai_usage_logs(workspace_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_usage_ws_tier ON ai_usage_logs(workspace_id, tier);

-- 13. Runbooks Library
CREATE TABLE IF NOT EXISTS runbooks (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  service_id TEXT REFERENCES services(id) ON DELETE SET NULL,
  slug TEXT NOT NULL,
  title TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'mitigation',
  severity_scope TEXT NOT NULL DEFAULT 'P0,P1',
  summary TEXT NOT NULL,
  tags_json TEXT NOT NULL DEFAULT '[]',
  steps_json TEXT NOT NULL DEFAULT '[]',
  commands_json TEXT NOT NULL DEFAULT '[]',
  times_used INTEGER NOT NULL DEFAULT 0,
  updated_by TEXT NOT NULL DEFAULT 'System',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (workspace_id, slug)
);
CREATE INDEX IF NOT EXISTS idx_runbooks_ws_service ON runbooks(workspace_id, service_id);

-- 14. Blameless Postmortems
CREATE TABLE IF NOT EXISTS postmortems (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  incident_id TEXT NOT NULL UNIQUE REFERENCES incidents(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'in_review', 'published')),
  executive_summary TEXT NOT NULL,
  root_cause TEXT NOT NULL,
  impact_details TEXT NOT NULL,
  detection_notes TEXT NOT NULL,
  timeline_markdown TEXT NOT NULL DEFAULT '',
  what_went_well_json TEXT NOT NULL DEFAULT '[]',
  what_went_wrong_json TEXT NOT NULL DEFAULT '[]',
  lessons_learned_json TEXT NOT NULL DEFAULT '[]',
  author_name TEXT NOT NULL,
  published_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- 15. Postmortem Action Items
CREATE TABLE IF NOT EXISTS action_items (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  postmortem_id TEXT NOT NULL REFERENCES postmortems(id) ON DELETE CASCADE,
  incident_id TEXT NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  owner_name TEXT NOT NULL,
  priority TEXT NOT NULL DEFAULT 'high' CHECK (priority IN ('critical', 'high', 'medium', 'low')),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_progress', 'done')),
  due_date TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_action_items_ws ON action_items(workspace_id, status);

-- 16. Public Status Page Updates
CREATE TABLE IF NOT EXISTS status_updates (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  incident_id TEXT REFERENCES incidents(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  status_phase TEXT NOT NULL CHECK (status_phase IN ('investigating', 'identified', 'monitoring', 'resolved', 'maintenance')),
  affected_services_json TEXT NOT NULL DEFAULT '[]',
  published_by TEXT NOT NULL,
  is_public INTEGER NOT NULL DEFAULT 1 CHECK (is_public IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_status_updates_ws ON status_updates(workspace_id, created_at DESC);

-- 17. Webhook Integration Configs (HMAC-SHA256 Signing)
CREATE TABLE IF NOT EXISTS webhook_configs (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  source_type TEXT NOT NULL,
  signing_secret TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  last_received_at TEXT,
  received_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- 18. AI Routing Policies (Per Workspace)
CREATE TABLE IF NOT EXISTS ai_routing_policies (
  workspace_id TEXT PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  luna_model TEXT NOT NULL DEFAULT 'gpt-5.6-luna',
  terra_model TEXT NOT NULL DEFAULT 'gpt-5.6-terra',
  sol_model TEXT NOT NULL DEFAULT 'gpt-5.6-sol',
  luna_effort TEXT NOT NULL DEFAULT 'low' CHECK (luna_effort IN ('none', 'low', 'medium', 'high')),
  terra_effort TEXT NOT NULL DEFAULT 'medium' CHECK (terra_effort IN ('none', 'low', 'medium', 'high')),
  sol_effort TEXT NOT NULL DEFAULT 'high' CHECK (sol_effort IN ('none', 'low', 'medium', 'high')),
  auto_investigate_severities_json TEXT NOT NULL DEFAULT '["P0","P1"]',
  fallback_enabled INTEGER NOT NULL DEFAULT 1 CHECK (fallback_enabled IN (0, 1)),
  budget_downgrade_enabled INTEGER NOT NULL DEFAULT 1 CHECK (budget_downgrade_enabled IN (0, 1)),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- 19. Persistent Background Job Queue (retries + exponential backoff)
CREATE TABLE IF NOT EXISTS background_jobs (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  job_type TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'completed', 'failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 3,
  run_after TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  locked_at TEXT,
  last_error TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_jobs_poll ON background_jobs(status, run_after);

-- Full-Text Search (FTS5) for instant incident & runbook lookup
CREATE VIRTUAL TABLE IF NOT EXISTS incidents_fts USING fts5(
  incident_id UNINDEXED,
  workspace_id UNINDEXED,
  incident_key,
  title,
  summary,
  root_cause,
  tags
);

-- Automatic updated_at triggers
CREATE TRIGGER IF NOT EXISTS trg_incidents_updated AFTER UPDATE ON incidents
BEGIN
  UPDATE incidents SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = NEW.id;
END;

CREATE TRIGGER IF NOT EXISTS trg_services_updated AFTER UPDATE ON services
BEGIN
  UPDATE services SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = NEW.id;
END;

CREATE TRIGGER IF NOT EXISTS trg_runbooks_updated AFTER UPDATE ON runbooks
BEGIN
  UPDATE runbooks SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = NEW.id;
END;

CREATE TRIGGER IF NOT EXISTS trg_postmortems_updated AFTER UPDATE ON postmortems
BEGIN
  UPDATE postmortems SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = NEW.id;
END;
