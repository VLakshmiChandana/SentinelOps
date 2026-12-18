export type UserRole = 'admin' | 'oncall' | 'viewer';
export type Severity = 'P0' | 'P1' | 'P2' | 'P3';
export type IncidentStatus = 'triggered' | 'acknowledged' | 'investigating' | 'mitigated' | 'resolved';
export type ServiceHealth = 'healthy' | 'degraded' | 'outage' | 'maintenance';
export type ModelTier = 'luna' | 'terra' | 'sol';
export type ReasoningEffort = 'none' | 'low' | 'medium' | 'high';
export type AiMode = 'live' | 'demo';

export interface AuthUser {
  id: string;
  workspaceId: string;
  workspaceName: string;
  workspaceSlug: string;
  email: string;
  name: string;
  role: UserRole;
  title: string;
  avatarColor: string;
  onCallActive: boolean;
}

export interface WorkspaceUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  title: string;
  avatarColor: string;
  onCallActive: number;
  createdAt: string;
}

export interface ServiceItem {
  id: string;
  slug: string;
  name: string;
  description: string;
  tier: string;
  owner_team: string;
  repo_url: string;
  language: string;
  health_status: ServiceHealth;
  uptime_30d: number;
  p95_latency_ms: number;
  error_rate_pct: number;
  pos_x: number;
  pos_y: number;
  open_incidents?: number;
}

export interface ServiceDependency {
  id: string;
  source_service_id: string;
  target_service_id: string;
  dependency_type: 'sync' | 'async' | 'database' | 'cache';
}

export interface DeploymentItem {
  id: string;
  service_id: string;
  service_name: string;
  service_slug: string;
  commit_sha: string;
  branch: string;
  author_name: string;
  commit_message: string;
  files_changed: string[];
  diff_summary: string;
  diff_patch: string;
  status: string;
  deployed_at: string;
}

export interface IncidentItem {
  id: string;
  incident_key: string;
  service_id: string | null;
  service_name: string | null;
  service_slug: string | null;
  fingerprint: string;
  title: string;
  summary: string;
  severity: Severity;
  status: IncidentStatus;
  assignee_id: string | null;
  assignee_name: string | null;
  assignee_color: string | null;
  alert_count: number;
  dedup_saved_count: number;
  sla_ack_due_at: string;
  sla_resolve_due_at: string;
  sla_breached: number;
  acknowledged_at: string | null;
  mitigated_at: string | null;
  resolved_at: string | null;
  root_cause: string | null;
  suspect_deployment_id: string | null;
  suggested_rollback: string | null;
  suggested_patch: string | null;
  patch_file_path: string | null;
  confidence_score: number | null;
  tags: string[];
  is_simulated: number;
  region_code?: string | null;
  reference_label?: string | null;
  reference_url?: string | null;
  reference_date?: string | null;
  root_cause_class?: string | null;
  split_from_incident_id?: string | null;
  split_from_incident_key?: string | null;
  created_at: string;
  updated_at: string;
}

export interface RegionItem {
  code: string;
  name: string;
  city: string;
  lat: number;
  lng: number;
  health_status: 'healthy' | 'degraded' | 'outage';
  latency_ms: number;
  rps: number;
  active_pops: number;
  error_rate_pct: number;
}

