-- SentinelOps Production PostgreSQL 17 Schema
-- Loaded automatically by docker-compose.yml into postgres:17-alpine
-- Includes native UUIDs, TIMESTAMPTZ, JSONB, GIN tsvector FTS, ENUMs, and SKIP LOCKED queue indexes.

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS citext;

DO $$ BEGIN
  CREATE TYPE user_role AS ENUM ('admin', 'oncall', 'viewer');
  CREATE TYPE service_tier AS ENUM ('tier-0', 'tier-1', 'tier-2');
  CREATE TYPE service_health AS ENUM ('healthy', 'degraded', 'outage', 'maintenance');
  CREATE TYPE incident_severity AS ENUM ('P0', 'P1', 'P2', 'P3');
  CREATE TYPE incident_status AS ENUM ('triggered', 'acknowledged', 'investigating', 'mitigated', 'resolved');
  CREATE TYPE model_tier AS ENUM ('luna', 'terra', 'sol');
  CREATE TYPE job_status AS ENUM ('pending', 'processing', 'completed', 'failed');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS workspaces (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  plan TEXT NOT NULL DEFAULT 'enterprise',
  monthly_ai_budget_usd NUMERIC(12,4) NOT NULL DEFAULT 250.0000 CHECK (monthly_ai_budget_usd >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  email CITEXT NOT NULL,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role user_role NOT NULL,
  title TEXT NOT NULL DEFAULT 'Site Reliability Engineer',
  avatar_color TEXT NOT NULL DEFAULT '#06B6D4',
  on_call_active BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, email)
);

CREATE TABLE IF NOT EXISTS sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash TEXT NOT NULL UNIQUE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_agent TEXT,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS services (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  slug TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  tier service_tier NOT NULL,
  owner_team TEXT NOT NULL,
  repo_url TEXT NOT NULL DEFAULT '',
  language TEXT NOT NULL DEFAULT 'TypeScript',
  health_status service_health NOT NULL DEFAULT 'healthy',
  uptime_30d NUMERIC(6,3) NOT NULL DEFAULT 99.990,
  p95_latency_ms INTEGER NOT NULL DEFAULT 42,
  error_rate_pct NUMERIC(6,3) NOT NULL DEFAULT 0.020,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, slug)
);

CREATE TABLE IF NOT EXISTS service_dependencies (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  source_service_id UUID NOT NULL REFERENCES services(id) ON DELETE CASCADE,
  target_service_id UUID NOT NULL REFERENCES services(id) ON DELETE CASCADE,
  dependency_type TEXT NOT NULL CHECK (dependency_type IN ('sync', 'async', 'database', 'cache')),
  CHECK (source_service_id <> target_service_id),
  UNIQUE (workspace_id, source_service_id, target_service_id)
);

CREATE TABLE IF NOT EXISTS deployments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  service_id UUID NOT NULL REFERENCES services(id) ON DELETE CASCADE,
  commit_sha TEXT NOT NULL,
  branch TEXT NOT NULL DEFAULT 'main',
  author_name TEXT NOT NULL,
  commit_message TEXT NOT NULL,
  files_changed JSONB NOT NULL DEFAULT '[]'::jsonb,
  diff_summary TEXT NOT NULL DEFAULT '',
  diff_patch TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'succeeded',
  deployed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_pg_deployments_svc ON deployments(workspace_id, service_id, deployed_at DESC);

CREATE TABLE IF NOT EXISTS incidents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  incident_key TEXT NOT NULL,
  service_id UUID REFERENCES services(id) ON DELETE SET NULL,
  fingerprint TEXT NOT NULL,
  title TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  severity incident_severity NOT NULL,
  status incident_status NOT NULL DEFAULT 'triggered',
  assignee_id UUID REFERENCES users(id) ON DELETE SET NULL,
  alert_count INTEGER NOT NULL DEFAULT 1,
  dedup_saved_count INTEGER NOT NULL DEFAULT 0,
  sla_ack_due_at TIMESTAMPTZ NOT NULL,
  sla_resolve_due_at TIMESTAMPTZ NOT NULL,
  sla_breached BOOLEAN NOT NULL DEFAULT FALSE,
  acknowledged_at TIMESTAMPTZ,
  mitigated_at TIMESTAMPTZ,
  resolved_at TIMESTAMPTZ,
  root_cause TEXT,
  suspect_deployment_id UUID REFERENCES deployments(id) ON DELETE SET NULL,
  suggested_rollback TEXT,
  suggested_patch TEXT,
  patch_file_path TEXT,
  confidence_score NUMERIC(4,3),
  tags JSONB NOT NULL DEFAULT '[]'::jsonb,
  search_vec TSVECTOR GENERATED ALWAYS AS (
    to_tsvector('english', coalesce(incident_key,'') || ' ' || coalesce(title,'') || ' ' || coalesce(summary,'') || ' ' || coalesce(root_cause,''))
  ) STORED,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, incident_key)
);
CREATE INDEX IF NOT EXISTS idx_pg_incidents_fts ON incidents USING GIN(search_vec);
CREATE INDEX IF NOT EXISTS idx_pg_incidents_open_fp ON incidents(workspace_id, fingerprint) WHERE status <> 'resolved';

