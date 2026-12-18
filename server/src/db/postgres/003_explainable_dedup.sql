-- PostgreSQL 17 Migration 003: Explainable Alert Deduplication, Occurrence History & 1-Click Split Exclusions
-- Mirrors SQLite migration 003_explainable_dedup.sql

ALTER TABLE incidents ADD COLUMN IF NOT EXISTS split_from_incident_id UUID REFERENCES incidents(id) ON DELETE SET NULL;
ALTER TABLE incidents ADD COLUMN IF NOT EXISTS split_from_incident_key TEXT;

ALTER TABLE alerts ADD COLUMN IF NOT EXISTS dedup_strategy TEXT NOT NULL DEFAULT 'initial_trigger'
  CHECK (dedup_strategy IN ('initial_trigger', 'explicit_fingerprint', 'normalized_signature', 'split_override', 'manual_split'));
ALTER TABLE alerts ADD COLUMN IF NOT EXISTS match_reason TEXT NOT NULL DEFAULT 'Opened incident as primary trigger alert.';
ALTER TABLE alerts ADD COLUMN IF NOT EXISTS match_tokens_json JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE alerts ADD COLUMN IF NOT EXISTS original_fingerprint TEXT;

CREATE TABLE IF NOT EXISTS alert_occurrences (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  alert_id UUID NOT NULL REFERENCES alerts(id) ON DELETE CASCADE,
  incident_id UUID NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
  idempotency_key TEXT,
  severity TEXT NOT NULL CHECK (severity IN ('P0', 'P1', 'P2', 'P3')),
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  raw_payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_pg_alert_occurrences_alert ON alert_occurrences(alert_id, received_at DESC);
CREATE INDEX IF NOT EXISTS idx_pg_alert_occurrences_ws_inc ON alert_occurrences(workspace_id, incident_id, received_at DESC);

CREATE TABLE IF NOT EXISTS dedup_exclusions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  source_incident_id UUID NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
  target_incident_id UUID NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
  source_fingerprint TEXT NOT NULL,
  override_fingerprint TEXT NOT NULL,
  match_source TEXT NOT NULL,
  match_title_norm TEXT NOT NULL,
  scope TEXT NOT NULL DEFAULT 'open_incident' CHECK (scope IN ('open_incident', 'permanent_workspace')),
  reason TEXT NOT NULL DEFAULT 'Manually split by on-call responder.',
  created_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  created_by_name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_pg_dedup_exclusions_lookup
  ON dedup_exclusions(workspace_id, source_fingerprint, match_source, match_title_norm, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_pg_dedup_exclusions_source ON dedup_exclusions(source_incident_id);
CREATE INDEX IF NOT EXISTS idx_pg_dedup_exclusions_target ON dedup_exclusions(target_incident_id);
