import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { healthAccent, serviceIcon } from './Topology3D';
import type { ServiceDependency, ServiceItem } from '../../types';

interface Props {
  services: ServiceItem[];
  dependencies: ServiceDependency[];
  selectedId: string | null;
  blastRadius: Set<string>;
  onSelect: (id: string | null) => void;
}

const LANES = [
  { key: 'tier-0', code: 'TIER 0', title: 'Edge & Ingress', desc: 'Global PoPs, WAF & authoritative DNS' },
  { key: 'tier-1', code: 'TIER 1', title: 'Core Control Plane', desc: 'Identity, checkout & workflow orchestration' },
  { key: 'tier-2', code: 'TIER 2', title: 'Data & Storage', desc: 'Distributed state, analytics & relational stores' },
] as const;

interface EdgePath {
  id: string;
  d: string;
  type: ServiceDependency['dependency_type'];
  sourceId: string;
  targetId: string;
  mx: number;
  my: number;
}

export function Topology2D({ services, dependencies, selectedId, blastRadius, onSelect }: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const nodeRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [edges, setEdges] = useState<EdgePath[]>([]);
  const [size, setSize] = useState({ w: 800, h: 540 });
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [filter, setFilter] = useState<'all' | 'impacted' | 'healthy'>('all');

  const activeId = hoveredId ?? selectedId;

  const focusedSet = useMemo(() => {
    if (!activeId) return null;
    if (activeId === selectedId && blastRadius.size > 0) return blastRadius;
    const set = new Set<string>([activeId]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const d of dependencies) {
        if (set.has(d.target_service_id) && !set.has(d.source_service_id)) {
          set.add(d.source_service_id);
          changed = true;
        }
      }
    }
    return set;
  }, [activeId, selectedId, blastRadius, dependencies]);

  const byTier = useMemo(() => {
    const map: Record<string, ServiceItem[]> = { 'tier-0': [], 'tier-1': [], 'tier-2': [] };
    for (const s of services) (map[s.tier] ?? map['tier-1']).push(s);
    return map;
  }, [services]);

  const computeEdges = useCallback(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const wr = wrap.getBoundingClientRect();
    setSize({ w: wr.width, h: wr.height });

    // Count shared vertical ports per node so multiple connectors fan out cleanly across 22%..78% of card width
    const outGroups = new Map<string, string[]>();
    const inGroups = new Map<string, string[]>();
    for (const dep of dependencies) {
      const srcEl = nodeRefs.current[dep.source_service_id];
      const tgtEl = nodeRefs.current[dep.target_service_id];
      if (!srcEl || !tgtEl) continue;
      if (Math.abs(srcEl.getBoundingClientRect().top - tgtEl.getBoundingClientRect().top) < 30) continue;
      outGroups.set(dep.source_service_id, [...(outGroups.get(dep.source_service_id) ?? []), dep.id]);
      inGroups.set(dep.target_service_id, [...(inGroups.get(dep.target_service_id) ?? []), dep.id]);
    }
    const slotFrac = (list: string[] | undefined, id: string) => {
      if (!list || list.length <= 1) return 0.5;
      const i = list.indexOf(id);
      return 0.24 + (i / (list.length - 1)) * 0.52;
    };

    const out: EdgePath[] = [];
    for (const dep of dependencies) {
      const srcEl = nodeRefs.current[dep.source_service_id];
      const tgtEl = nodeRefs.current[dep.target_service_id];
      if (!srcEl || !tgtEl) continue;
      const sr = srcEl.getBoundingClientRect();
      const tr = tgtEl.getBoundingClientRect();

      const sameRow = Math.abs(sr.top - tr.top) < 30;
      let sx: number, sy: number, tx: number, ty: number, d: string, mx: number, my: number;

      if (sameRow) {
        const leftToRight = sr.left < tr.left;
        sx = (leftToRight ? sr.right : sr.left) - wr.left;
        sy = sr.top + sr.height / 2 - wr.top;
        tx = (leftToRight ? tr.left : tr.right) - wr.left;
        ty = tr.top + tr.height / 2 - wr.top;
        mx = (sx + tx) / 2;
        my = sy - 14;
        d = `M ${sx} ${sy} Q ${mx} ${my} ${tx} ${ty}`;
      } else {
        const goingDown = sr.top < tr.top;
        sx = sr.left + sr.width * slotFrac(outGroups.get(dep.source_service_id), dep.id) - wr.left;
        sy = (goingDown ? sr.bottom : sr.top) - wr.top;
        tx = tr.left + tr.width * slotFrac(inGroups.get(dep.target_service_id), dep.id) - wr.left;
        ty = (goingDown ? tr.top : tr.bottom) - wr.top;
        const dy = Math.max(26, Math.abs(ty - sy) * 0.5) * (goingDown ? 1 : -1);
        d = `M ${sx} ${sy} C ${sx} ${sy + dy}, ${tx} ${ty - dy}, ${tx} ${ty}`;
        mx = (sx + tx) / 2;
        my = (sy + ty) / 2;
      }

      out.push({ id: dep.id, d, type: dep.dependency_type, sourceId: dep.source_service_id, targetId: dep.target_service_id, mx, my });
    }
    setEdges(out);
  }, [dependencies]);

  useLayoutEffect(() => {
    computeEdges();
  }, [computeEdges, services, filter]);

  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const ro = new ResizeObserver(() => computeEdges());
    ro.observe(wrap);
    const timer = window.setTimeout(computeEdges, 120);
    return () => {
      ro.disconnect();
      window.clearTimeout(timer);
    };
  }, [computeEdges]);

  const impactedCount = services.filter((s) => s.health_status !== 'healthy').length;
  const healthyCount = services.length - impactedCount;

  return (
    <div className="space-y-3">
      {/* Toolbar & legend */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <div className="inline-flex items-center gap-1 p-0.5 rounded-lg bg-surface border border-line">
          {(
            [
              { id: 'all', label: `All (${services.length})` },
              { id: 'impacted', label: `Impacted (${impactedCount})` },
              { id: 'healthy', label: `Healthy (${healthyCount})` },
            ] as const
          ).map((f) => (
            <button
              key={f.id}
              onClick={() => setFilter(f.id)}
              className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors ${
                filter === f.id
                  ? 'bg-gold-300/20 text-gold-700 dark:text-gold-200 border border-gold-300/35'
                  : 'text-inkMuted hover:text-ink'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-3 text-[10.5px] font-mono text-inkMuted">
          <span className="flex items-center gap-1.5">
            <span className="w-3.5 h-[2px] bg-gold-400 rounded-full" /> sync RPC
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-3.5 h-[2px] bg-burnt-500 rounded-full" /> database
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-3.5 h-[2px] border-t-2 border-dashed border-gold-500" /> async queue
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-3.5 h-[2px] bg-sage-400 rounded-full" /> cache
          </span>
        </div>
      </div>

      {/* Architectural Swimlane Canvas */}
      <div
        ref={wrapRef}
        className="relative rounded-xl border border-line bg-surface dark:bg-[#110B08] p-3.5 sm:p-4 overflow-x-auto grid-bg"
      >
        <div className="flex flex-col gap-7 min-w-[660px]">
          {LANES.map((lane) => {
            const list = byTier[lane.key];
            const laneOut = list.filter((s) => s.health_status === 'outage').length;
            const laneDeg = list.filter((s) => s.health_status === 'degraded').length;

            return (
              <div
                key={lane.key}
                className="relative rounded-xl border border-line/80 bg-panel/55 dark:bg-[#19110C]/55 p-3"
              >
                <div className="relative z-20 flex items-center justify-between gap-2 mb-2.5">
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded bg-gold-300/15 text-gold-700 dark:text-gold-300 border border-gold-300/30">
                      {lane.code}
                    </span>
                    <span className="text-xs font-semibold text-ink">{lane.title}</span>
                    <span className="text-[11px] text-inkFaint hidden sm:inline">— {lane.desc}</span>
                  </div>
                  <div className="flex items-center gap-1.5 text-[10px] font-mono">
                    {laneOut > 0 && (
                      <span className="px-2 py-0.5 rounded bg-[#F06449]/15 text-[#B5341E] dark:text-[#FF9E8A] border border-[#F06449]/35">
                        {laneOut} outage
                      </span>
                    )}
                    {laneDeg > 0 && (
                      <span className="px-2 py-0.5 rounded bg-burnt-500/15 text-burnt-700 dark:text-burnt-300 border border-burnt-500/35">
                        {laneDeg} degraded
                      </span>
                    )}
                    {list.length === 0 ? (
                      <span className="px-2 py-0.5 rounded bg-subtle text-inkFaint border border-line">
                        0 services
                      </span>
                    ) : laneOut === 0 && laneDeg === 0 ? (
                      <span className="px-2 py-0.5 rounded bg-sage-400/15 text-sage-600 dark:text-sage-300 border border-sage-400/30">
                        all healthy
                      </span>
                    ) : null}
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-5 relative z-20">
                  {list.map((s) => {
                    const Icon = serviceIcon(s.slug);
                    const acc = healthAccent(s.health_status);
                    const isSel = selectedId === s.id;
                    const filterDim =
                      (filter === 'impacted' && s.health_status === 'healthy') ||
                      (filter === 'healthy' && s.health_status !== 'healthy');
                    const focusDim = focusedSet !== null && !focusedSet.has(s.id);
                    const inBlast = focusedSet !== null && focusedSet.has(s.id) && !isSel;

                    return (
                      <button
                        key={s.id}
                        ref={(el) => {
                          nodeRefs.current[s.id] = el;
                        }}
                        onClick={() => onSelect(isSel ? null : s.id)}
                        onMouseEnter={() => setHoveredId(s.id)}
                        onMouseLeave={() => setHoveredId((prev) => (prev === s.id ? null : prev))}
                        style={{
                          borderColor: isSel ? '#E5C585' : inBlast ? '#E8813E' : undefined,
                        }}
                        className={`relative rounded-xl border bg-panel p-3 text-left transition-all duration-200 hover:-translate-y-0.5 shadow-sm hover:shadow-md ${
                          isSel
                            ? 'ring-2 ring-gold-300/40'
                            : inBlast
                              ? 'ring-1 ring-burnt-400/40'
                              : 'border-line hover:border-lineStrong'
                        } ${filterDim || focusDim ? 'opacity-25' : 'opacity-100'}`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0 border"
                              style={{
                                backgroundColor: `rgba(${acc.rgb}, 0.13)`,
                                borderColor: `rgba(${acc.rgb}, 0.36)`,
                                color: s.health_status === 'healthy' ? '#C99B49' : acc.hex,
                              }}
                            >
                              <Icon className="w-3.5 h-3.5" />
                            </span>
                            <div className="min-w-0">
                              <div className="text-xs font-bold text-ink truncate">{s.name}</div>
                              <div className="text-[10px] font-mono text-inkFaint truncate">{s.slug}</div>
                            </div>
                          </div>
                          <span
                            className={`w-2 h-2 rounded-full shrink-0 mt-1 ${s.health_status !== 'healthy' ? 'animate-pulseDot' : ''}`}
                            style={{ backgroundColor: acc.hex }}
                            title={acc.label}
                          />
                        </div>

                        <div className="mt-2.5 pt-2 border-t border-line grid grid-cols-3 gap-1 text-[10px] font-mono tabular-nums">
                          <div>
                            <div className="text-[8.5px] text-inkFaint uppercase">p95</div>
                            <div className="text-ink font-semibold">{s.p95_latency_ms}ms</div>
                          </div>
                          <div>
                            <div className="text-[8.5px] text-inkFaint uppercase">err</div>
                            <div className={`font-semibold ${s.error_rate_pct >= 1 ? 'text-[#B5341E] dark:text-[#FF9E8A]' : 'text-ink'}`}>
                              {s.error_rate_pct}%
                            </div>
                          </div>
                          <div className="text-right">
                            <div className="text-[8.5px] text-inkFaint uppercase">30d</div>
                            <div className="text-gold-700 dark:text-gold-300 font-semibold">{s.uptime_30d}%</div>
                          </div>
                        </div>

                        {(s.open_incidents ?? 0) > 0 && (
                          <span className="absolute -top-2 -right-2 px-1.5 h-5 rounded-full bg-gradient-to-br from-[#F06449] to-burnt-600 text-[#FFF8F2] text-[10px] font-mono font-bold flex items-center justify-center shadow">
                            {s.open_incidents} open
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>

        {/* Dynamic cubic-Bezier SVG connector layer sitting cleanly BEHIND z-20 cards and ABOVE lane backgrounds */}
        <svg
          width={size.w}
          height={size.h}
          className="pointer-events-none absolute inset-0 z-10 overflow-visible"
        >
          <defs>
            <marker id="bp-arr-gold" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
              <path d="M 0 1 L 9 5 L 0 9 z" fill="#C99B49" />
            </marker>
            <marker id="bp-arr-amber" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto">
              <path d="M 0 1 L 9 5 L 0 9 z" fill="#E8813E" />
            </marker>
            <marker id="bp-arr-sage" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
              <path d="M 0 1 L 9 5 L 0 9 z" fill="#5CB88A" />
            </marker>
          </defs>

          {edges.map((e) => {
            const inFocus = focusedSet !== null && focusedSet.has(e.sourceId) && focusedSet.has(e.targetId);
            const isDim = focusedSet !== null && !inFocus;
            const stroke = inFocus
              ? '#E8813E'
              : e.type === 'database'
                ? '#D46A28'
                : e.type === 'cache'
                  ? '#5CB88A'
                  : '#C99B49';
            const marker = inFocus
              ? 'url(#bp-arr-amber)'
              : e.type === 'database'
                ? 'url(#bp-arr-amber)'
                : e.type === 'cache'
                  ? 'url(#bp-arr-sage)'
                  : 'url(#bp-arr-gold)';

            return (
              <g key={e.id} style={{ opacity: isDim ? 0.1 : inFocus ? 1 : 0.6, transition: 'opacity 180ms ease' }}>
                {inFocus && <path d={e.d} fill="none" stroke="rgba(232, 129, 62, 0.34)" strokeWidth={7} />}
                <path
                  d={e.d}
                  fill="none"
                  stroke={stroke}
                  strokeWidth={inFocus ? 2.2 : 1.4}
                  strokeDasharray={e.type === 'async' ? '5 4' : undefined}
                  markerEnd={marker}
                />
                {inFocus && (
                  <circle r="3" fill="#FFF7E2">
                    <animateMotion dur="1.4s" repeatCount="indefinite" path={e.d} />
                  </circle>
                )}
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}
