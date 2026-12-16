-- Migration 002: Global Cloud Regions (for 3D Telemetry Globe) & Real-World Outage Benchmarks Dataset

CREATE TABLE IF NOT EXISTS regions (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  city TEXT NOT NULL,
  lat REAL NOT NULL,
  lng REAL NOT NULL,
  health_status TEXT NOT NULL DEFAULT 'healthy' CHECK (health_status IN ('healthy', 'degraded', 'outage')),
  latency_ms INTEGER NOT NULL DEFAULT 22,
  rps INTEGER NOT NULL DEFAULT 42000,
  active_pops INTEGER NOT NULL DEFAULT 18,
  error_rate_pct REAL NOT NULL DEFAULT 0.01,
  UNIQUE (workspace_id, code)
);
CREATE INDEX IF NOT EXISTS idx_regions_ws ON regions(workspace_id);

CREATE TABLE IF NOT EXISTS outage_benchmarks (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  title TEXT NOT NULL,
  occurred_date TEXT NOT NULL,
  window_utc TEXT NOT NULL,
  duration_min INTEGER NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('P0', 'P1', 'P2', 'P3')),
  root_cause_class TEXT NOT NULL,
  region_code TEXT NOT NULL,
  service_slug TEXT NOT NULL,
  blast_radius TEXT NOT NULL,
  summary TEXT NOT NULL,
  root_cause TEXT NOT NULL,
  lessons_json TEXT NOT NULL DEFAULT '[]',
  source_name TEXT NOT NULL,
  source_url TEXT NOT NULL,
  scenario_id TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_benchmarks_date ON outage_benchmarks(occurred_date DESC);

-- Enrich incidents with real-world postmortem attribution & region metadata
ALTER TABLE incidents ADD COLUMN region_code TEXT DEFAULT 'us-east-1';
ALTER TABLE incidents ADD COLUMN reference_label TEXT;
ALTER TABLE incidents ADD COLUMN reference_url TEXT;
ALTER TABLE incidents ADD COLUMN reference_date TEXT;
ALTER TABLE incidents ADD COLUMN root_cause_class TEXT;
