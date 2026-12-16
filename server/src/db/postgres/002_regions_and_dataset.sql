-- PostgreSQL 17 Migration 002: Global Cloud Regions & Real-World Outage Benchmarks Dataset
-- Mirrors SQLite migration 002_regions_and_dataset.sql

CREATE TABLE IF NOT EXISTS regions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  city TEXT NOT NULL,
  lat DOUBLE PRECISION NOT NULL,
  lng DOUBLE PRECISION NOT NULL,
  health_status TEXT NOT NULL DEFAULT 'healthy' CHECK (health_status IN ('healthy', 'degraded', 'outage')),
  latency_ms INTEGER NOT NULL DEFAULT 22,
  rps INTEGER NOT NULL DEFAULT 42000,
  active_pops INTEGER NOT NULL DEFAULT 18,
  error_rate_pct DOUBLE PRECISION NOT NULL DEFAULT 0.01,
  UNIQUE (workspace_id, code)
);
CREATE INDEX IF NOT EXISTS idx_regions_ws ON regions(workspace_id);

CREATE TABLE IF NOT EXISTS outage_benchmarks (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  title TEXT NOT NULL,
  occurred_date DATE NOT NULL,
  window_utc TEXT NOT NULL,
  duration_min INTEGER NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('P0', 'P1', 'P2', 'P3')),
  root_cause_class TEXT NOT NULL,
  region_code TEXT NOT NULL,
  service_slug TEXT NOT NULL,
  blast_radius TEXT NOT NULL,
  summary TEXT NOT NULL,
  root_cause TEXT NOT NULL,
  lessons_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  source_name TEXT NOT NULL,
  source_url TEXT NOT NULL,
  scenario_id TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_benchmarks_date ON outage_benchmarks(occurred_date DESC);

ALTER TABLE incidents ADD COLUMN IF NOT EXISTS region_code TEXT DEFAULT 'us-east-1';
ALTER TABLE incidents ADD COLUMN IF NOT EXISTS reference_label TEXT;
ALTER TABLE incidents ADD COLUMN IF NOT EXISTS reference_url TEXT;
ALTER TABLE incidents ADD COLUMN IF NOT EXISTS reference_date DATE;
ALTER TABLE incidents ADD COLUMN IF NOT EXISTS root_cause_class TEXT;