export interface BenchmarkItem {
  id: string;
  provider: string;
  title: string;
  occurred_date: string;
  window_utc: string;
  duration_min: number;
  severity: Severity;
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

export type DedupStrategy =
  | 'initial_trigger'
  | 'explicit_fingerprint'
  | 'normalized_signature'
  | 'split_override'
  | 'manual_split';

export interface MatchToken {
  field: string;
  raw: string;
  normalized: string;
}

export interface AlertItem {
  id: string;
  source: string;
  title: string;
  severity: Severity;
  message: string;
  stack_trace: string;
  fingerprint: string;
  original_fingerprint?: string | null;
  dedup_strategy?: DedupStrategy;
  match_reason?: string;
  match_tokens?: MatchToken[];
  idempotency_key: string | null;
  labels: Record<string, unknown>;
  occurrence_count: number;
  stored_occurrence_count?: number;
  first_seen_at: string;
  last_seen_at: string;
}

export interface AlertOccurrence {
  id: string;
  alert_id: string;
  incident_id: string;
  idempotency_key: string | null;
  severity: Severity;
  title: string;
  message: string;
  raw_payload: Record<string, unknown>;
  received_at: string;
}

export interface DedupExclusion {
  id: string;
  source_incident_id: string;
  target_incident_id: string;
  source_incident_key: string;
  target_incident_key: string;
  source_status?: IncidentStatus;
  target_status?: IncidentStatus;
  source_fingerprint: string;
  override_fingerprint: string;
  match_source: string;
  match_title_norm: string;
  scope: 'open_incident' | 'permanent_workspace';
  reason: string;
  created_by_name: string;
  created_at: string;
}

export interface TimelineEvent {
  id: string;
  actor_type: 'user' | 'ai' | 'system' | 'webhook';
  actor_name: string;
  event_type: string;
  message: string;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface InvestigationStep {
  stage: 'triage' | 'correlation' | 'root_cause';
  label: string;
  tier: ModelTier;
  modelId: string;
  reasoningEffort: ReasoningEffort;
  status: 'pending' | 'running' | 'completed' | 'failed';
  summary?: string;
  findings?: string[];
  tokens?: number;
  reasoningTokens?: number;
  costUsd?: number;
  latencyMs?: number;
  fallbackFrom?: string | null;
}

export interface InvestigationItem {
  id: string;
  incident_id: string;
  status: 'queued' | 'running' | 'completed' | 'failed';
  mode: AiMode;
  triggered_by: string;
  steps: InvestigationStep[];
  root_cause_hypothesis: string | null;
  impact_summary: string | null;
  confidence_score: number | null;
  suspect_deployment_id: string | null;
  matched_runbook_id: string | null;
  rollback_commands: string[];
  code_patch: string | null;
  patch_file_path: string | null;
  security_notes: string | null;
  total_tokens: number;
  total_cost_usd: number;
  all_sol_baseline_cost_usd: number;
  latency_ms: number;
  error_message: string | null;
  created_at: string;
  completed_at: string | null;
}

export interface RunbookItem {
  id: string;
  service_id: string | null;
  service_name: string | null;
  slug: string;
  title: string;
  category: string;
  severity_scope: string;
  summary: string;
  tags: string[];
  steps: string[];
  commands: string[];
  times_used: number;
  updated_by: string;
  updated_at: string;
}

export interface ActionItem {
  id: string;
  postmortem_id: string;
  incident_id: string;
  incident_key?: string;
  title: string;
  owner_name: string;
  priority: 'critical' | 'high' | 'medium' | 'low';
  status: 'open' | 'in_progress' | 'done';
  due_date: string | null;
}

export interface PostmortemItem {
  id: string;
  incident_id: string;
  incident_key?: string;
  severity?: Severity;
  service_name?: string;
  title: string;
  status: 'draft' | 'in_review' | 'published';
  executive_summary: string;
  root_cause: string;
  impact_details: string;
  detection_notes: string;
  timeline_markdown: string;
  what_went_well: string[];
  what_went_wrong: string[];
  lessons_learned: string[];
  author_name: string;
  published_at: string | null;
  created_at: string;
  action_total?: number;
  action_done?: number;
  action_items?: ActionItem[];
}

export interface StatusUpdateItem {
  id: string;
  incident_id: string | null;
  title: string;
  body: string;
  status_phase: 'investigating' | 'identified' | 'monitoring' | 'resolved' | 'maintenance';
  affected_services: string[];
  published_by: string;
  created_at: string;
}

export interface OutageScenario {
  id: string;
  name: string;
  referenceLabel?: string;
  serviceSlug: string;
  regionCode?: string;
  severity: Severity;
  summary: string;
  burstCount: number;
  tags: string[];
}
