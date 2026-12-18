-- Migration 003: Explainable Alert Deduplication, Occurrence History & 1-Click Split Exclusions

-- Track incident lineage when an alert group is split out into a separate incident
ALTER TABLE incidents ADD COLUMN split_from_incident_id TEXT REFERENCES incidents(id) ON DELETE SET NULL;
ALTER TABLE incidents ADD COLUMN split_from_incident_key TEXT;

-- Persist deterministic deduplication rationale & pre-hash tokens on every alert row
ALTER TABLE alerts ADD COLUMN dedup_strategy TEXT NOT NULL DEFAULT 'initial_trigger'
  CHECK (dedup_strategy IN ('initial_trigger', 'explicit_fingerprint', 'normalized_signature', 'split_override', 'manual_split'));
ALTER TABLE alerts ADD COLUMN match_reason TEXT NOT NULL DEFAULT 'Opened incident as primary trigger alert.';
ALTER TABLE alerts ADD COLUMN match_tokens_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE alerts ADD COLUMN original_fingerprint TEXT;

-- Preserve every individual firing payload when occurrence_count increments in place
CREATE TABLE IF NOT EXISTS alert_occurrences (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  alert_id TEXT NOT NULL REFERENCES alerts(id) ON DELETE CASCADE,
  incident_id TEXT NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
  idempotency_key TEXT,
  severity TEXT NOT NULL CHECK (severity IN ('P0', 'P1', 'P2', 'P3')),
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  raw_payload_json TEXT NOT NULL DEFAULT '{}',
  received_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_alert_occurrences_alert ON alert_occurrences(alert_id, received_at DESC);
CREATE INDEX IF NOT EXISTS idx_alert_occurrences_ws_inc ON alert_occurrences(workspace_id, incident_id, received_at DESC);

-- Backfill one initial occurrence row for any pre-existing alerts upgraded from v1.0
INSERT INTO alert_occurrences (
  id, workspace_id, alert_id, incident_id, idempotency_key, severity, title, message, raw_payload_json, received_at
)
SELECT
  lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-a' || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6))),
  a.workspace_id, a.id, a.incident_id, a.idempotency_key, a.severity, a.title, a.message, a.raw_payload_json, a.last_seen_at
FROM alerts a
WHERE NOT EXISTS (SELECT 1 FROM alert_occurrences o WHERE o.alert_id = a.id);

-- Scoped "do not re-merge" overrides created when an on-call splits an alert into a new incident
CREATE TABLE IF NOT EXISTS dedup_exclusions (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  source_incident_id TEXT NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
  target_incident_id TEXT NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
  source_fingerprint TEXT NOT NULL,
  override_fingerprint TEXT NOT NULL,
  match_source TEXT NOT NULL,
  match_title_norm TEXT NOT NULL,
  scope TEXT NOT NULL DEFAULT 'open_incident' CHECK (scope IN ('open_incident', 'permanent_workspace')),
  reason TEXT NOT NULL DEFAULT 'Manually split by on-call responder.',
  created_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_by_name TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_dedup_exclusions_lookup
  ON dedup_exclusions(workspace_id, source_fingerprint, match_source, match_title_norm, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_dedup_exclusions_source ON dedup_exclusions(source_incident_id);
CREATE INDEX IF NOT EXISTS idx_dedup_exclusions_target ON dedup_exclusions(target_incident_id);
