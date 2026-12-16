import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { KeyRound, Webhook, Users, Database, CheckCircle2, AlertTriangle, Loader2, Send, ShieldCheck } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import type { ReasoningEffort, UserRole, WorkspaceUser } from '../types';

interface SettingsPayload {
  workspace: { id: string; name: string; slug: string; plan: string; monthly_ai_budget_usd: number };
  ai: {
    mode: 'live' | 'demo';
    keySource: 'runtime' | 'env' | 'none';
    maskedKey: string | null;
    monthlySpendUsd: number;
    policy: {
      luna_model: string;
      terra_model: string;
      sol_model: string;
      luna_effort: ReasoningEffort;
      terra_effort: ReasoningEffort;
      sol_effort: ReasoningEffort;
      autoInvestigateSeverities: string[];
      fallbackEnabled: boolean;
      budgetDowngradeEnabled: boolean;
    };
  };
  users: WorkspaceUser[];
  webhooks: Array<{
    id: string;
    name: string;
    source_type: string;
    signing_secret: string;
    is_active: number;
    received_count: number;
  }>;
  schema: {
    engine: string;
    foreignKeys: boolean;
    journalMode: string;
    migrations: Array<{ version: string; name: string; applied_at: string }>;
    tables: Array<{ table: string; rows: number }>;
  };
  jobs: Array<{
    id: string;
    job_type: string;
    status: string;
    attempts: number;
    max_attempts: number;
    last_error: string | null;
    created_at: string;
  }>;
}

