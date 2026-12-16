import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Cpu,
  Database,
  Globe,
  HardDrive,
  KeyRound,
  Pause,
  Play,
  Radio,
  RotateCcw,
  Server,
  Shield,
  ShoppingBag,
  Workflow,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { ServiceDependency, ServiceHealth, ServiceItem } from '../../types';

interface Props {
  services: ServiceItem[];
  dependencies: ServiceDependency[];
  selectedId: string | null;
  blastRadius: Set<string>;
  onSelect: (id: string | null) => void;
}

type Vec3 = [number, number, number];

export function serviceIcon(slug: string) {
  const s = slug.toLowerCase();
  if (s.includes('edge') || s.includes('proxy') || s.includes('gateway') || s.includes('cdn')) return Globe;
  if (s.includes('waf') || s.includes('sec')) return Shield;
  if (s.includes('dns')) return Radio;
  if (s.includes('auth') || s.includes('iam')) return KeyRound;
  if (s.includes('checkout') || s.includes('order')) return ShoppingBag;
  if (s.includes('workflow') || s.includes('enactor') || s.includes('worker')) return Workflow;
  if (s.includes('clickhouse') || s.includes('postgres') || s.includes('sql')) return Database;
  if (s.includes('dynamo') || s.includes('store') || s.includes('redis') || s.includes('s3')) return HardDrive;
  if (s.includes('ai') || s.includes('compute')) return Cpu;
  return Server;
}

export function healthAccent(h: ServiceHealth) {
  if (h === 'outage') {
    return {
      hex: '#F06449',
      rgb: '240, 100, 73',
      badge: 'bg-[#F06449]/18 text-[#FF9E8A] border-[#F06449]/50',
      border: 'rgba(240, 100, 73, 0.72)',
      bg: 'linear-gradient(160deg, rgba(66, 23, 16, 0.92) 0%, rgba(28, 12, 9, 0.94) 100%)',
      label: 'Outage',
    };
  }
  if (h === 'degraded') {
    return {
      hex: '#E8813E',
      rgb: '232, 129, 62',
      badge: 'bg-burnt-500/18 text-burnt-300 border-burnt-500/50',
      border: 'rgba(232, 129, 62, 0.65)',
      bg: 'linear-gradient(160deg, rgba(60, 32, 14, 0.92) 0%, rgba(26, 15, 9, 0.94) 100%)',
      label: 'Degraded',
    };
  }
  if (h === 'maintenance') {
    return {
      hex: '#A89480',
      rgb: '168, 148, 128',
      badge: 'bg-mocha-500/20 text-[#C8B5A2] border-mocha-500/45',
      border: 'rgba(168, 148, 128, 0.48)',
      bg: 'linear-gradient(160deg, rgba(44, 34, 27, 0.9) 0%, rgba(22, 16, 12, 0.92) 100%)',
      label: 'Maint.',
    };
  }
  return {
    hex: '#5CB88A',
    rgb: '92, 184, 138',
    badge: 'bg-sage-400/15 text-sage-300 border-sage-400/40',
    border: 'rgba(229, 197, 133, 0.42)',
    bg: 'linear-gradient(160deg, rgba(42, 31, 22, 0.92) 0%, rgba(20, 14, 10, 0.95) 100%)',
    label: 'Healthy',
  };
}

function project(p: Vec3, yaw: number, pitch: number, zoom: number, cx: number, cy: number) {
  const cyaw = Math.cos(yaw);
  const syaw = Math.sin(yaw);
  const x1 = p[0] * cyaw + p[2] * syaw;
  const z1 = -p[0] * syaw + p[2] * cyaw;

  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  const y2 = p[1] * cp - z1 * sp;
  const z2 = p[1] * sp + z1 * cp;

  const fov = 920;
  const dist = 740;
  const scale = (fov / (dist + z2)) * zoom;
  return { x: cx + x1 * scale, y: cy - y2 * scale, z: z2, scale };
}

