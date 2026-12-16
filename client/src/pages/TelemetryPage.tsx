import { useEffect, useState } from 'react';
import { Cpu, DollarSign, Sparkles, TrendingDown } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api } from '../lib/api';
import { formatUsd, timeAgo } from '../lib/format';
import { StatCard } from '../components/common/StatCard';
import { TierBadge } from '../components/common/Badges';
import { ModelOrbit3D } from '../components/three/ModelOrbit3D';
import type { ModelTier } from '../types';

interface TelemetryData {
  totals: {
    total_calls: number;
    total_cost: number;
    baseline_cost: number;
    total_tokens: number;
    reasoning_tokens: number;
    avg_latency_ms: number;
  };
  byTier: Array<{
    tier: ModelTier;
    calls: number;
    cost_usd: number;
    baseline_sol_cost_usd: number;
    prompt_tokens: number;
    completion_tokens: number;
    reasoning_tokens: number;
    avg_latency_ms: number;
  }>;
  dailySeries: Array<{ day: string; actual_cost: number; baseline_cost: number; tokens: number }>;
  recentLogs: Array<{
    id: string;
    tier: ModelTier;
    model_id: string;
    stage: string;
    reasoning_effort: string;
    total_tokens: number;
    reasoning_tokens: number;
    latency_ms: number;
    cost_usd: number;
    baseline_sol_cost_usd: number;
    mode: string;
    incident_key?: string | null;
    created_at: string;
  }>;
}

const PRICING: Record<ModelTier, { inputPer1M: number; outputPer1M: number; defaultEffort: string }> = {
  luna: { inputPer1M: 1.0, outputPer1M: 6.0, defaultEffort: 'low' },
  terra: { inputPer1M: 2.5, outputPer1M: 15.0, defaultEffort: 'medium' },
  sol: { inputPer1M: 5.0, outputPer1M: 30.0, defaultEffort: 'high' },
};

const TIER_COLORS: Record<ModelTier, string> = {
  luna: '#E8DFD1',
  terra: '#E5C585',
  sol: '#D46A28',
};

