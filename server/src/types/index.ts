export type UserRole = 'admin' | 'oncall' | 'viewer';
export type Severity = 'P0' | 'P1' | 'P2' | 'P3';
export type IncidentStatus = 'triggered' | 'acknowledged' | 'investigating' | 'mitigated' | 'resolved';
export type ServiceTier = 'tier-0' | 'tier-1' | 'tier-2';
export type ServiceHealth = 'healthy' | 'degraded' | 'outage' | 'maintenance';
export type ModelTier = 'luna' | 'terra' | 'sol';
export type ReasoningEffort = 'none' | 'low' | 'medium' | 'high';
export type AiMode = 'live' | 'demo';

export const ALLOWED_TRANSITIONS: Record<IncidentStatus, IncidentStatus[]> = {
  triggered: ['acknowledged', 'investigating', 'resolved'],
  acknowledged: ['investigating', 'mitigated', 'resolved'],
  investigating: ['mitigated', 'resolved', 'acknowledged'],
  mitigated: ['resolved', 'investigating'],
  resolved: ['investigating'],
};

export const SLA_MINUTES: Record<Severity, { ack: number; resolve: number }> = {
  P0: { ack: 5, resolve: 60 },
  P1: { ack: 15, resolve: 180 },
  P2: { ack: 60, resolve: 720 },
  P3: { ack: 240, resolve: 2880 },
};

// Published GPT-5.6 API pricing (USD per 1M tokens)
export const MODEL_PRICING_PER_M: Record<ModelTier, { input: number; output: number }> = {
  luna: { input: 1.0, output: 6.0 },
  terra: { input: 2.5, output: 15.0 },
  sol: { input: 5.0, output: 30.0 },
};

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
  startedAt?: string;
  completedAt?: string;
}

export interface RoutingPolicy {
  workspace_id: string;
  luna_model: string;
  terra_model: string;
  sol_model: string;
  luna_effort: ReasoningEffort;
  terra_effort: ReasoningEffort;
  sol_effort: ReasoningEffort;
  auto_investigate_severities_json: string;
  fallback_enabled: number;
  budget_downgrade_enabled: number;
  updated_at: string;
}
