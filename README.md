# SentinelOps v1.1 — AI Production Incident & Outage Command Center

Production-grade incident management, **explainable alert deduplication**, and automated root-cause analysis platform powered by tiered **OpenAI GPT-5.6 (`gpt-5.6-luna`, `gpt-5.6-terra`, `gpt-5.6-sol`)** via the **Responses API**.

## What's New in v1.1 — Explainable Dedup & 1-Click Split

- **Dedup That Shows Its Work (`server/src/utils/crypto.ts`, `alertIngestionService.ts`):** Every grouped alert stores its `dedup_strategy` (`initial_trigger`, `explicit_fingerprint`, `normalized_signature`, `split_override`, `manual_split`), human-readable `match_reason`, and exact pre-hash `match_tokens` (`raw → normalized`) inspected directly inside the War Room's **Alerts & Logs** tab.
- **Semantic Token Normalization:** Replaces naive global digit stripping (`\d+ → #`) with targeted stripping of volatile telemetry tokens (UUIDs, ISO timestamps, IPv4 addresses, pod/worker/node/shard/enactor replica numbers, hex container IDs, unit-suffixed metrics like `ms`/`%`/`KB`, and 5+ digit IDs) while **preserving** semantic codes such as `HTTP 502` vs `HTTP 504`, `429` vs `503`, and `HTTP/3`.
- **Preserved Occurrence Payload History (`alert_occurrences`):** Every alert firing—even when bumping `occurrence_count` in place—writes an immutable row retaining its original `message`, `severity`, `idempotency_key`, and raw JSON payload.
- **1-Click Alert Split & Scoped Re-Merge Guards (`POST /api/v1/alerts/:id/split`, `dedup_exclusions`):** Split any mis-merged alert stream into a fresh canonical `INC-XXXX` with linked lineage (`split_from_incident_key`), dual audit timeline entries, and an active **do-not-re-merge guard** scoped either to the source incident's open window (`open_incident`) or permanently across the workspace (`permanent_workspace`), with 1-click revocation (`DELETE /api/v1/dedup-exclusions/:id`).

## Architecture Highlights

- **Smart 3-Tier GPT-5.6 Routing (`server/src/services/aiRouterService.ts`)**
  - **Stage 1 — GPT-5.6 Luna** (`$1/$6` per 1M): Fast alert triage, deduplication verification & severity classification (`reasoning.effort: low`).
  - **Stage 2 — GPT-5.6 Terra** (`$2.50/$15` per 1M): Runbook retrieval, deployment correlation, blast-radius analysis, stakeholder status updates & blameless postmortems (`reasoning.effort: medium`).
  - **Stage 3 — GPT-5.6 Sol** (`$5/$30` per 1M): Deep git-diff root-cause synthesis, verified rollback commands, unified code fix patches & security/DoS regression checks (`reasoning.effort: high`).
  - Includes automatic fallback chains (`Sol → Terra → Luna`), monthly budget-cap downgrade guardrails, exact `reasoning_tokens` & USD telemetry, and a deterministic **Demo Mode** when no API key is configured.
- **First-Class Backend (`server/`)**
  - Layered TypeScript + Express architecture: `routes → middleware → controllers → services → repositories → db`.
  - **Security:** `scrypt`-hashed passwords, DB-backed opaque SHA-256-hashed sessions (with cross-site iframe/proxy multi-channel auth support), strict RBAC (`admin`, `oncall`, `viewer`), workspace-isolated RAM-only BYOK OpenAI key store, HMAC-SHA256 webhook verification with `crypto.timingSafeEqual`, sliding-window rate limiting, Helmet headers, Zod request validation, and automatic secret redaction in structured JSON logs (query strings never logged).
  - **Reliability:** Idempotent webhook ingestion (`X-Idempotency-Key`), fingerprint-based alert deduplication, strict incident state machine (`triggered → acknowledged → investigating → mitigated → resolved`), persistent DB-backed background job queue with retries & exponential backoff, real-time **SSE** event streaming, and graceful `SIGTERM` shutdown.