const TIERS = [
  { key: 'tier-0', y: 120, code: '01', label: 'EDGE', rim: 'rgba(229, 197, 133, 0.44)', fill: 'rgba(34, 24, 17, 0.56)' },
  { key: 'tier-1', y: 0, code: '02', label: 'CORE', rim: 'rgba(232, 129, 62, 0.38)', fill: 'rgba(28, 19, 13, 0.54)' },
  { key: 'tier-2', y: -120, code: '03', label: 'DATA', rim: 'rgba(186, 142, 98, 0.4)', fill: 'rgba(24, 17, 12, 0.58)' },
] as const;

const DECK_HW = 285;
const DECK_HD = 112;

export function Topology3D({ services, dependencies, selectedId, blastRadius, onSelect }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const cardRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const tierLabelRefs = useRef<Record<string, HTMLDivElement | null>>({});

  const [autoOrbit, setAutoOrbit] = useState(true);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [preset, setPreset] = useState<'iso' | 'front' | 'high'>('iso');

  const autoRef = useRef(true);
  autoRef.current = autoOrbit;

  // Current + target camera for silky damped interpolation
  const camRef = useRef({
    yaw: -0.28,
    pitch: 0.38,
    zoom: 0.86,
    tyaw: -0.28,
    tpitch: 0.38,
    tzoom: 0.86,
    dragging: false,
    lx: 0,
    ly: 0,
  });

  const activeFocusId = hoveredId ?? selectedId;

  // Direct + transitive upstream highlight when focused
  const focusedSet = useMemo(() => {
    if (!activeFocusId) return null;
    if (activeFocusId === selectedId && blastRadius.size > 0) return blastRadius;
    const set = new Set<string>([activeFocusId]);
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
  }, [activeFocusId, selectedId, blastRadius, dependencies]);

  const dataRef = useRef({ services, dependencies, focusedSet, activeFocusId });
  dataRef.current = { services, dependencies, focusedSet, activeFocusId };

  const applyPreset = (p: 'iso' | 'front' | 'high') => {
    setPreset(p);
    setAutoOrbit(false);
    if (p === 'iso') {
      camRef.current.tyaw = -0.28;
      camRef.current.tpitch = 0.38;
      camRef.current.tzoom = 0.86;
    } else if (p === 'front') {
      camRef.current.tyaw = 0.0;
      camRef.current.tpitch = 0.18;
      camRef.current.tzoom = 0.86;
    } else {
      camRef.current.tyaw = -0.2;
      camRef.current.tpitch = 0.68;
      camRef.current.tzoom = 0.84;
    }
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let raf = 0;
    let t = 0;

    const resize = () => {
      const rect = container.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.floor(rect.width * dpr));
      canvas.height = Math.max(1, Math.floor(rect.height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(container);

    const draw = () => {
      t += 0.016;
      const rect = container.getBoundingClientRect();
      const w = rect.width;
      const h = rect.height;
      const cx = w / 2 + 28;
      const cy = h / 2 + 24;
      const responsiveScale = Math.min(1.04, Math.max(0.68, w / 860));

      const cam = camRef.current;
      if (!cam.dragging && autoRef.current) {
        // Gentle architectural sway instead of dizzying infinite spin so cards remain effortless to read
        cam.tyaw = -0.24 + Math.sin(t * 0.28) * 0.18;
        cam.tpitch = 0.38 + Math.cos(t * 0.21) * 0.035;
      }
      cam.yaw += (cam.tyaw - cam.yaw) * 0.08;
      cam.pitch += (cam.tpitch - cam.pitch) * 0.08;
      cam.zoom += (cam.tzoom - cam.zoom) * 0.1;

      const z = cam.zoom * responsiveScale;
      ctx.clearRect(0, 0, w, h);

      // Rich warm studio lighting backdrop
      const spot = ctx.createRadialGradient(cx, cy - 20, 30, cx, cy, Math.max(w, h) * 0.65);
      spot.addColorStop(0, 'rgba(212, 106, 40, 0.13)');
      spot.addColorStop(0.45, 'rgba(229, 197, 133, 0.05)');
      spot.addColorStop(1, 'rgba(8, 5, 3, 0)');
      ctx.fillStyle = spot;
      ctx.fillRect(0, 0, w, h);

      // 4 subtle architectural vertical corner pillars joining bottom & top decks
      const cornersXZ: Array<[number, number]> = [
        [-DECK_HW, -DECK_HD],
        [DECK_HW, -DECK_HD],
        [DECK_HW, DECK_HD],
        [-DECK_HW, DECK_HD],
      ];
      ctx.lineWidth = 0.9;
      for (const [px, pz] of cornersXZ) {
        const top = project([px, TIERS[0].y, pz], cam.yaw, cam.pitch, z, cx, cy);
        const bot = project([px, TIERS[2].y, pz], cam.yaw, cam.pitch, z, cx, cy);
        const g = ctx.createLinearGradient(top.x, top.y, bot.x, bot.y);
        g.addColorStop(0, 'rgba(229, 197, 133, 0.22)');
        g.addColorStop(0.5, 'rgba(212, 106, 40, 0.12)');
        g.addColorStop(1, 'rgba(229, 197, 133, 0.22)');
        ctx.strokeStyle = g;
        ctx.beginPath();
        ctx.moveTo(top.x, top.y);
        ctx.lineTo(bot.x, bot.y);
        ctx.stroke();
      }

      // Draw 3 extruded frosted-glass tier decks (bottom to top)
      for (let ti = TIERS.length - 1; ti >= 0; ti--) {
        const tier = TIERS[ti];
        const thick = 6;
        const topC = cornersXZ.map(([x, zz]) => project([x, tier.y, zz], cam.yaw, cam.pitch, z, cx, cy));
        const botC = cornersXZ.map(([x, zz]) => project([x, tier.y - thick, zz], cam.yaw, cam.pitch, z, cx, cy));

        // Subtle soft drop shadow below each deck
        ctx.save();
        ctx.beginPath();
        const sh = cornersXZ.map(([x, zz]) => project([x, tier.y - 18, zz], cam.yaw, cam.pitch, z, cx, cy));
        ctx.moveTo(sh[0].x, sh[0].y);
        for (let i = 1; i < 4; i++) ctx.lineTo(sh[i].x, sh[i].y);
        ctx.closePath();
        ctx.fillStyle = 'rgba(0, 0, 0, 0.28)';
        ctx.filter = 'blur(8px)';
        ctx.fill();
        ctx.restore();

        // Extruded front/side glass thickness edges
        for (let i = 0; i < 4; i++) {
          const j = (i + 1) % 4;
          ctx.beginPath();
          ctx.moveTo(topC[i].x, topC[i].y);
          ctx.lineTo(topC[j].x, topC[j].y);
          ctx.lineTo(botC[j].x, botC[j].y);
          ctx.lineTo(botC[i].x, botC[i].y);
          ctx.closePath();
          ctx.fillStyle = i % 2 === 0 ? 'rgba(68, 49, 34, 0.42)' : 'rgba(42, 30, 20, 0.45)';
          ctx.fill();
        }

        // Deck top frosted plane
        ctx.beginPath();
        ctx.moveTo(topC[0].x, topC[0].y);
        for (let i = 1; i < 4; i++) ctx.lineTo(topC[i].x, topC[i].y);
        ctx.closePath();
        const deckGrad = ctx.createLinearGradient(topC[0].x, topC[0].y, topC[2].x, topC[2].y);
        deckGrad.addColorStop(0, tier.fill);
        deckGrad.addColorStop(1, 'rgba(14, 9, 6, 0.72)');
        ctx.fillStyle = deckGrad;
        ctx.fill();

        // Internal architectural gridlines
        ctx.strokeStyle = 'rgba(229, 197, 133, 0.06)';
        ctx.lineWidth = 0.75;
        for (let gx = -2; gx <= 2; gx++) {
          const x = (gx / 3) * DECK_HW;
          const a = project([x, tier.y, -DECK_HD], cam.yaw, cam.pitch, z, cx, cy);
          const b = project([x, tier.y, DECK_HD], cam.yaw, cam.pitch, z, cx, cy);
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
        }
        for (const gz of [-0.45, 0, 0.45]) {
          const zz = gz * DECK_HD;
          const a = project([-DECK_HW, tier.y, zz], cam.yaw, cam.pitch, z, cx, cy);
          const b = project([DECK_HW, tier.y, zz], cam.yaw, cam.pitch, z, cx, cy);
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
        }

        // Crisp metallic rim
        ctx.beginPath();
        ctx.moveTo(topC[0].x, topC[0].y);
        for (let i = 1; i < 4; i++) ctx.lineTo(topC[i].x, topC[i].y);
        ctx.closePath();
        ctx.strokeStyle = tier.rim;
        ctx.lineWidth = 1.2;
        ctx.stroke();

        // Anchor floating tier label badge cleanly in the left gutter
        const lblEl = tierLabelRefs.current[tier.key];
        if (lblEl) {
          const lp = project([-DECK_HW, tier.y + 18, 0], cam.yaw, cam.pitch, z, cx, cy);
          lblEl.style.transform = `translate3d(14px, ${(lp.y - 11).toFixed(1)}px, 0)`;
          lblEl.style.opacity = w < 640 ? '0' : '1';
        }
      }

      // Compute clean staggered 3D node positions per tier
      const { services: svcs, dependencies: deps, focusedSet: fSet, activeFocusId: focusId } = dataRef.current;
      const byTier: Record<string, ServiceItem[]> = { 'tier-0': [], 'tier-1': [], 'tier-2': [] };
      for (const s of svcs) (byTier[s.tier] ?? byTier['tier-1']).push(s);

      const pos3d = new Map<string, Vec3>();
      for (const tier of TIERS) {
        const list = byTier[tier.key];
        const count = list.length;
        list.forEach((s, i) => {
          const spreadX = count === 1 ? 0 : (i / (count - 1) - 0.5) * 390;
          const zOff = count >= 3 ? (i === 1 ? 42 : -28) : 0;
          pos3d.set(s.id, [spreadX, tier.y, zOff]);
        });
      }

      // Draw glowing circular plinths + pulsing shockwaves on the glass decks
      for (const s of svcs) {
        const p = pos3d.get(s.id);
        if (!p) continue;
        const pr = project(p, cam.yaw, cam.pitch, z, cx, cy);
        const acc = healthAccent(s.health_status);
        const isDim = fSet !== null && !fSet.has(s.id);
        const isSel = focusId === s.id;

        ctx.save();
        ctx.globalAlpha = isDim ? 0.16 : 1;

        // Soft glowing plinth disc
        const rx = 44 * pr.scale;
        const ry = 17 * pr.scale * Math.max(0.55, Math.sin(cam.pitch + 0.15));
        const glow = ctx.createRadialGradient(pr.x, pr.y, 1, pr.x, pr.y, rx * 1.35);
        glow.addColorStop(0, `rgba(${acc.rgb}, ${isSel ? 0.55 : 0.34})`);
        glow.addColorStop(0.6, `rgba(${acc.rgb}, 0.08)`);
        glow.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.ellipse(pr.x, pr.y, rx * 1.35, ry * 1.45, 0, 0, Math.PI * 2);
        ctx.fill();

        // Plinth metallic ring
        ctx.strokeStyle = isSel ? 'rgba(245, 216, 154, 0.9)' : `rgba(${acc.rgb}, 0.55)`;
        ctx.lineWidth = isSel ? 1.8 : 1.1;
        ctx.beginPath();
        ctx.ellipse(pr.x, pr.y, rx * 0.72, ry * 0.72, 0, 0, Math.PI * 2);
        ctx.stroke();

        // Thin vertical tether riser from plinth to floating card
        const topRiser = project([p[0], p[1] + 22, p[2]], cam.yaw, cam.pitch, z, cx, cy);
        ctx.strokeStyle = isSel ? 'rgba(245, 216, 154, 0.7)' : `rgba(${acc.rgb}, 0.4)`;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(pr.x, pr.y);
        ctx.lineTo(topRiser.x, topRiser.y);
        ctx.stroke();

        // Radar ripple for outage/selected nodes
        if (s.health_status === 'outage' || isSel) {
          const wave = (t * 0.95 + (s.slug.length % 3) * 0.33) % 1;
          ctx.strokeStyle = isSel ? `rgba(229, 197, 133, ${(1 - wave) * 0.75})` : `rgba(240, 100, 73, ${(1 - wave) * 0.75})`;
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.ellipse(pr.x, pr.y, rx * (0.72 + wave * 1.1), ry * (0.72 + wave * 1.1), 0, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.restore();
      }

      // Draw smooth glowing 3D fiber-optic conduits + comet-tail packets
      deps.forEach((d, idx) => {
        const pa = pos3d.get(d.source_service_id);
        const pb = pos3d.get(d.target_service_id);
        if (!pa || !pb) return;

        const inFocus = fSet !== null && fSet.has(d.source_service_id) && fSet.has(d.target_service_id);
        const isDim = fSet !== null && !inFocus;

        const a = project([pa[0], pa[1] + 10, pa[2]], cam.yaw, cam.pitch, z, cx, cy);
        const b = project([pb[0], pb[1] + 10, pb[2]], cam.yaw, cam.pitch, z, cx, cy);

        // Smooth S-curve control points projecting vertically from decks
        const midY = (a.y + b.y) / 2;
        const c1x = a.x + (b.x - a.x) * 0.14;
        const c1y = a.y + (midY - a.y) * 1.15;
        const c2x = b.x - (b.x - a.x) * 0.14;
        const c2y = b.y + (midY - b.y) * 1.15;

        const baseColor = inFocus
          ? '#E8813E'
          : d.dependency_type === 'database'
            ? '#D46A28'
            : d.dependency_type === 'cache'
              ? '#5CB88A'
              : '#E5C585';

        ctx.save();
        ctx.globalAlpha = isDim ? 0.08 : inFocus ? 0.96 : 0.46;

        // Soft outer fiber bloom when focused
        if (inFocus) {
          ctx.strokeStyle = 'rgba(232, 129, 62, 0.32)';
          ctx.lineWidth = 6;
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.bezierCurveTo(c1x, c1y, c2x, c2y, b.x, b.y);
          ctx.stroke();
        }

        // Core fiber spline
        ctx.strokeStyle = baseColor;
        ctx.lineWidth = inFocus ? 2.1 : 1.15;
        if (d.dependency_type === 'async') ctx.setLineDash([5, 5]);
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.bezierCurveTo(c1x, c1y, c2x, c2y, b.x, b.y);
        ctx.stroke();
        ctx.setLineDash([]);

        // Animated traveling packet(s)
        const packets = inFocus ? 2 : 1;
        for (let k = 0; k < packets; k++) {
          const u = (t * (inFocus ? 0.52 : 0.24) + idx * 0.17 + k * 0.5) % 1;
          const inv = 1 - u;
          const px = inv ** 3 * a.x + 3 * inv ** 2 * u * c1x + 3 * inv * u ** 2 * c2x + u ** 3 * b.x;
          const py = inv ** 3 * a.y + 3 * inv ** 2 * u * c1y + 3 * inv * u ** 2 * c2y + u ** 3 * b.y;
          const pr = inFocus ? 5.2 : 3.4;
          const pg = ctx.createRadialGradient(px, py, 0, px, py, pr);
          pg.addColorStop(0, '#FFF8E8');
          pg.addColorStop(0.45, baseColor);
          pg.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = pg;
          ctx.beginPath();
          ctx.arc(px, py, pr, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      });

      // Position crisp React glass service module cards directly via transform (60fps, zero React re-renders)
      for (let i = 0; i < svcs.length; i++) {
        const s = svcs[i];
        const el = cardRefs.current[s.id];
        const p = pos3d.get(s.id);
        if (!el || !p) continue;
        const bob = Math.sin(t * 1.9 + i * 0.9) * 2.4;
        const pr = project([p[0], p[1] + 44 + bob, p[2]], cam.yaw, cam.pitch, z, cx, cy);
        const cardScale = Math.max(0.72, Math.min(1.06, pr.scale * 0.92));
        const depthZ = Math.round(1000 - pr.z);
        el.style.transform = `translate3d(${pr.x.toFixed(1)}px, ${pr.y.toFixed(1)}px, 0) translate(-50%, -50%) scale(${cardScale.toFixed(3)})`;
        el.style.zIndex = String(focusId === s.id ? 2000 : depthZ);
      }

      raf = requestAnimationFrame(draw);
    };

    raf = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, []);

  const onDown = (e: React.PointerEvent) => {
    // Allow clicking directly on floating service cards and HUD controls without stealing pointer capture
    if ((e.target as HTMLElement).closest('button, a, input, select, [data-node], [data-hud]')) return;
    camRef.current.dragging = true;
    camRef.current.lx = e.clientX;
    camRef.current.ly = e.clientY;
    setAutoOrbit(false);
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onMove = (e: React.PointerEvent) => {
    if (!camRef.current.dragging) return;
    const dx = e.clientX - camRef.current.lx;
    const dy = e.clientY - camRef.current.ly;
    camRef.current.lx = e.clientX;
    camRef.current.ly = e.clientY;
    camRef.current.tyaw += dx * 0.006;
    camRef.current.tpitch = Math.max(0.14, Math.min(0.95, camRef.current.tpitch + dy * 0.005));
  };
  const onUp = () => {
    camRef.current.dragging = false;
  };
  const onWheel = (e: React.WheelEvent) => {
    camRef.current.tzoom = Math.max(0.68, Math.min(1.42, camRef.current.tzoom - e.deltaY * 0.0007));
  };

  const outageCount = services.filter((s) => s.health_status === 'outage').length;
  const degradedCount = services.filter((s) => s.health_status === 'degraded').length;

  return (
    <div
      ref={containerRef}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
      onWheel={onWheel}
      className="relative w-full h-[560px] rounded-xl bg-gradient-to-b from-[#130D09] via-[#0E0906] to-[#0A0705] border border-gold-300/15 overflow-hidden select-none cursor-grab active:cursor-grabbing"
    >
      {/* Subtle architectural dot backdrop */}
      <div
        className="pointer-events-none absolute inset-0 opacity-45"
        style={{
          backgroundImage: 'radial-gradient(rgba(229, 197, 133, 0.14) 1px, transparent 1px)',
          backgroundSize: '26px 26px',
        }}
      />

      {/* 60fps 3D decks, pillars, plinths & glowing fiber-optic splines */}
      <canvas ref={canvasRef} className="absolute inset-0 w-full h-full block pointer-events-none" />

      {/* Projected Tier Side Badges */}
      {TIERS.map((tier) => (
        <div
          key={tier.key}
          ref={(el) => {
            tierLabelRefs.current[tier.key] = el;
          }}
          className="pointer-events-none absolute top-0 left-0 z-10 flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#140E0A]/85 border border-gold-300/20 backdrop-blur-sm"
        >
          <span className="text-[9.5px] font-mono font-bold text-gold-300">{tier.code}</span>
          <span className="text-[9px] font-mono tracking-[0.12em] text-[#C8B5A2] whitespace-nowrap">{tier.label}</span>
        </div>
      ))}

      {/* Depth-sorted crisp React glass service module cards */}
      {services.map((s) => {
        const Icon = serviceIcon(s.slug);
        const acc = healthAccent(s.health_status);
        const isSel = selectedId === s.id;
        const isDim = focusedSet !== null && !focusedSet.has(s.id);
        const isInBlast = focusedSet !== null && focusedSet.has(s.id) && !isSel;

        return (
          <button
            key={s.id}
            data-node={s.id}
            ref={(el) => {
              cardRefs.current[s.id] = el;
            }}
            onClick={(e) => {
              e.stopPropagation();
              onSelect(isSel ? null : s.id);
            }}
            onMouseEnter={() => setHoveredId(s.id)}
            onMouseLeave={() => setHoveredId((prev) => (prev === s.id ? null : prev))}
            style={{
              background: acc.bg,
              borderColor: isSel ? '#F5D89A' : isInBlast ? '#E8813E' : acc.border,
              boxShadow: isSel
                ? `0 0 0 1px rgba(245, 216, 154, 0.8), 0 18px 40px -10px rgba(${acc.rgb}, 0.65), inset 0 1px 0 rgba(255,255,255,0.18)`
                : `0 14px 30px -12px rgba(0, 0, 0, 0.85), 0 0 18px -8px rgba(${acc.rgb}, 0.35), inset 0 1px 0 rgba(255,255,255,0.08)`,
              opacity: isDim ? 0.24 : 1,
            }}
            className="absolute top-0 left-0 w-[178px] rounded-xl border border-b-2 px-3 py-2 text-left backdrop-blur-md transition-[opacity,box-shadow,border-color] duration-200 cursor-pointer group focus:outline-none"
          >
            {/* Open incident counter badge */}
            {(s.open_incidents ?? 0) > 0 && (
              <span className="absolute -top-2 -right-2 min-w-[20px] h-5 px-1.5 rounded-full bg-gradient-to-br from-[#F06449] to-burnt-600 text-[#FFF8F2] text-[10px] font-mono font-bold flex items-center justify-center shadow-md border border-[#FFD6CC]/40">
                {s.open_incidents}
              </span>
            )}

            <div className="flex items-center gap-2">
              <span
                className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0 border"
                style={{
                  backgroundColor: `rgba(${acc.rgb}, 0.14)`,
                  borderColor: `rgba(${acc.rgb}, 0.38)`,
                  color: s.health_status === 'healthy' ? '#E5C585' : acc.hex,
                }}
              >
                <Icon className="w-3.5 h-3.5" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="text-[11.5px] font-semibold text-[#FAF3EA] truncate leading-tight group-hover:text-gold-200">
                  {s.name}
                </div>
                <div className="flex items-center gap-1 mt-0.5">
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${s.health_status !== 'healthy' ? 'animate-pulseDot' : ''}`}
                    style={{ backgroundColor: acc.hex }}
                  />
                  <span className="text-[9.5px] font-mono text-[#C8B5A2]">{acc.label}</span>
                </div>
              </div>
            </div>

            <div className="mt-2 pt-1.5 border-t border-white/8 flex items-center justify-between text-[9.5px] font-mono tabular-nums text-[#C8B5A2]">
              <span>{s.p95_latency_ms}ms</span>
              <span className={s.error_rate_pct >= 1 ? 'text-[#FF9E8A]' : 'text-[#8E7966]'}>{s.error_rate_pct}% err</span>
              <span className="text-gold-300/90">{s.uptime_30d}%</span>
            </div>
          </button>
        );
      })}

      {/* Empty state guard */}
      {services.length === 0 && (
        <div className="absolute inset-0 flex items-center justify-center text-xs text-inkMuted z-20 px-6 text-center">
          No services registered in this workspace yet.
        </div>
      )}

      {/* Top-left live HUD */}
      <div data-hud className="absolute top-3 left-3 z-[2500] flex flex-wrap items-center gap-1.5 pointer-events-none">
        <span className="px-2.5 py-1 rounded-lg bg-[#140E0A]/90 border border-gold-300/20 text-[10px] font-mono text-[#F6EDE2]">
          {services.length} Services · {dependencies.length} Links
        </span>
        {outageCount > 0 && (
          <span className="px-2 py-1 rounded-lg bg-[#F06449]/15 border border-[#F06449]/40 text-[10px] font-mono text-[#FF9E8A]">
            {outageCount} Outage
          </span>
        )}
        {degradedCount > 0 && (
          <span className="px-2 py-1 rounded-lg bg-burnt-500/15 border border-burnt-500/40 text-[10px] font-mono text-burnt-300">
            {degradedCount} Degraded
          </span>
        )}
      </div>

      {/* Top-right camera angle presets */}
      <div data-hud className="absolute top-3 right-3 z-[2500] flex items-center gap-1 p-1 rounded-lg bg-[#140E0A]/90 border border-gold-300/20 backdrop-blur-md">
        {(
          [
            { id: 'iso', label: 'Isometric' },
            { id: 'front', label: 'Elevation' },
            { id: 'high', label: 'Overhead' },
          ] as const
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => applyPreset(item.id)}
            className={`px-2 py-1 rounded text-[10px] font-mono transition-colors ${
              preset === item.id && !autoOrbit
                ? 'bg-gold-300/20 text-gold-200 border border-gold-300/35'
                : 'text-[#C8B5A2] hover:text-[#FAF3EA]'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* Bottom-left legend */}
      <div data-hud className="absolute bottom-3 left-3 z-[2500] flex flex-wrap items-center gap-3 px-3 py-1.5 rounded-lg bg-[#140E0A]/90 border border-line text-[10px] font-mono text-[#C8B5A2]">
        <span className="flex items-center gap-1.5">
          <span className="w-3 h-[2px] bg-gold-300 rounded-full" /> sync
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-3 h-[2px] bg-burnt-500 rounded-full" /> database
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-3 h-[2px] border-t border-dashed border-gold-300" /> async
        </span>
        <span className="hidden sm:inline text-[#8E7966]">· Drag to orbit · Scroll to zoom · Click card for blast radius</span>
      </div>

      {/* Bottom-right playback & zoom controls */}
      <div data-hud className="absolute bottom-3 right-3 z-[2500] flex items-center gap-1">
        <button
          onClick={() => setAutoOrbit((v) => !v)}
          className="p-1.5 rounded-lg bg-[#140E0A]/90 border border-line text-[#C8B5A2] hover:text-gold-300 hover:border-gold-300/40 transition-colors"
          title={autoOrbit ? 'Pause camera motion' : 'Resume camera motion'}
        >
          {autoOrbit ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
        </button>
        <button
          onClick={() => (camRef.current.tzoom = Math.min(1.42, camRef.current.tzoom + 0.14))}
          className="p-1.5 rounded-lg bg-[#140E0A]/90 border border-line text-[#C8B5A2] hover:text-gold-300 hover:border-gold-300/40 transition-colors"
          title="Zoom in"
        >
          <ZoomIn className="w-3.5 h-3.5" />
        </button>
        <button
          onClick={() => (camRef.current.tzoom = Math.max(0.68, camRef.current.tzoom - 0.14))}
          className="p-1.5 rounded-lg bg-[#140E0A]/90 border border-line text-[#C8B5A2] hover:text-gold-300 hover:border-gold-300/40 transition-colors"
          title="Zoom out"
        >
          <ZoomOut className="w-3.5 h-3.5" />
        </button>
        <button
          onClick={() => {
            setPreset('iso');
            setAutoOrbit(true);
            camRef.current.tyaw = -0.28;
            camRef.current.tpitch = 0.38;
            camRef.current.tzoom = 0.86;
          }}
          className="p-1.5 rounded-lg bg-[#140E0A]/90 border border-line text-[#C8B5A2] hover:text-gold-300 hover:border-gold-300/40 transition-colors"
          title="Reset camera"
        >
          <RotateCcw className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}
