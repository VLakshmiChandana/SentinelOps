import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  Archive,
  ArrowRight,
  Clock,
  Cpu,
  Filter,
  GitCommitHorizontal,
  Globe2,
  MapPin,
  Network,
  Sparkles,
  Users,
} from 'lucide-react';
import { Area, AreaChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api } from '../lib/api';
import { formatDurationMin, formatUsd, initials, timeAgo } from '../lib/format';
import { useAuth } from '../context/AuthContext';
import { StatCard } from '../components/common/StatCard';
import { HealthBadge, SeverityBadge, StatusBadge } from '../components/common/Badges';
import { Globe3D } from '../components/three/Globe3D';
import type { DeploymentItem, IncidentItem, RegionItem, ServiceItem } from '../types';

interface DashboardData {
  summary: {
    activeIncidents: { total: number; p0: number; p1: number; p2: number; p3: number };
    mttaMinutes: number;
    mttrMinutes: number;
    slaCompliancePct: number;
    noiseReductionPct: number;
    totalAlertsIngested: number;
    dedupSaved: number;
    totalIncidents: number;
    aiFinOps: {
      totalCostUsd: number;
      baselineSolCostUsd: number;
      savingsUsd: number;
      savingsPct: number;
      totalTokens: number;
      totalCalls: number;
    };
  };
  activeIncidents: IncidentItem[];
  recentDeployments: DeploymentItem[];
  services: ServiceItem[];
  regions: RegionItem[];
  benchmarkCount: number;
  dailyAiSeries: Array<{ day: string; actual_cost: number; baseline_cost: number; tokens: number }>;
  onCallTeam: Array<{ id: string; name: string; role: string }>;
  aiMode: 'live' | 'demo';
}