CREATE TABLE IF NOT EXISTS alerts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  incident_id UUID NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
  service_id UUID REFERENCES services(id) ON DELETE SET NULL,
  idempotency_key TEXT,
  fingerprint TEXT NOT NULL,
  source TEXT NOT NULL,
  title TEXT NOT NULL,
  severity incident_severity NOT NULL,
  message TEXT NOT NULL,
  stack_trace TEXT NOT NULL DEFAULT '',
  labels JSONB NOT NULL DEFAULT '{}'::jsonb,
  raw_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  occurrence_count INTEGER NOT NULL DEFAULT 1,
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_pg_alerts_idemp ON alerts(workspace_id, idempotency_key) WHERE idempotency_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS timeline_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  incident_id UUID NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
  actor_type TEXT NOT NULL,
  actor_id UUID,
  actor_name TEXT NOT NULL,
  event_type TEXT NOT NULL,
  message TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS ai_investigations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  incident_id UUID NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'queued',
  mode TEXT NOT NULL DEFAULT 'demo',
  triggered_by TEXT NOT NULL,
  steps JSONB NOT NULL DEFAULT '[]'::jsonb,
  root_cause_hypothesis TEXT,
  impact_summary TEXT,
  confidence_score NUMERIC(4,3),
  suspect_deployment_id UUID REFERENCES deployments(id) ON DELETE SET NULL,
  matched_runbook_id UUID,
  rollback_commands JSONB NOT NULL DEFAULT '[]'::jsonb,
  code_patch TEXT,
  patch_file_path TEXT,
  security_notes TEXT,
  total_tokens INTEGER NOT NULL DEFAULT 0,
  total_cost_usd NUMERIC(12,6) NOT NULL DEFAULT 0,
  all_sol_baseline_cost_usd NUMERIC(12,6) NOT NULL DEFAULT 0,
  latency_ms INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS ai_usage_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  incident_id UUID REFERENCES incidents(id) ON DELETE SET NULL,
  investigation_id UUID REFERENCES ai_investigations(id) ON DELETE SET NULL,
  stage TEXT NOT NULL,
  tier model_tier NOT NULL,
  model_id TEXT NOT NULL,
  reasoning_effort TEXT NOT NULL,
  mode TEXT NOT NULL,
  prompt_tokens INTEGER NOT NULL DEFAULT 0,
  completion_tokens INTEGER NOT NULL DEFAULT 0,
  reasoning_tokens INTEGER NOT NULL DEFAULT 0,
  total_tokens INTEGER NOT NULL DEFAULT 0,
  cost_usd NUMERIC(12,6) NOT NULL DEFAULT 0,
  baseline_sol_cost_usd NUMERIC(12,6) NOT NULL DEFAULT 0,
  latency_ms INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL,
  fallback_from TEXT,
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_pg_ai_usage_ws ON ai_usage_logs(workspace_id, created_at DESC);

CREATE TABLE IF NOT EXISTS runbooks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  service_id UUID REFERENCES services(id) ON DELETE SET NULL,
  slug TEXT NOT NULL,
  title TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'mitigation',
  severity_scope TEXT NOT NULL DEFAULT 'P0,P1',
  summary TEXT NOT NULL,
  tags JSONB NOT NULL DEFAULT '[]'::jsonb,
  steps JSONB NOT NULL DEFAULT '[]'::jsonb,
  commands JSONB NOT NULL DEFAULT '[]'::jsonb,
  times_used INTEGER NOT NULL DEFAULT 0,
  updated_by TEXT NOT NULL DEFAULT 'System',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, slug)
);

CREATE TABLE IF NOT EXISTS postmortems (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  incident_id UUID NOT NULL UNIQUE REFERENCES incidents(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft',
  executive_summary TEXT NOT NULL,
  root_cause TEXT NOT NULL,
  impact_details TEXT NOT NULL,
  detection_notes TEXT NOT NULL,
  timeline_markdown TEXT NOT NULL DEFAULT '',
  what_went_well JSONB NOT NULL DEFAULT '[]'::jsonb,
  what_went_wrong JSONB NOT NULL DEFAULT '[]'::jsonb,
  lessons_learned JSONB NOT NULL DEFAULT '[]'::jsonb,
  author_name TEXT NOT NULL,
  published_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS action_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  postmortem_id UUID NOT NULL REFERENCES postmortems(id) ON DELETE CASCADE,
  incident_id UUID NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  owner_name TEXT NOT NULL,
  priority TEXT NOT NULL DEFAULT 'high',
  status TEXT NOT NULL DEFAULT 'open',
  due_date DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS status_updates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  incident_id UUID REFERENCES incidents(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  status_phase TEXT NOT NULL,
  affected_services JSONB NOT NULL DEFAULT '[]'::jsonb,
  published_by TEXT NOT NULL,
  is_public BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS webhook_configs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  source_type TEXT NOT NULL,
  signing_secret TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  last_received_at TIMESTAMPTZ,
  received_count INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS ai_routing_policies (
  workspace_id UUID PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  luna_model TEXT NOT NULL DEFAULT 'gpt-5.6-luna',
  terra_model TEXT NOT NULL DEFAULT 'gpt-5.6-terra',
  sol_model TEXT NOT NULL DEFAULT 'gpt-5.6-sol',
  luna_effort TEXT NOT NULL DEFAULT 'low',
  terra_effort TEXT NOT NULL DEFAULT 'medium',
  sol_effort TEXT NOT NULL DEFAULT 'high',
  auto_investigate_severities JSONB NOT NULL DEFAULT '["P0","P1"]'::jsonb,
  fallback_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  budget_downgrade_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS background_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  job_type TEXT NOT NULL,
  payload JSONB NOT NULL,
  status job_status NOT NULL DEFAULT 'pending',
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 3,
  run_after TIMESTAMPTZ NOT NULL DEFAULT now(),
  locked_at TIMESTAMPTZ,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_pg_jobs_poll ON background_jobs(status, run_after) WHERE status = 'pending';
