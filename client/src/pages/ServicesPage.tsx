import { useCallback, useEffect, useMemo, useState } from 'react';
import { Activity, Box, GitBranch, Layers, RefreshCw } from 'lucide-react';
import { api } from '../lib/api';
import { timeAgo } from '../lib/format';
import { useAuth } from '../context/AuthContext';
import { HealthBadge } from '../components/common/Badges';
import { Topology3D, serviceIcon } from '../components/three/Topology3D';
import { Topology2D } from '../components/three/Topology2D';
import type { DeploymentItem, ServiceDependency, ServiceItem } from '../types';

export function ServicesPage() {
  const { sseVersion } = useAuth();
  const [services, setServices] = useState<ServiceItem[]>([]);
  const [deps, setDeps] = useState<ServiceDependency[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [deployments, setDeployments] = useState<DeploymentItem[]>([]);
  const [viewMode, setViewMode] = useState<'3d' | '2d'>('3d');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const d = await api.get<{ services: ServiceItem[]; dependencies: ServiceDependency[] }>('/api/v1/services/topology');
      setServices(d.services);
      setDeps(d.dependencies);
    } catch (err) {
      setError((err as Error).message || 'Failed to load service topology');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, sseVersion]);

  useEffect(() => {
    if (!selectedId) {
      setDeployments([]);
      return;
    }
    api
      .get<{ deployments: DeploymentItem[] }>(`/api/v1/services/${selectedId}/deployments`)
      .then((d) => setDeployments(d.deployments))
      .catch(() => setDeployments([]));
  }, [selectedId]);

  const selected = services.find((s) => s.id === selectedId) ?? null;

  const blastRadius = useMemo(() => {
    if (!selectedId) return new Set<string>();
    const upstream = new Set<string>([selectedId]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const d of deps) {
        if (upstream.has(d.target_service_id) && !upstream.has(d.source_service_id)) {
          upstream.add(d.source_service_id);
          changed = true;
        }
      }
    }
    return upstream;
  }, [selectedId, deps]);

  const downstream = useMemo(() => {
    if (!selectedId) return [];
    return deps.filter((d) => d.source_service_id === selectedId).map((d) => d.target_service_id);
  }, [selectedId, deps]);

  const svcMap = useMemo(() => new Map(services.map((s) => [s.id, s])), [services]);

  return (
    <div className="space-y-5 animate-slideUp">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-serif font-medium text-ink">
            Interactive <span className="italic gold-text">Service Topology</span>
          </h1>
          <p className="text-xs text-inkMuted mt-0.5">
            Live 3-tier architecture graph across Edge, Control Plane &amp; Data. Hover or click any service to trace upstream blast radius.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="inline-flex p-1 rounded-xl bg-panel border border-line">
            <button
              onClick={() => setViewMode('3d')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                viewMode === '3d' ? 'bg-gold-300/20 text-gold-700 dark:text-gold-200 border border-gold-300/35' : 'text-inkMuted hover:text-ink'
              }`}
            >
              <Box className="w-3.5 h-3.5" /> 3D Stage
            </button>
            <button
              onClick={() => setViewMode('2d')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                viewMode === '2d' ? 'bg-gold-300/20 text-gold-700 dark:text-gold-200 border border-gold-300/35' : 'text-inkMuted hover:text-ink'
              }`}
            >
              <Layers className="w-3.5 h-3.5" /> 2D Blueprint
            </button>
          </div>
          {selectedId ? (
            <button onClick={() => setSelectedId(null)} className="btn-secondary text-xs">
              Clear focus
            </button>
          ) : null}
        </div>
      </div>

      {error ? (
        <div className="card p-8 text-center space-y-3">
          <p className="text-sm font-semibold text-ink">Unable to load service topology</p>
          <p className="text-xs text-inkMuted">{error}</p>
          <button onClick={() => void load()} className="btn-primary text-xs">
            <RefreshCw className="w-3.5 h-3.5" /> Retry
          </button>
        </div>
      ) : loading ? (
        <div className="h-[560px] card animate-pulse" />
      ) : (
        <div className="grid xl:grid-cols-12 gap-5">
          <div className="xl:col-span-9 card p-3 overflow-hidden">
            {viewMode === '3d' ? (
              <Topology3D
                services={services}
                dependencies={deps}
                selectedId={selectedId}
                blastRadius={blastRadius}
                onSelect={setSelectedId}
              />
            ) : (
              <Topology2D
                services={services}
                dependencies={deps}
                selectedId={selectedId}
                blastRadius={blastRadius}
                onSelect={setSelectedId}
              />
            )}
          </div>

          <div className="xl:col-span-3 space-y-4">
            {selected ? (
              <div className="card p-5 space-y-4">
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      {(() => {
                        const Icon = serviceIcon(selected.slug);
                        return (
                          <span className="w-8 h-8 rounded-lg bg-gold-300/12 border border-gold-300/30 text-gold-600 dark:text-gold-300 flex items-center justify-center shrink-0">
                            <Icon className="w-4 h-4" />
                          </span>
                        );
                      })()}
                      <h2 className="text-sm font-bold text-ink leading-tight truncate">{selected.name}</h2>
                    </div>
                  </div>
                  <div className="mt-2 flex items-center justify-between gap-2">
                    <span className="text-[11px] font-mono text-inkFaint">{selected.slug}</span>
                    <HealthBadge health={selected.health_status} />
                  </div>
                  <p className="text-xs text-inkMuted mt-2.5 leading-relaxed">{selected.description}</p>
                </div>

                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div className="p-2.5 rounded-xl bg-surface border border-line">
                    <div className="label-xs">30d Uptime</div>
                    <div className="font-mono font-semibold text-gold-700 dark:text-gold-300 mt-0.5">{selected.uptime_30d}%</div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-surface border border-line">
                    <div className="label-xs">Blast Radius</div>
                    <div className="font-mono font-semibold text-burnt-700 dark:text-burnt-300 mt-0.5">{blastRadius.size} services</div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-surface border border-line">
                    <div className="label-xs">p95 Latency</div>
                    <div className="font-mono font-semibold text-ink mt-0.5">{selected.p95_latency_ms}ms</div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-surface border border-line">
                    <div className="label-xs">Error Rate</div>
                    <div className={`font-mono font-semibold mt-0.5 ${selected.error_rate_pct >= 1 ? 'text-[#B5341E] dark:text-[#FF9E8A]' : 'text-sage-600 dark:text-sage-300'}`}>
                      {selected.error_rate_pct}%
                    </div>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="label-xs flex items-center gap-1">
                    <GitBranch className="w-3 h-3 text-burnt-400" /> Upstream Impacted ({blastRadius.size - 1})
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {[...blastRadius]
                      .filter((id) => id !== selected.id)
                      .map((id) => (
                        <button
                          key={id}
                          onClick={() => setSelectedId(id)}
                          className="text-[11px] px-2 py-0.5 rounded-lg bg-burnt-500/12 border border-burnt-500/35 text-burnt-700 dark:text-burnt-300 hover:bg-burnt-500/20"
                        >
                          {svcMap.get(id)?.name}
                        </button>
                      ))}
                    {blastRadius.size <= 1 ? <span className="text-xs text-inkFaint">Edge entry — no upstream callers.</span> : null}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="label-xs flex items-center gap-1">
                    <Activity className="w-3 h-3 text-gold-400" /> Depends On ({downstream.length})
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {downstream.map((id) => (
                      <button
                        key={id}
                        onClick={() => setSelectedId(id)}
                        className="text-[11px] px-2 py-0.5 rounded-lg bg-gold-300/10 border border-gold-300/30 text-gold-700 dark:text-gold-200 hover:bg-gold-300/20"
                      >
                        {svcMap.get(id)?.name}
                      </button>
                    ))}
                    {downstream.length === 0 ? <span className="text-xs text-inkFaint">Leaf datastore.</span> : null}
                  </div>
                </div>

                <div className="space-y-2 pt-2 border-t border-line">
                  <div className="label-xs">Recent Deployments</div>
                  {deployments.length === 0 ? (
                    <div className="text-xs text-inkFaint">No deployments recorded.</div>
                  ) : (
                    deployments.slice(0, 3).map((d) => (
                      <div key={d.id} className="p-2.5 rounded-xl bg-surface border border-line text-xs space-y-0.5">
                        <div className="flex items-center justify-between font-mono text-[10.5px]">
                          <span className="text-accent">{d.branch}</span>
                          <span className="text-inkFaint">{d.commit_sha.slice(0, 7)}</span>
                        </div>
                        <div className="text-ink leading-snug">{d.commit_message}</div>
                        <div className="text-[10px] text-inkFaint">
                          {d.author_name} · {timeAgo(d.deployed_at)}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            ) : (
              <div className="card p-4 space-y-3">
                <div>
                  <div className="text-sm font-semibold text-ink">Service Inspector</div>
                  <p className="text-xs text-inkMuted mt-0.5 leading-relaxed">
                    Click any service module on the canvas or pick below to inspect blast radius, telemetry &amp; recent deploys.
                  </p>
                </div>
                <div className="divide-y divide-line border border-line rounded-xl overflow-hidden">
                  {services.length === 0 ? (
                    <div className="px-3 py-6 text-center text-xs text-inkFaint">No services yet.</div>
                  ) : (
                  services.map((s) => (
                    <button
                      key={s.id}
                      onClick={() => setSelectedId(s.id)}
                      className="w-full px-3 py-2 flex items-center justify-between gap-2 text-xs hover:bg-panelHover transition-colors text-left"
                    >
                      <span className="font-medium text-ink truncate">{s.name}</span>
                      <HealthBadge health={s.health_status} />
                    </button>
                  ))
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