export function SettingsPage() {
  const { user, isAdmin, canWrite, refreshMe } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();
  const [tab, setTab] = useState<'ai' | 'webhooks' | 'team' | 'db'>('ai');
  const [data, setData] = useState<SettingsPayload | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [apiKeyInput, setApiKeyInput] = useState('');
  const [testingKey, setTestingKey] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string; latencyMs?: number } | null>(null);

  const [policyForm, setPolicyForm] = useState({
    lunaEffort: 'low' as ReasoningEffort,
    terraEffort: 'medium' as ReasoningEffort,
    solEffort: 'high' as ReasoningEffort,
    fallbackEnabled: true,
    budgetDowngradeEnabled: true,
    monthlyBudgetUsd: 250,
  });

  const [whPayload, setWhPayload] = useState(
    JSON.stringify(
      {
        source: 'datadog',
        service: 'clickhouse-meta',
        severity: 'P1',
        title: 'ClickHouse metadata export row count spike (>200 slots)',
        message: 'Bot Management feature-file generator returned 248 rows (duplicate join after grant change).',
        fingerprint: `ch-export-${Date.now().toString().slice(-4)}`,
        idempotencyKey: `dd-evt-${Date.now().toString().slice(-6)}`,
      },
      null,
      2
    )
  );
  const [whResult, setWhResult] = useState<{ signature: string; result: { status: string; incidentKey: string } } | null>(null);
  const [sendingWh, setSendingWh] = useState(false);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const res = await api.get<SettingsPayload>('/api/v1/settings');
      setData(res);
      setPolicyForm({
        lunaEffort: res.ai.policy.luna_effort,
        terraEffort: res.ai.policy.terra_effort,
        solEffort: res.ai.policy.sol_effort,
        fallbackEnabled: res.ai.policy.fallbackEnabled,
        budgetDowngradeEnabled: res.ai.policy.budgetDowngradeEnabled,
        monthlyBudgetUsd: res.workspace.monthly_ai_budget_usd,
      });
    } catch (err) {
      const msg = (err as Error).message || 'Could not load settings';
      setLoadError(msg);
      toast({ kind: 'error', title: 'Could not load settings', description: msg });
    }
  }, [toast]);

  useEffect(() => {
    void load();
  }, [load]);

  const saveRuntimeKey = async (clear = false) => {
    try {
      const candidate = clear ? '' : apiKeyInput.trim();
      await api.post('/api/v1/settings/ai-key', { apiKey: candidate });
      setApiKeyInput('');
      setTestResult(null);
      await refreshMe();
      await load();
      toast({
        kind: 'success',
        title: clear ? 'Runtime API key cleared' : 'Live OpenAI key activated (RAM only)',
        description: clear ? 'Reverted to env/demo mode.' : 'Testing live connection with GPT-5.6 Luna…',
      });
      if (!clear && candidate) {
        setTestingKey(true);
        try {
          const res = await api.post<{ ok: boolean; message: string; latencyMs: number }>('/api/v1/settings/ai-test', {});
          setTestResult(res);
          toast({
            kind: res.ok ? 'success' : 'error',
            title: res.ok ? `GPT-5.6 Live Connected (${res.latencyMs}ms)` : 'Key saved in RAM, test returned an issue',
            description: res.message,
          });
        } finally {
          setTestingKey(false);
        }
      }
    } catch (err) {
      toast({ kind: 'error', title: 'Failed', description: (err as Error).message });
    }
  };

  const testConnection = async () => {
    setTestingKey(true);
    setTestResult(null);
    try {
      const res = await api.post<{ ok: boolean; message: string; latencyMs: number }>('/api/v1/settings/ai-test', {
        apiKey: apiKeyInput.trim() || undefined,
      });
      setTestResult(res);
    } catch (err) {
      setTestResult({ ok: false, message: (err as Error).message });
    } finally {
      setTestingKey(false);
    }
  };

  const savePolicy = async () => {
    try {
      await api.patch('/api/v1/settings/routing-policy', policyForm);
      toast({ kind: 'success', title: 'Routing policy saved to database' });
      await load();
    } catch (err) {
      toast({ kind: 'error', title: 'Save failed', description: (err as Error).message });
    }
  };

  const sendTestWebhook = async () => {
    setSendingWh(true);
    try {
      const parsed = JSON.parse(whPayload);
      const res = await api.post<typeof whResult>('/api/v1/settings/webhooks/test', {
        webhookConfigId: data?.webhooks[0]?.id,
        payload: parsed,
      });
      setWhResult(res);
      toast({
        kind: 'success',
        title: `Webhook ${res?.result.status.replace('_', ' ')}`,
        description: `Mapped to ${res?.result.incidentKey}. Click the same payload again to test idempotency!`,
      });
      await load();
    } catch (err) {
      toast({ kind: 'error', title: 'Webhook test failed', description: (err as Error).message });
    } finally {
      setSendingWh(false);
    }
  };

  if (loadError && !data) {
    return (
      <div className="card p-10 text-center space-y-3">
        <p className="text-sm font-semibold text-ink">Unable to load settings</p>
        <p className="text-xs text-inkMuted">{loadError}</p>
        <button onClick={() => void load()} className="btn-primary text-xs">Retry</button>
      </div>
    );
  }

  if (!data) return <div className="p-10 text-center text-xs text-inkMuted">Loading settings...</div>;

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-ink">Settings, Webhooks &amp; Inspector</h1>
        <p className="text-xs text-inkMuted mt-0.5">
          Configure GPT-5.6 routing policies, test HMAC-SHA256 webhook ingestion, manage RBAC &amp; inspect the database.
        </p>
      </div>

      <div className="flex items-center gap-1 border-b border-line overflow-x-auto">
        {[
          { id: 'ai', label: 'AI Provider & Routing', Icon: KeyRound },
          { id: 'webhooks', label: 'HMAC Webhook Tester', Icon: Webhook },
          { id: 'team', label: 'Team & RBAC', Icon: Users },
          { id: 'db', label: 'DB Schema & Job Queue', Icon: Database },
        ].map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id as typeof tab)}
            className={`flex items-center gap-2 px-4 py-2.5 text-xs font-medium border-b-2 whitespace-nowrap ${
              tab === t.id ? 'border-gold-300 text-accent' : 'border-transparent text-inkMuted hover:text-ink'
            }`}
          >
            <t.Icon className="w-3.5 h-3.5" />
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'ai' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Safe Runtime Key Card */}
          <div className="card p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-ink">OpenAI API Connection</h2>
              <span
                className={`font-mono text-[10px] uppercase px-2 py-0.5 rounded border ${
                  data.ai.mode === 'live'
                    ? 'bg-emerald-500/12 text-emerald-400 border-emerald-500/30'
                    : 'bg-amber-500/12 text-amber-400 border-amber-500/30'
                }`}
              >
                {data.ai.mode === 'live' ? `LIVE (${data.ai.keySource})` : 'DEMO MODE'}
              </span>
            </div>
            <p className="text-xs text-inkMuted leading-relaxed">
              For security, keys entered here are kept strictly in <strong>server process RAM</strong> — never written to
              SQLite, workspace files, logs, or snapshots. For permanent self-hosting, set{' '}
              <code className="font-mono text-accent">OPENAI_API_KEY</code> inside your gitignored{' '}
              <code className="font-mono text-accent">.env</code> file.
            </p>
            {data.ai.maskedKey && (
              <div className="p-2.5 rounded-lg bg-surface border border-line flex items-center justify-between text-xs font-mono">
                <span className="text-inkMuted">Active key: {data.ai.maskedKey}</span>
                {data.ai.keySource === 'runtime' && isAdmin && (
                  <button onClick={() => void saveRuntimeKey(true)} className="text-rose-400 hover:underline">
                    Clear
                  </button>
                )}
              </div>
            )}
            <div>
              <label className="label-xs block mb-1">OpenAI API Key (stored in RAM only)</label>
              <input
                type="password"
                disabled={!isAdmin}
                value={apiKeyInput}
                onChange={(e) => setApiKeyInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && isAdmin && apiKeyInput.trim() && !testingKey) {
                    void saveRuntimeKey(false);
                  }
                }}
                placeholder={isAdmin ? 'Paste sk-proj-... and click Activate & Test' : 'Admin role required'}
                className="input-field font-mono text-xs"
              />
            </div>
            <div className="flex flex-wrap gap-2">
              <button onClick={() => void saveRuntimeKey(false)} disabled={!isAdmin || !apiKeyInput.trim() || testingKey} className="btn-primary text-xs">
                {testingKey ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ShieldCheck className="w-3.5 h-3.5" />}
                Activate &amp; Test Live Key
              </button>
              <button onClick={() => void testConnection()} disabled={!isAdmin || testingKey} className="btn-secondary text-xs">
                Test GPT-5.6 Luna
              </button>
            </div>
            {testResult && (
              <div
                className={`p-3 rounded-lg border text-xs flex items-start gap-2 ${
                  testResult.ok
                    ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400'
                    : 'bg-rose-500/10 border-rose-500/30 text-rose-400'
                }`}
              >
                {testResult.ok ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertTriangle className="w-4 h-4 shrink-0" />}
                <span>
                  {testResult.message} {testResult.latencyMs ? `(${testResult.latencyMs}ms)` : ''}
                </span>
              </div>
            )}
          </div>

          {/* Routing Policy */}
          <div className="card p-5 space-y-4">
            <h2 className="text-sm font-semibold text-ink">GPT-5.6 Reasoning Effort &amp; Guardrails</h2>
            <div className="grid grid-cols-3 gap-3">
              {[
                { label: 'Luna (Triage)', key: 'lunaEffort' as const, model: data.ai.policy.luna_model },
                { label: 'Terra (Correlate)', key: 'terraEffort' as const, model: data.ai.policy.terra_model },
                { label: 'Sol (Deep RCA)', key: 'solEffort' as const, model: data.ai.policy.sol_model },
              ].map((t) => (
                <div key={t.key}>
                  <label className="label-xs block mb-1">{t.label}</label>
                  <select
                    disabled={!isAdmin}
                    value={policyForm[t.key]}
                    onChange={(e) => setPolicyForm({ ...policyForm, [t.key]: e.target.value as ReasoningEffort })}
                    className="input-field text-xs"
                  >
                    <option value="none">none</option>
                    <option value="low">low</option>
                    <option value="medium">medium</option>
                    <option value="high">high</option>
                  </select>
                  <div className="font-mono text-[10px] text-inkFaint mt-1 truncate">{t.model}</div>
                </div>
              ))}
            </div>
            <div>
              <label className="label-xs block mb-1">Monthly AI Budget Cap (USD)</label>
              <input
                type="number"
                disabled={!isAdmin}
                value={policyForm.monthlyBudgetUsd}
                onChange={(e) => setPolicyForm({ ...policyForm, monthlyBudgetUsd: Number(e.target.value) })}
                className="input-field text-xs font-mono"
              />
            </div>
            <label className="flex items-center gap-2 text-xs text-inkMuted cursor-pointer">
              <input
                type="checkbox"
                disabled={!isAdmin}
                checked={policyForm.fallbackEnabled}
                onChange={(e) => setPolicyForm({ ...policyForm, fallbackEnabled: e.target.checked })}
                className="rounded accent-gold-400"
              />
              Auto-fallback chain on rate limit / error (Sol → Terra → Luna)
            </label>
            <label className="flex items-center gap-2 text-xs text-inkMuted cursor-pointer">
              <input
                type="checkbox"
                disabled={!isAdmin}
                checked={policyForm.budgetDowngradeEnabled}
                onChange={(e) => setPolicyForm({ ...policyForm, budgetDowngradeEnabled: e.target.checked })}
                className="rounded accent-gold-400"
              />
              Downgrade Sol → Terra when monthly budget cap is reached
            </label>
            <button onClick={() => void savePolicy()} disabled={!isAdmin} className="btn-primary text-xs">
              Save Routing Policy
            </button>
          </div>
        </div>
      )}

      {tab === 'webhooks' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-5 space-y-3">
            {data.webhooks.map((w) => (
              <div key={w.id} className="card p-4 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold text-ink">{w.name}</span>
                  <span className="font-mono text-[10px] uppercase px-1.5 py-0.5 rounded bg-emerald-500/12 text-emerald-400">
                    {w.received_count} recv
                  </span>
                </div>
                <div className="font-mono text-[11px] text-inkFaint break-all">
                  POST /api/v1/webhooks/alerts/{data.workspace.slug}
                </div>
                <div className="font-mono text-[11px] text-accent bg-surface border border-line rounded px-2 py-1 break-all">
                  Secret: {w.signing_secret}
                </div>
              </div>
            ))}
          </div>
          <div className="lg:col-span-7 card p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-ink">Signed Webhook Sandbox</h2>
              <button onClick={() => void sendTestWebhook()} disabled={!canWrite || sendingWh} className="btn-primary text-xs">
                {sendingWh ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                Sign &amp; Dispatch (HMAC-SHA256)
              </button>
            </div>
            <textarea
              rows={10}
              value={whPayload}
              onChange={(e) => setWhPayload(e.target.value)}
              className="input-field font-mono text-xs resize-none"
            />
            {whResult && (
              <div className="p-3 rounded-lg bg-surface border border-emerald-500/30 space-y-1.5 text-xs font-mono">
                <div className="text-emerald-400">
                  ✓ Result: <strong>{whResult.result.status}</strong> →{' '}
                  <button onClick={() => navigate(`/incidents/${whResult.result.incidentKey}`)} className="underline text-accent">
                    {whResult.result.incidentKey}
                  </button>
                </div>
                <div className="text-inkFaint break-all text-[10px]">X-Sentinel-Signature: {whResult.signature}</div>
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'team' && (
        <div className="card overflow-hidden">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-line bg-surface/70 label-xs">
                <th className="py-2.5 px-4">Engineer</th>
                <th className="py-2.5 px-3">Title</th>
                <th className="py-2.5 px-3">Role (RBAC)</th>
                <th className="py-2.5 px-4 text-right">On-Call Active</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {data.users.map((u) => (
                <tr key={u.id} className="hover:bg-panelHover">
                  <td className="py-3 px-4">
                    <div className="font-medium text-ink">{u.name}</div>
                    <div className="text-[11px] font-mono text-inkFaint">{u.email}</div>
                  </td>
                  <td className="py-3 px-3 text-inkMuted">{u.title}</td>
                  <td className="py-3 px-3">
                    <select
                      disabled={!isAdmin || u.id === user?.id}
                      title={u.id === user?.id ? 'You cannot demote your own active admin session' : undefined}
                      value={u.role}
                      onChange={async (e) => {
                        try {
                          await api.patch(`/api/v1/settings/users/${u.id}/role`, { role: e.target.value as UserRole });
                          toast({ kind: 'success', title: `Updated ${u.name}'s role` });
                          await load();
                        } catch (err) {
                          toast({ kind: 'error', title: (err as Error).message });
                        }
                      }}
                      className="input-field w-auto text-xs py-1"
                    >
                      <option value="admin">admin</option>
                      <option value="oncall">oncall</option>
                      <option value="viewer">viewer</option>
                    </select>
                  </td>
                  <td className="py-3 px-4 text-right">
                    <input
                      type="checkbox"
                      disabled={!canWrite}
                      checked={u.onCallActive === 1}
                      onChange={async (e) => {
                        try {
                          await api.patch(`/api/v1/settings/users/${u.id}/oncall`, { active: e.target.checked });
                          await load();
                        } catch (err) {
                          toast({ kind: 'error', title: 'Could not update on-call status', description: (err as Error).message });
                        }
                      }}
                      className="accent-gold-400"
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'db' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-6 card p-4 space-y-3">
            <h2 className="text-sm font-semibold text-ink">Database Schema Inspector</h2>
            <div className="grid grid-cols-2 gap-2 text-xs font-mono">
              <div className="p-2.5 rounded bg-surface border border-line">
                <span className="text-inkFaint block text-[10px]">Foreign Keys</span>
                <span className="text-emerald-400">{data.schema.foreignKeys ? 'ENFORCED (ON)' : 'OFF'}</span>
              </div>
              <div className="p-2.5 rounded bg-surface border border-line">
                <span className="text-inkFaint block text-[10px]">Journal Mode</span>
                <span className="text-accent uppercase">{data.schema.journalMode}</span>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-1.5 text-xs font-mono">
              {data.schema.tables.map((t) => (
                <div key={t.table} className="flex items-center justify-between px-2.5 py-1.5 rounded bg-surface border border-line">
                  <span className="text-ink truncate">{t.table}</span>
                  <span className="text-accent tabular-nums">{t.rows}</span>
                </div>
              ))}
            </div>
          </div>
          <div className="lg:col-span-6 card p-4 space-y-3">
            <h2 className="text-sm font-semibold text-ink">Persistent Background Job Queue</h2>
            <div className="space-y-1.5 text-xs font-mono">
              {data.jobs.length === 0 ? (
                <p className="text-inkFaint font-sans">No background jobs executed yet. Trigger an AI investigation to watch it run!</p>
              ) : (
                data.jobs.map((j) => (
                  <div key={j.id} className="flex items-center justify-between px-3 py-2 rounded bg-surface border border-line">
                    <span className="text-ink">{j.job_type}</span>
                    <div className="flex items-center gap-2">
                      <span className="text-inkFaint">
                        {j.attempts}/{j.max_attempts}
                      </span>
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] uppercase ${
                          j.status === 'completed'
                            ? 'bg-emerald-500/15 text-emerald-400'
                            : j.status === 'failed'
                              ? 'bg-rose-500/15 text-rose-400'
                              : 'bg-gold-300/15 text-accent'
                        }`}
                      >
                        {j.status}
                      </span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