export function TelemetryPage() {
  const [data, setData] = useState<TelemetryData | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = () => {
    setError(null);
    api
      .get<TelemetryData>('/api/v1/telemetry')
      .then(setData)
      .catch((err) => setError((err as Error).message || 'Failed to load telemetry'));
  };

  useEffect(() => {
    load();
  }, []);

  if (error && !data) {
    return (
      <div className="card p-10 text-center space-y-3">
        <p className="text-sm font-semibold text-ink">Unable to load GPT-5.6 FinOps telemetry</p>
        <p className="text-xs text-inkMuted">{error}</p>
        <button onClick={load} className="btn-primary text-xs">Retry</button>
      </div>
    );
  }

  if (!data) return <div className="h-64 card animate-pulse" />;

  const { totals } = data;
  const savingsUsd = Math.max(0, totals.baseline_cost - totals.total_cost);
  const savingsPct = totals.baseline_cost > 0 ? Number(((savingsUsd / totals.baseline_cost) * 100).toFixed(1)) : 0;
  const totalCalls = Math.max(1, totals.total_calls);
  const shareOf = (tier: ModelTier) => Math.round(((data.byTier.find((t) => t.tier === tier)?.calls ?? 0) / totalCalls) * 100);

  return (
    <div className="space-y-6 animate-slideUp">
      <div>
        <h1 className="text-2xl font-serif font-medium text-ink">
          GPT-5.6 FinOps &amp; <span className="italic gold-text">Orbital Routing</span>
        </h1>
        <p className="text-xs text-inkMuted mt-0.5">
          Token, reasoning-token, latency &amp; USD savings telemetry across Luna, Terra, and Sol tiers via OpenAI{' '}
          <code className="font-mono text-accent">/v1/responses</code>.
        </p>
      </div>

      {/* 3D Orbital Core Banner */}
      <div className="card p-5 bg-gradient-to-br from-[#1B130E] via-[#140E0A] to-[#0E0A07] text-[#F6EDE2] border-gold-300/20 grid lg:grid-cols-12 items-center gap-6">
        <div className="lg:col-span-4 h-52">
          <ModelOrbit3D lunaShare={shareOf('luna')} terraShare={shareOf('terra')} solShare={shareOf('sol')} />
        </div>
        <div className="lg:col-span-8 space-y-4">
          <div>
            <div className="text-[10.5px] font-mono uppercase tracking-[0.14em] text-gold-300">
              Live 3-Tier Cascade · Sol Core → Terra Ring → Luna Perimeter
            </div>
            <h2 className="text-xl font-bold text-[#FAF3EA] mt-1">
              {savingsPct}% Saved vs Routing Every Call to GPT-5.6 Sol
            </h2>
            <p className="text-xs text-[#C8B5A2] mt-1">
              High-volume alert triage orbits fast on <strong className="text-[#F0E6D8]">Luna ($1/$6)</strong>, root-cause synthesis runs on{' '}
              <strong className="text-gold-200">Terra ($2.50/$15)</strong>, and only deep rollback patches escalate to{' '}
              <strong className="text-burnt-300">Sol ($5/$30)</strong>.
            </p>
          </div>
          <div className="grid sm:grid-cols-3 gap-3">
            {(['luna', 'terra', 'sol'] as ModelTier[]).map((t) => {
              const p = PRICING[t];
              const row = data.byTier.find((r) => r.tier === t);
              return (
                <div key={t} className="p-3 rounded-xl bg-black/30 border border-mocha-700/80 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-mono font-bold uppercase" style={{ color: TIER_COLORS[t] }}>
                      {t}
                    </span>
                    <span className="text-xs font-mono text-[#F6EDE2] font-semibold">{shareOf(t)}% share</span>
                  </div>
                  <div className="text-[10.5px] font-mono text-[#C8B5A2]">
                    ${p.inputPer1M}/${p.outputPer1M} per 1M · {row?.calls ?? 0} calls
                  </div>
                  <div className="text-[10px] text-[#8E7966]">{Math.round(row?.avg_latency_ms ?? 0)}ms avg · effort: {p.defaultEffort}</div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard label="Actual Spend" value={formatUsd(totals.total_cost, 3)} sub={`${totals.total_calls} total AI calls`} icon={<DollarSign className="w-3.5 h-3.5" />} />
        <StatCard
          label="All-Sol Baseline"
          value={formatUsd(totals.baseline_cost, 3)}
          sub="If every call used gpt-5.6-sol"
          tone="amber"
          icon={<Cpu className="w-3.5 h-3.5" />}
        />
        <StatCard
          label="Saved by Routing"
          value={`${savingsPct}%`}
          sub={`${formatUsd(savingsUsd, 3)} saved`}
          tone="emerald"
          icon={<TrendingDown className="w-3.5 h-3.5" />}
        />
        <StatCard
          label="Reasoning Tokens"
          value={totals.reasoning_tokens.toLocaleString()}
          sub={`of ${totals.total_tokens.toLocaleString()} total tokens`}
          tone="accent"
          icon={<Sparkles className="w-3.5 h-3.5" />}
        />
      </div>

      <div className="grid lg:grid-cols-12 gap-5">
        <div className="lg:col-span-8 card p-5">
          <h2 className="text-sm font-semibold text-ink mb-4">Daily Spend: Actual (Gold) vs All-Sol Baseline (Amber)</h2>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.dailySeries} margin={{ top: 6, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#34261C" vertical={false} />
                <XAxis dataKey="day" tick={{ fontSize: 10, fill: '#8E7966' }} tickFormatter={(v) => String(v).slice(5)} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 10, fill: '#8E7966' }} tickFormatter={(v) => `$${v}`} axisLine={false} tickLine={false} width={44} />
                <Tooltip
                  contentStyle={{ backgroundColor: '#17110D', border: '1px solid #4E392A', borderRadius: '10px', fontSize: '12px', color: '#F6EDE2' }}
                  formatter={(v: unknown, name: string) => [`$${Number(v).toFixed(4)}`, name === 'baseline_cost' ? 'All-Sol' : 'Actual']}
                />
                <Bar dataKey="baseline_cost" fill="#D46A28" fillOpacity={0.55} radius={[4, 4, 0, 0]} isAnimationActive={false} />
                <Bar dataKey="actual_cost" fill="#E5C585" radius={[4, 4, 0, 0]} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="lg:col-span-4 card p-5 flex flex-col justify-between">
          <h2 className="text-sm font-semibold text-ink">Call Distribution by Tier</h2>
          <div className="h-48">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie data={data.byTier} dataKey="calls" nameKey="tier" innerRadius={48} outerRadius={72} paddingAngle={4} isAnimationActive={false}>
                  {data.byTier.map((entry) => (
                    <Cell key={entry.tier} fill={TIER_COLORS[entry.tier]} />
                  ))}
                </Pie>
                <Tooltip contentStyle={{ backgroundColor: '#17110D', border: '1px solid #4E392A', borderRadius: '10px', fontSize: '12px', color: '#F6EDE2' }} />
              </PieChart>
            </ResponsiveContainer>
          </div>
          <div className="space-y-1.5 text-xs">
            {data.byTier.map((t) => (
              <div key={t.tier} className="flex items-center justify-between">
                <TierBadge tier={t.tier} />
                <span className="font-mono text-inkMuted">
                  {t.calls} · {formatUsd(t.cost_usd, 3)}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Recent invocations */}
      <div className="card overflow-hidden">
        <div className="px-5 py-3.5 border-b border-line">
          <h2 className="text-sm font-semibold text-ink">Recent AI Invocations</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-line bg-surface text-left text-[10.5px] uppercase tracking-wider text-inkFaint">
                <th className="py-2.5 px-4">Tier</th>
                <th className="py-2.5 px-4">Operation</th>
                <th className="py-2.5 px-4">Tokens (Reasoning)</th>
                <th className="py-2.5 px-4">Latency</th>
                <th className="py-2.5 px-4">Cost</th>
                <th className="py-2.5 px-4">Mode</th>
                <th className="py-2.5 px-4">When</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {data.recentLogs.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-xs text-inkMuted">
                    No AI invocations recorded yet. Run an incident investigation to populate telemetry.
                  </td>
                </tr>
              ) : (
              data.recentLogs.slice(0, 15).map((c) => (
                <tr key={c.id} className="hover:bg-panelHover/50">
                  <td className="py-2.5 px-4">
                    <TierBadge tier={c.tier} showEffort={c.reasoning_effort} />
                  </td>
                  <td className="py-2.5 px-4 font-mono text-ink">
                    {c.stage} {c.incident_key ? <span className="text-inkFaint">· {c.incident_key}</span> : null}
                  </td>
                  <td className="py-2.5 px-4 font-mono tabular-nums text-inkMuted">
                    {c.total_tokens.toLocaleString()} ({c.reasoning_tokens.toLocaleString()})
                  </td>
                  <td className="py-2.5 px-4 font-mono tabular-nums text-inkMuted">{c.latency_ms}ms</td>
                  <td className="py-2.5 px-4 font-mono tabular-nums text-gold-700 dark:text-gold-300">{formatUsd(c.cost_usd, 4)}</td>
                  <td className="py-2.5 px-4">
                    <span className="text-[10px] font-mono uppercase px-1.5 py-0.5 rounded bg-subtle border border-line text-inkMuted">
                      {c.mode}
                    </span>
                  </td>
                  <td className="py-2.5 px-4 text-inkFaint">{timeAgo(c.created_at)}</td>
                </tr>
              ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
