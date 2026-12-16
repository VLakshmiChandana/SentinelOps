import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Archive, CheckCircle2, Clock, ExternalLink, Flame, MapPin, ShieldAlert } from 'lucide-react';
import { api } from '../lib/api';
import { formatDurationMin } from '../lib/format';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { SeverityBadge } from '../components/common/Badges';
import { TiltCard } from '../components/three/TiltCard';
import type { BenchmarkItem } from '../types';

export function BenchmarksPage() {
  const { canWrite } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();

  const [items, setItems] = useState<BenchmarkItem[]>([]);
  const [provider, setProvider] = useState('all');
  const [replayingId, setReplayingId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = () => {
    setError(null);
    setLoading(true);
    api
      .get<{ benchmarks: BenchmarkItem[] }>('/api/v1/benchmarks')
      .then((d) => setItems(d.benchmarks))
      .catch((err) => setError((err as Error).message || 'Failed to load outage archive'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, []);

  const providers = ['all', ...Array.from(new Set(items.map((i) => i.provider)))];
  const filtered = provider === 'all' ? items : items.filter((i) => i.provider === provider);
  const totalDowntimeHrs = Math.round(items.reduce((a, b) => a + b.duration_min, 0) / 60);

  const replay = async (b: BenchmarkItem) => {
    setReplayingId(b.id);
    try {
      const res = await api.post<{ incident: { id: string; incident_key: string }; alertsInjected: number }>(
        '/api/v1/simulator/trigger',
        { scenarioId: b.scenario_id }
      );
      toast({
        kind: 'success',
        title: `Replaying ${b.provider} (${b.occurred_date.slice(0, 4)})`,
        description: `${res.alertsInjected} alerts deduplicated → ${res.incident.incident_key}. Opening War Room…`,
      });
      if (res.incident?.incident_key) navigate(`/incidents/${res.incident.incident_key}`);
    } catch (err) {
      toast({ kind: 'error', title: 'Replay failed', description: (err as Error).message });
    } finally {
      setReplayingId(null);
    }
  };

  return (
    <div className="space-y-6 animate-slideUp">
      {/* Header banner */}
      <div className="card p-6 bg-gradient-to-r from-panel via-panel to-subtle border-gold-300/25 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1.5 max-w-2xl">
          <div className="inline-flex items-center gap-1.5 text-[10.5px] font-mono uppercase tracking-[0.14em] text-burnt-600 dark:text-burnt-300">
            <Archive className="w-3.5 h-3.5" /> Verified Public Postmortem Dataset · 2017–2025
          </div>
          <h1 className="text-3xl font-serif font-medium text-ink">
            Real-World Outage <span className="italic gold-text">Archive &amp; Replay Lab</span>
          </h1>
          <p className="text-xs sm:text-sm text-inkMuted leading-relaxed">
            Every seeded incident, runbook, and simulator drill in SentinelOps is modeled on documented public engineering
            postmortems. Inspect the true root cause, read the original report, or launch a live 1-click replay in your War Room.
          </p>
        </div>
        <div className="grid grid-cols-3 gap-2.5 shrink-0">
          <div className="p-3 rounded-xl bg-surface border border-line text-center">
            <div className="text-xl font-bold text-ink tabular-nums">{items.length}</div>
            <div className="text-[10px] font-mono text-inkFaint uppercase">Incidents</div>
          </div>
          <div className="p-3 rounded-xl bg-surface border border-line text-center">
            <div className="text-xl font-bold text-gold-600 dark:text-gold-300 tabular-nums">{providers.length - 1}</div>
            <div className="text-[10px] font-mono text-inkFaint uppercase">Providers</div>
          </div>
          <div className="p-3 rounded-xl bg-surface border border-line text-center">
            <div className="text-xl font-bold text-burnt-600 dark:text-burnt-300 tabular-nums">{totalDowntimeHrs}h</div>
            <div className="text-[10px] font-mono text-inkFaint uppercase">Combined</div>
          </div>
        </div>
      </div>

      {/* Provider filters */}
      <div className="flex flex-wrap items-center gap-2">
        {providers.map((p) => (
          <button
            key={p}
            onClick={() => setProvider(p)}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-medium capitalize border transition-all ${
              provider === p
                ? 'bg-gold-300/18 text-gold-700 dark:text-gold-200 border-gold-300/45 shadow-sm'
                : 'bg-panel text-inkMuted border-line hover:text-ink hover:border-lineStrong'
            }`}
          >
            {p === 'all' ? `All Providers (${items.length})` : p}
          </button>
        ))}
      </div>

      {error ? (
        <div className="card p-8 text-center space-y-2">
          <p className="text-xs text-inkMuted">{error}</p>
          <button onClick={load} className="btn-primary text-xs">Retry</button>
        </div>
      ) : loading ? (
        <div className="grid lg:grid-cols-2 gap-5">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-64 card animate-pulse" />
          ))}
        </div>
      ) : (
        <div className="grid lg:grid-cols-2 gap-5">
          {filtered.map((b) => (
            <TiltCard key={b.id} maxTilt={3.5}>
              <article className="card p-5 h-full flex flex-col justify-between gap-4 hover:border-gold-300/40 transition-colors">
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-bold px-2.5 py-0.5 rounded-md bg-burnt-500/15 text-burnt-700 dark:text-burnt-300 border border-burnt-500/35">
                        {b.provider}
                      </span>
                      <SeverityBadge severity={b.severity} />
                      <span className="text-[11px] font-mono text-inkFaint">{b.occurred_date}</span>
                    </div>
                    <span className="inline-flex items-center gap-1 text-[11px] font-mono font-semibold text-gold-700 dark:text-gold-300 bg-gold-300/12 border border-gold-300/30 px-2 py-0.5 rounded-md shrink-0">
                      <Clock className="w-3 h-3" /> {formatDurationMin(b.duration_min)}
                    </span>
                  </div>

                  <div>
                    <h2 className="text-base font-bold text-ink leading-snug">{b.title}</h2>
                    <div className="flex flex-wrap items-center gap-2 mt-1 text-[11px] font-mono text-inkFaint">
                      <span className="inline-flex items-center gap-1">
                        <MapPin className="w-3 h-3 text-burnt-400" /> {b.region_code}
                      </span>
                      <span>·</span>
                      <span>{b.root_cause_class}</span>
                      <span>·</span>
                      <span>{b.window_utc}</span>
                    </div>
                  </div>

                  <p className="text-xs text-inkMuted leading-relaxed">{b.summary}</p>

                  <div className="p-3 rounded-xl bg-surface border border-line space-y-1">
                    <div className="text-[10px] font-mono uppercase tracking-wider text-burnt-600 dark:text-burnt-300 flex items-center gap-1">
                      <ShieldAlert className="w-3 h-3" /> Verified Root Cause · Blast Radius
                    </div>
                    <p className="text-xs text-ink leading-relaxed">{b.root_cause}</p>
                    <p className="text-[11px] text-inkFaint pt-0.5">Impact: {b.blast_radius}</p>
                  </div>

                  <ul className="space-y-1">
                    {b.lessons.map((l, idx) => (
                      <li key={idx} className="text-[11.5px] text-inkMuted flex items-start gap-2">
                        <CheckCircle2 className="w-3.5 h-3.5 text-sage-500 dark:text-sage-400 shrink-0 mt-0.5" />
                        <span>{l}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="pt-3 border-t border-line flex flex-wrap items-center justify-between gap-2">
                  <a
                    href={b.source_url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-accent hover:underline"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    {b.source_name}
                  </a>

                  {canWrite ? (
                    <button
                      onClick={() => replay(b)}
                      disabled={replayingId !== null}
                      className="btn-amber-solid text-xs py-1.5 px-3"
                    >
                      <Flame className="w-3.5 h-3.5" />
                      {replayingId === b.id ? 'Replaying burst…' : 'Replay in War Room'}
                    </button>
                  ) : (
                    <span className="text-[10.5px] font-mono text-inkFaint">Sign in as On-Call/Admin to replay</span>
                  )}
                </div>
              </article>
            </TiltCard>
          ))}
        </div>
      )}
    </div>
  );
}