- **Database Design (`server/src/db/`)**
  - **25 normalized SQLite objects/tables** (including FTS5 full-text search virtual table + `regions` + `outage_benchmarks` + `alert_occurrences` + `dedup_exclusions` + `schema_migrations`), foreign keys enforced, `CHECK` constraints, partial unique indexes, `updated_at` triggers, append-only `timeline_events` audit log (no UPDATE/DELETE API routes), workspace-scoped schema inspector, and ACID transactions.
  - Runs zero-config on embedded **SQLite 3** (`data/sentinelops.db`, `better-sqlite3`) out of the box and ships with matching **PostgreSQL 17** DDL parity (`server/src/db/postgres/001_initial.sql`, `002_regions_and_dataset.sql` & `003_explainable_dedup.sql`) with `UUID`, `TIMESTAMPTZ`, `JSONB`, `ENUM`, and `GIN tsvector` indexes loaded automatically by `docker-compose.yml`. *(Note: runtime query adapter targets SQLite; PostgreSQL DDL is provided as schema-parity migration reference.)*
- **Real-World Outage Dataset (`server/src/db/datasets/real_world_outages.json`)**
  - Seeded with **10 verified public cloud outages (2017–2025)** across Cloudflare, AWS, CrowdStrike, Fastly, Meta, Slack, and GitHub with source links, timelines, root causes, and 6 interactive replay scenarios inside the **Outage Archive & Replay Lab**.
- **Executive Frontend (`client/`)**
  - React 18 + TypeScript + Vite + Tailwind CSS + Recharts + Lucide icons.
  - **Mocha Brown, Champagne Gold & Burnt Amber** dark theme (default) + warm parchment light mode toggle, `⌘K` / `Ctrl+K` global command palette, live SSE indicator, interactive **3D Telemetry Globe**, hybrid **3D Service Topology Stage** (camera presets, blast radius, animated traffic pulses), **2D Architectural Swimlane Blueprint** (fanned Bezier SVG connectors + health filter), **3D Orbital Routing** view, Outage Simulator (6 replay scenarios), War Room with streaming 3-stage AI tracer, GitHub-style unified diff/patch viewer, Runbooks CRUD, Postmortems & Action Items (`.md` export), AI FinOps telemetry, public Status Page (`/status/:slug`), and Settings (per-workspace RAM-only BYOK key, HMAC webhook sandbox, RBAC editor, DB schema inspector).

## Quick Start

```bash
# 1. Install dependencies
npm run install:all

# 2. Configure environment (optional — leave OPENAI_API_KEY empty for Demo Mode)
cp .env.example .env

# 3. Migrate & seed realistic demo workspace (Aurelia Cloud Ops)
npm run db:seed

# 4. Build server & client
npm run build

# 5. Start production server (serves API + SPA on http://localhost:4000)
npm start
```

> **Security:** Never commit `.env` or paste live OpenAI API keys into source code or chat logs. Keys entered in **Settings → AI Provider** are stored strictly in server process RAM and cleared on restart.

### Demo Credentials
- **Admin:** `admin@sentinelops.dev` / `SentinelOps#2026`
- **On-Call:** `oncall@sentinelops.dev` / `SentinelOps#2026`
- **Viewer:** `viewer@sentinelops.dev` / `SentinelOps#2026`

## Docker Compose (with PostgreSQL 17)

```bash
cp .env.example .env
# Edit .env with your fresh OPENAI_API_KEY and SESSION_SECRET
docker compose up --build -d
```

## Key API Endpoints

- `GET /api/health` — Liveness & DB readiness
- `GET /api/openapi.json` — OpenAPI 3.1 summary
- `POST /api/v1/webhooks/alerts/:workspaceSlug` — HMAC-SHA256 verified (`X-Sentinel-Signature: sha256=<hex>`) & idempotent (`X-Idempotency-Key`)
- `GET /api/v1/events/stream` — Real-time Server-Sent Events stream
- `POST /api/v1/incidents/:id/transition` — Strict state-machine transition
- `POST /api/v1/incidents/:id/investigate` — Queue 3-tier GPT-5.6 pipeline
- `POST /api/v1/incidents/:id/postmortem` — Generate blameless postmortem via GPT-5.6 Terra
- `GET /api/v1/alerts/:id/occurrences` — List preserved per-firing alert occurrence payloads
- `POST /api/v1/alerts/:id/split` — Split a grouped alert into a new incident with a scoped re-merge guard (`admin`, `oncall`)
- `DELETE /api/v1/dedup-exclusions/:id` — Revoke a split-exclusion re-merge guard (`admin`, `oncall`)
- `GET /api/v1/public/status/:slug` — Public system status JSON