export function DashboardPage() {
  const { user, setAiMode, sseVersion } = useAuth();
  const navigate = useNavigate();
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await api.get<DashboardData>('/api/v1/dashboard');
      setData(res);
      setAiMode(res.aiMode);
    } catch (err) {
      setError((err as Error).message || 'Could not load dashboard telemetry');
    } finally {
      setLoading(false);
    }
  }, [setAiMode]);

  useEffect(() => {
    void load();
  }, [load, sseVersion]);

  if (error && !data) {
    return (
      <div className="card p-10 text-center space-y-3">
        <p className="text-sm font-semibold text-ink">Unable to load Command Center</p>
        <p className="text-xs text-inkMuted">{error}</p>
        <button onClick={() => void load()} className="btn-primary text-xs">
          Retry loading
        </button>
      </div>
    );
  }

  if (loading || !data) {
    return (
      <div className="space-y-4 animate-pulse">
        <div className="h-64 bg-panel border border-line rounded-2xl" />
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-28 bg-panel border border-line rounded-2xl" />
          ))}
        </div>
      </div>
    );
  }

  const { summary, regions } = data;
  const totalRps = regions.reduce((acc, r) => acc + r.rps, 0);
  const totalPops = regions.reduce((acc, r) => acc + r.active_pops, 0);
  const sevParts = [
    summary.activeIncidents.p0 > 0 ? `${summary.activeIncidents.p0} P0` : null,
    summary.activeIncidents.p1 > 0 ? `${summary.activeIncidents.p1} P1` : null,
    summary.activeIncidents.p2 > 0 ? `${summary.activeIncidents.p2} P2` : null,
    summary.activeIncidents.p3 > 0 ? `${summary.activeIncidents.p3} P3` : null,
  ].filter(Boolean);

  return (
    <div className="space-y-6 animate-slideUp">
      {/* ─── Hero 3D Global Operations Stage ─── */}
      <section className="relative rounded-2xl overflow-hidden border border-gold-300/20 bg-gradient-to-br from-[#1B130E] via-[#130D09] to-[#0E0A07] text-[#F6EDE2] shadow-luxe">
        <div
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              'radial-gradient(ellipse 52% 80% at 78% 50%, rgba(212, 106, 40, 0.16), transparent 70%), radial-gradient(ellipse 40% 60% at 15% 15%, rgba(229, 197, 133, 0.08), transparent 65%)',
          }}
        />
        <div className="relative z-10 grid lg:grid-cols-12 items-center gap-6 p-6 lg:p-7">
          <div className="lg:col-span-7 space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10.5px] font-mono border ${
                  summary.activeIncidents.total > 0
                    ? 'bg-burnt-500/18 text-burnt-300 border-burnt-500/40'
                    : 'bg-sage-400/15 text-sage-300 border-sage-400/35'
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    summary.activeIncidents.total > 0 ? 'bg-[#F06449] animate-pulseDot' : 'bg-sage-400'
                  }`}
                />
                {summary.activeIncidents.total > 0 ? `${summary.activeIncidents.total} ACTIVE INCIDENTS` : 'ALL SYSTEMS NOMINAL'}
              </span>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10.5px] font-mono bg-gold-300/12 text-gold-200 border border-gold-300/30">
                <Globe2 className="w-3 h-3" />
                {regions.length} Regions · {totalPops} PoPs · {(totalRps / 1000).toFixed(0)}k req/s
              </span>
            </div>

            <div>
              <h1 className="text-3xl sm:text-4xl font-serif font-medium tracking-tight text-[#FAF3EA] leading-tight">
                {user?.workspaceName ?? 'Aurelia Cloud Ops'}{' '}
                <span className="italic gold-text">Command Stage</span>
              </h1>
              <p className="text-xs sm:text-sm text-[#C8B5A2] mt-1.5 max-w-2xl leading-relaxed">
                Real-time global telemetry grounded in{' '}
                <span className="text-gold-200 font-medium">{data.benchmarkCount} verified 2017–2025 public outage postmortems</span>{' '}
                (Cloudflare, AWS, CrowdStrike, Fastly, Meta, GitHub). Drag the 3D globe to inspect regional blast radii.
              </p>
            </div>

            {/* Compact region health strip — prioritized by outage -> degraded -> healthy */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
              {[...regions]
                .sort((a, b) => {
                  const rank = (s: string) => (s === 'outage' ? 0 : s === 'degraded' ? 1 : 2);
                  return rank(a.health_status) - rank(b.health_status) || (a.code === 'ap-south-1' ? -1 : b.code === 'ap-south-1' ? 1 : a.code.localeCompare(b.code));
                })
                .slice(0, 4)
                .map((r) => (
                <div
                  key={r.code}
                  className="px-3 py-2 rounded-xl bg-black/30 border border-mocha-700/80 flex flex-col gap-0.5"
                >
                  <div className="flex items-center justify-between text-[10.5px] font-mono">
                    <span className="text-[#F6EDE2] font-semibold">{r.code}</span>
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        r.health_status === 'outage'
                          ? 'bg-[#F06449] animate-pulseDot'
                          : r.health_status === 'degraded'
                            ? 'bg-burnt-400'
                            : 'bg-sage-400'
                      }`}
                    />
                  </div>
                  <div className="text-[10.5px] text-[#C8B5A2] tabular-nums">
                    {r.latency_ms}ms · {r.error_rate_pct}% err
                  </div>
                </div>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              <button onClick={() => navigate('/archive')} className="btn-primary text-xs py-2 px-4">
                <Archive className="w-3.5 h-3.5" />
                Explore Outage Archive ({data.benchmarkCount})
              </button>
              <button
                onClick={() => navigate('/services')}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-medium bg-white/5 hover:bg-white/10 text-[#F6EDE2] border border-gold-300/25 transition-colors"
              >
                <Network className="w-3.5 h-3.5 text-gold-300" />
                Open 3D Service Topology
              </button>
            </div>
          </div>

          <div className="lg:col-span-5 h-[260px] sm:h-[290px] relative">
            <Globe3D regions={regions} showLabels interactive />
            <div className="pointer-events-none absolute bottom-1 right-2 text-[9.5px] font-mono text-[#8E7966]">
              Interactive 3D · Drag to rotate
            </div>
          </div>
        </div>
      </section>

      {/* ─── 4 Interactive 3D-Tilt KPI Cards ─── */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          label="Active Incidents"
          value={summary.activeIncidents.total}
          sub={sevParts.length > 0 ? sevParts.join(' · ') : 'All clear — zero active'}
          tone={summary.activeIncidents.p0 > 0 ? 'danger' : 'emerald'}
          icon={<AlertTriangle className="w-3.5 h-3.5" />}
          onClick={() => navigate('/incidents')}
        />
        <StatCard
          label="Mean Time to Resolve"
          value={formatDurationMin(summary.mttrMinutes)}
          sub={`MTTA ${formatDurationMin(summary.mttaMinutes)} · ${summary.slaCompliancePct}% SLA`}
          icon={<Clock className="w-3.5 h-3.5" />}
        />
        <StatCard
          label="Alert Noise Reduced"
          value={`${summary.noiseReductionPct}%`}
          sub={`${summary.totalAlertsIngested} raw alerts → ${summary.totalIncidents} incidents`}
          tone="accent"
          icon={<Filter className="w-3.5 h-3.5" />}
        />
        <StatCard
          label="GPT-5.6 FinOps Savings"
          value={`${summary.aiFinOps.savingsPct}%`}
          sub={`${formatUsd(summary.aiFinOps.totalCostUsd, 2)} vs ${formatUsd(summary.aiFinOps.baselineSolCostUsd, 2)} all-Sol`}
          tone="emerald"
          icon={<Cpu className="w-3.5 h-3.5" />}
          onClick={() => navigate('/telemetry')}
        />
      </div>

      {/* ─── Main Grid: Active Incidents + Global Mesh / AI FinOps ─── */}
      <div className="grid lg:grid-cols-12 gap-6">
        <div className="lg:col-span-8 space-y-6">
          {/* Active Incidents Queue */}
          <div className="card overflow-hidden">
            <div className="px-5 py-4 border-b border-line flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <h2 className="text-sm font-semibold text-ink">Active Incident Queue</h2>
                <span className="text-[11px] font-mono px-2 py-0.5 rounded-full bg-subtle border border-line text-inkMuted">
                  {data.activeIncidents.length} open
                </span>
              </div>
              <Link to="/incidents" className="text-xs font-medium text-accent hover:underline flex items-center gap-1">
                View all <ArrowRight className="w-3 h-3" />
              </Link>
            </div>

            {data.activeIncidents.length === 0 ? (
              <div className="p-10 text-center text-sm text-inkMuted">
                All clear. Launch a real-world replay from <span className="text-ink font-medium">Simulate Outage</span> or the{' '}
                <span className="text-ink font-medium">Outage Archive</span>.
              </div>
            ) : (
              <div className="divide-y divide-line">
                {data.activeIncidents.map((inc) => (
                  <button
                    key={inc.id}
                    onClick={() => navigate(`/incidents/${inc.incident_key}`)}
                    className="w-full px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-panelHover/60 transition-colors text-left group"
                  >
                    <div className="min-w-0 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-mono font-semibold text-accent">{inc.incident_key}</span>
                        <SeverityBadge severity={inc.severity} />
                        <StatusBadge status={inc.status} />
                        {inc.region_code ? (
                          <span className="inline-flex items-center gap-1 text-[10px] font-mono text-inkMuted bg-subtle px-1.5 py-0.5 rounded border border-line">
                            <MapPin className="w-2.5 h-2.5 text-burnt-400" />
                            {inc.region_code}
                          </span>
                        ) : null}
                        {inc.reference_label ? (
                          <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-gold-300/12 text-gold-700 dark:text-gold-300 border border-gold-300/30">
                            {inc.reference_label}
                          </span>
                        ) : null}
                      </div>
                      <div className="text-sm font-semibold text-ink group-hover:text-gold-600 dark:group-hover:text-gold-200 transition-colors">
                        {inc.title}
                      </div>
                      <div className="text-xs text-inkMuted flex flex-wrap items-center gap-2">
                        <span>{inc.service_name}</span>
                        <span>·</span>
                        <span className="font-mono text-[11px]">{inc.alert_count} alerts grouped</span>
                        <span>·</span>
                        <span>Opened {timeAgo(inc.created_at)}</span>
                        {inc.assignee_name ? (
                          <>
                            <span>·</span>
                            <span>Owner: {inc.assignee_name}</span>
                          </>
                        ) : null}
                      </div>
                    </div>
                    <ArrowRight className="w-4 h-4 text-inkFaint group-hover:text-gold-300 group-hover:translate-x-1 transition-all shrink-0" />
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* FinOps Routing Chart — Champagne Gold vs Burnt Amber */}
          <div className="card p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
              <div>
                <h2 className="text-sm font-semibold text-ink">GPT-5.6 Smart Routing vs All-Sol Baseline</h2>
                <p className="text-xs text-inkMuted">Daily USD spend (last 10 days) · Champagne Gold = actual routed spend</p>
              </div>
              <Link to="/telemetry" className="text-xs font-medium text-accent hover:underline flex items-center gap-1">
                <Sparkles className="w-3 h-3" /> Open FinOps Lab
              </Link>
            </div>
            <div className="h-56 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={data.dailyAiSeries} margin={{ top: 6, right: 12, left: 0, bottom: 0 }}>
                  <defs>
                    <linearGradient id="gSolBaseline" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#D46A28" stopOpacity={0.28} />
                      <stop offset="95%" stopColor="#D46A28" stopOpacity={0} />
                    </linearGradient>
                    <linearGradient id="gActualGold" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#E5C585" stopOpacity={0.42} />
                      <stop offset="95%" stopColor="#E5C585" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <XAxis dataKey="day" tick={{ fontSize: 10, fill: '#8E7966' }} tickFormatter={(v) => String(v).slice(5)} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fontSize: 10, fill: '#8E7966' }} tickFormatter={(v) => `$${v}`} axisLine={false} tickLine={false} width={44} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#17110D',
                      border: '1px solid #4E392A',
                      borderRadius: '10px',
                      fontSize: '12px',
                      color: '#F6EDE2',
                    }}
                    formatter={(val: unknown, name: string) => [
                      `$${Number(val).toFixed(3)}`,
                      name === 'baseline_cost' ? 'All-Sol Baseline' : 'Routed Actual',
                    ]}
                  />
                  <Area type="monotone" dataKey="baseline_cost" stroke="#D46A28" strokeDasharray="4 4" strokeWidth={1.6} fill="url(#gSolBaseline)" isAnimationActive={false} />
                  <Area type="monotone" dataKey="actual_cost" stroke="#E5C585" strokeWidth={2.2} fill="url(#gActualGold)" isAnimationActive={false} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>

        {/* Right rail */}
        <div className="lg:col-span-4 space-y-6">
          <div className="card overflow-hidden">
            <div className="px-4 py-3.5 border-b border-line flex items-center justify-between">
              <h2 className="text-sm font-semibold text-ink">Service Health</h2>
              <Link to="/services" className="text-xs text-accent hover:underline">
                3D Graph →
              </Link>
            </div>
            <div className="divide-y divide-line">
              {data.services.length === 0 ? (
                <div className="px-4 py-6 text-center text-xs text-inkFaint">No services registered yet.</div>
              ) : (
              data.services.map((s) => (
                <div key={s.id} className="px-4 py-2.5 flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <div className="font-medium text-ink truncate">{s.name}</div>
                    <div className="text-[10.5px] text-inkFaint font-mono">
                      {s.tier} · {s.owner_team}
                    </div>
                  </div>
                  <HealthBadge health={s.health_status} />
                </div>
              ))
              )}
            </div>
          </div>

          <div className="card overflow-hidden">
            <div className="px-4 py-3.5 border-b border-line flex items-center justify-between">
              <h2 className="text-sm font-semibold text-ink flex items-center gap-1.5">
                <GitCommitHorizontal className="w-4 h-4 text-gold-500 dark:text-gold-300" /> Recent Deployments
              </h2>
            </div>
            <div className="divide-y divide-line">
              {data.recentDeployments.length === 0 ? (
                <div className="px-4 py-6 text-center text-xs text-inkFaint">No deployments recorded yet.</div>
              ) : (
              data.recentDeployments.slice(0, 5).map((d) => (
                <div key={d.id} className="px-4 py-2.5 text-xs space-y-0.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-ink truncate">{d.service_name}</span>
                    <span
                      className={`font-mono text-[10px] px-1.5 py-0.5 rounded ${
                        d.status === 'failed'
                          ? 'bg-[#F06449]/15 text-[#B5341E] dark:text-[#FF9E8A]'
                          : 'bg-subtle text-inkMuted'
                      }`}
                    >
                      {d.commit_sha.slice(0, 7)}
                    </span>
                  </div>
                  <div className="text-[11px] text-inkMuted truncate">{d.commit_message}</div>
                  <div className="text-[10px] text-inkFaint">
                    {d.author_name} · {timeAgo(d.deployed_at)}
                  </div>
                </div>
              ))
              )}
            </div>
          </div>

          <div className="card p-4 space-y-3">
            <div className="flex items-center gap-1.5 text-sm font-semibold text-ink">
              <Users className="w-4 h-4 text-burnt-400" /> On-Call Roster
            </div>
            <div className="space-y-2">
              {data.onCallTeam.length === 0 ? (
                <div className="text-xs text-inkFaint">No responders currently marked on-call.</div>
              ) : (
              data.onCallTeam.map((u) => (
                <div key={u.id} className="flex items-center justify-between text-xs">
                  <div className="flex items-center gap-2.5">
                    <span className="w-7 h-7 rounded-full bg-gold-300/15 border border-gold-300/35 flex items-center justify-center text-[10px] font-bold text-gold-700 dark:text-gold-200">
                      {initials(u.name)}
                    </span>
                    <span className="text-ink font-medium">{u.name}</span>
                  </div>
                  <span className="text-[10px] font-mono uppercase px-1.5 py-0.5 rounded bg-sage-400/12 text-sage-600 dark:text-sage-300 border border-sage-400/25">
                    Primary · {u.role}
                  </span>
                </div>
              ))
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
