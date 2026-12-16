import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { CheckCircle2, AlertTriangle, ShieldAlert, ArrowLeft, RefreshCw } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import type { ServiceHealth, StatusUpdateItem } from '../types';
import { HealthBadge } from '../components/common/Badges';
import { formatTimestamp } from '../lib/format';

interface PublicStatusPayload {
  workspaceName: string;
  slug: string;
  overallStatus: 'operational' | 'partial_degradation' | 'major_outage';
  services: Array<{ id: string; slug: string; name: string; health_status: ServiceHealth; uptime_30d: number }>;
  updates: StatusUpdateItem[];
}

export function StatusPage() {
  const { slug: routeSlug } = useParams<{ slug?: string }>();
  const { user, sseVersion } = useAuth();
  const [data, setData] = useState<PublicStatusPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    const slug = (routeSlug || user?.workspaceSlug || 'acme-cloud').trim();
    try {
      const res = await api.get<PublicStatusPayload>(`/api/v1/public/status/${encodeURIComponent(slug)}`);
      setData(res);
    } catch (err) {
      setError((err as Error).message || 'Could not load system status');
    } finally {
      setLoading(false);
    }
  }, [routeSlug, user?.workspaceSlug]);

  useEffect(() => {
    setLoading(true);
    setData(null);
    void load();
  }, [load, sseVersion]);

  if (error && !data) {
    return (
      <div className="max-w-2xl mx-auto card p-10 text-center space-y-3">
        <p className="text-sm font-semibold text-ink">Unable to load status page</p>
        <p className="text-xs text-inkMuted">{error}</p>
        <div className="flex items-center justify-center gap-2 pt-1">
          <button onClick={() => void load()} className="btn-primary text-xs">
            <RefreshCw className="w-3.5 h-3.5" /> Retry
          </button>
          {!user && (
            <Link to="/login" className="btn-secondary text-xs">
              <ArrowLeft className="w-3.5 h-3.5" /> Back to Sign In
            </Link>
          )}
        </div>
      </div>
    );
  }

  if (loading || !data) return <div className="p-10 text-center text-xs text-inkMuted">Loading system status...</div>;

  const banner = {
    operational: {
      cls: 'bg-emerald-500/12 border-emerald-500/35 text-emerald-400',
      Icon: CheckCircle2,
      text: 'All Systems Operational',
    },
    partial_degradation: {
      cls: 'bg-amber-500/12 border-amber-500/35 text-amber-400',
      Icon: AlertTriangle,
      text: 'Partial System Degradation',
    },
    major_outage: {
      cls: 'bg-rose-500/15 border-rose-500/40 text-rose-400',
      Icon: ShieldAlert,
      text: 'Active Service Disruption',
    },
  }[data.overallStatus];

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-ink">{data.workspaceName} — System Status</h1>
          <p className="text-xs text-inkMuted mt-0.5">
            Public stakeholder view served from <code className="font-mono text-accent">/api/v1/public/status/{data.slug}</code>
          </p>
        </div>
        {!user && (
          <Link to="/login" className="btn-secondary text-xs">
            <ArrowLeft className="w-3.5 h-3.5" /> Sign In
          </Link>
        )}
      </div>

      <div className={`rounded-2xl border p-5 flex items-center gap-3.5 ${banner.cls}`}>
        <banner.Icon className="w-6 h-6 shrink-0" />
        <div className="text-lg font-semibold">{banner.text}</div>
      </div>

      {/* Component Uptime Bars */}
      <div className="card divide-y divide-line overflow-hidden">
        {data.services.length === 0 ? (
          <div className="p-8 text-center text-xs text-inkMuted">No monitored components registered for this workspace yet.</div>
        ) : (
        data.services.map((s, si) => (
          <div key={s.id} className="p-4 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-medium text-ink">{s.name}</span>
              <div className="flex items-center gap-3">
                <span className="font-mono text-xs text-inkFaint">{s.uptime_30d}% uptime</span>
                <HealthBadge health={s.health_status} />
              </div>
            </div>
            <div className="flex gap-[2px] h-5">
              {Array.from({ length: 60 }).map((_, i) => {
                const isToday = i === 59;
                const color =
                  isToday && s.health_status === 'outage'
                    ? 'bg-rose-500'
                    : isToday && s.health_status === 'degraded'
                      ? 'bg-amber-400'
                      : (i + si * 7) % 31 === 0 && i < 55
                        ? 'bg-amber-400/70'
                        : 'bg-emerald-500/75';
                return <div key={i} className={`flex-1 rounded-[1px] ${color}`} />;
              })}
            </div>
            <div className="flex justify-between text-[10px] font-mono text-inkFaint">
              <span>60 days ago</span>
              <span>Today</span>
            </div>
          </div>
        ))
        )}
      </div>

      {/* Published Updates */}
      <div className="space-y-3">
        <h2 className="text-sm font-semibold text-ink">Incident Communications</h2>
        {data.updates.length === 0 ? (
          <div className="card p-8 text-center text-xs text-inkMuted">No status updates published recently.</div>
        ) : (
          data.updates.map((u) => (
            <div key={u.id} className="card p-4 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono text-[10px] uppercase px-2 py-0.5 rounded bg-gold-300/12 text-accent border border-gold-300/25">
                  {u.status_phase}
                </span>
                <span className="font-mono text-[11px] text-inkFaint">{formatTimestamp(u.created_at)}</span>
              </div>
              <h3 className="text-sm font-semibold text-ink">{u.title}</h3>
              <p className="text-xs text-inkMuted leading-relaxed">{u.body}</p>
              <div className="text-[11px] text-inkFaint">
                Affected: {u.affected_services.join(', ')} · Posted by {u.published_by}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
