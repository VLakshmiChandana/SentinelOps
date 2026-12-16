import { useEffect, useRef } from 'react';
import type { RegionItem } from '../../types';

interface GlobeProps {
  regions?: RegionItem[];
  className?: string;
  size?: number;
  showLabels?: boolean;
  interactive?: boolean;
}

const DEFAULT_REGIONS: RegionItem[] = [
  { code: 'us-east-1', name: 'US East', city: 'Virginia', lat: 39.04, lng: -77.49, health_status: 'outage', latency_ms: 412, rps: 184200, active_pops: 42, error_rate_pct: 14.8 },
  { code: 'us-west-2', name: 'US West', city: 'Oregon', lat: 45.52, lng: -122.67, health_status: 'healthy', latency_ms: 18, rps: 112400, active_pops: 28, error_rate_pct: 0.02 },
  { code: 'eu-west-1', name: 'EU West', city: 'Dublin', lat: 53.35, lng: -6.26, health_status: 'degraded', latency_ms: 148, rps: 139600, active_pops: 36, error_rate_pct: 3.4 },
  { code: 'eu-central-1', name: 'EU Central', city: 'Frankfurt', lat: 50.11, lng: 8.68, health_status: 'degraded', latency_ms: 121, rps: 128100, active_pops: 31, error_rate_pct: 2.1 },
  { code: 'ap-south-1', name: 'AP South', city: 'Mumbai', lat: 19.08, lng: 72.88, health_status: 'healthy', latency_ms: 24, rps: 98400, active_pops: 24, error_rate_pct: 0.04 },
  { code: 'ap-southeast-1', name: 'AP SE', city: 'Singapore', lat: 1.35, lng: 103.82, health_status: 'healthy', latency_ms: 21, rps: 86700, active_pops: 20, error_rate_pct: 0.01 },
  { code: 'ap-northeast-1', name: 'AP NE', city: 'Tokyo', lat: 35.68, lng: 139.69, health_status: 'healthy', latency_ms: 19, rps: 104300, active_pops: 26, error_rate_pct: 0.02 },
  { code: 'sa-east-1', name: 'SA East', city: 'São Paulo', lat: -23.55, lng: -46.63, health_status: 'healthy', latency_ms: 32, rps: 51200, active_pops: 14, error_rate_pct: 0.03 },
];

type Vec3 = [number, number, number];

function latLngToVec3(lat: number, lng: number, r = 1): Vec3 {
  const phi = ((90 - lat) * Math.PI) / 180;
  const theta = ((lng + 180) * Math.PI) / 180;
  return [-r * Math.sin(phi) * Math.cos(theta), r * Math.cos(phi), r * Math.sin(phi) * Math.sin(theta)];
}

function rotatePoint([x, y, z]: Vec3, rx: number, ry: number): Vec3 {
  // Y rotation (yaw)
  const cy = Math.cos(ry);
  const sy = Math.sin(ry);
  const x1 = x * cy + z * sy;
  const z1 = -x * sy + z * cy;
  // X rotation (pitch)
  const cx = Math.cos(rx);
  const sx = Math.sin(rx);
  const y2 = y * cx - z1 * sx;
  const z2 = y * sx + z1 * cx;
  return [x1, y2, z2];
}

// Precompute Fibonacci lattice sphere points once
const LATTICE_POINTS: Vec3[] = (() => {
  const pts: Vec3[] = [];
  const N = 520;
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < N; i++) {
    const y = 1 - (i / (N - 1)) * 2;
    const radius = Math.sqrt(1 - y * y);
    const theta = golden * i;
    pts.push([Math.cos(theta) * radius, y, Math.sin(theta) * radius]);
  }
  return pts;
})();

const ARC_PAIRS: Array<[string, string]> = [
  ['us-east-1', 'eu-west-1'],
  ['us-east-1', 'us-west-2'],
  ['us-east-1', 'sa-east-1'],
  ['eu-west-1', 'eu-central-1'],
  ['eu-central-1', 'ap-south-1'],
  ['ap-south-1', 'ap-southeast-1'],
  ['ap-southeast-1', 'ap-northeast-1'],
  ['us-west-2', 'ap-northeast-1'],
  ['us-east-1', 'ap-south-1'],
];

export function Globe3D({ regions, className = '', showLabels = true, interactive = true }: GlobeProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const regionsRef = useRef<RegionItem[]>(regions && regions.length > 0 ? regions : DEFAULT_REGIONS);
  regionsRef.current = regions && regions.length > 0 ? regions : DEFAULT_REGIONS;

  const rotRef = useRef({ rx: 0.34, ry: -0.95, vx: 0, vy: 0.0028, dragging: false, lastX: 0, lastY: 0 });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let t = 0;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.floor(rect.width * dpr));
      canvas.height = Math.max(1, Math.floor(rect.height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);

    const draw = () => {
      t += 0.016;
      const rect = canvas.getBoundingClientRect();
      const w = rect.width;
      const h = rect.height;
      const cx = w / 2;
      const cy = h / 2;
      const R = Math.min(w, h) * 0.4;
      const isDark = document.documentElement.classList.contains('dark');

      const rot = rotRef.current;
      if (!rot.dragging) {
        rot.ry += rot.vy;
        rot.vy += (0.0026 - rot.vy) * 0.03;
        rot.rx += rot.vx;
        rot.vx *= 0.92;
        rot.rx = Math.max(-0.85, Math.min(0.85, rot.rx));
      }

      ctx.clearRect(0, 0, w, h);

      // Outer warm atmospheric glow
      const halo = ctx.createRadialGradient(cx, cy, R * 0.65, cx, cy, R * 1.48);
      if (isDark) {
        halo.addColorStop(0, 'rgba(212, 106, 40, 0.14)');
        halo.addColorStop(0.55, 'rgba(229, 197, 133, 0.07)');
        halo.addColorStop(1, 'rgba(14, 10, 7, 0)');
      } else {
        halo.addColorStop(0, 'rgba(212, 106, 40, 0.12)');
        halo.addColorStop(0.6, 'rgba(201, 155, 73, 0.08)');
        halo.addColorStop(1, 'rgba(247, 241, 232, 0)');
      }
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(cx, cy, R * 1.48, 0, Math.PI * 2);
      ctx.fill();

      // Core shaded espresso-mocha sphere
      const sphereGrad = ctx.createRadialGradient(cx - R * 0.32, cy - R * 0.34, R * 0.08, cx, cy, R);
      if (isDark) {
        sphereGrad.addColorStop(0, '#322319');
        sphereGrad.addColorStop(0.55, '#19110c');
        sphereGrad.addColorStop(1, '#0d0906');
      } else {
        sphereGrad.addColorStop(0, '#463225');
        sphereGrad.addColorStop(0.58, '#261a12');
        sphereGrad.addColorStop(1, '#140d09');
      }
      ctx.fillStyle = sphereGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, Math.PI * 2);
      ctx.fill();

      // Rim bevel
      ctx.strokeStyle = 'rgba(229, 197, 133, 0.28)';
      ctx.lineWidth = 1.15;
      ctx.stroke();

      // Back orbital telemetry ring
      const drawOrbitRing = (tiltX: number, tiltZ: number, radiusMult: number, color: string, dashed: boolean) => {
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(tiltZ);
        ctx.scale(1, Math.sin(tiltX));
        ctx.beginPath();
        if (dashed) ctx.setLineDash([4, 7]);
        ctx.arc(0, 0, R * radiusMult, 0, Math.PI * 2);
        ctx.strokeStyle = color;
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();
      };

      drawOrbitRing(0.42, -0.34, 1.24, 'rgba(229, 197, 133, 0.2)', true);
      drawOrbitRing(0.32, 0.44, 1.34, 'rgba(212, 106, 40, 0.16)', false);

      // Subtle latitude graticules
      ctx.strokeStyle = 'rgba(229, 197, 133, 0.07)';
      ctx.lineWidth = 0.7;
      for (const lat of [-45, 0, 45]) {
        ctx.beginPath();
        let started = false;
        for (let lng = -180; lng <= 180; lng += 8) {
          const [px, py, pz] = rotatePoint(latLngToVec3(lat, lng, R), rot.rx, rot.ry);
          if (pz > -R * 0.15) {
            if (!started) {
              ctx.moveTo(cx + px, cy - py);
              started = true;
            } else {
              ctx.lineTo(cx + px, cy - py);
            }
          } else {
            started = false;
          }
        }
        ctx.stroke();
      }

      // Fibonacci lattice dots (champagne gold front, mocha back)
      for (let i = 0; i < LATTICE_POINTS.length; i++) {
        const [px, py, pz] = rotatePoint(LATTICE_POINTS[i], rot.rx, rot.ry);
        const depth = (pz + 1) * 0.5;
        if (depth < 0.22) continue;
        const alpha = 0.08 + depth * depth * 0.5;
        const dotR = 0.75 + depth * 1.15;
        ctx.fillStyle = i % 7 === 0 ? `rgba(232, 129, 62, ${alpha * 0.9})` : `rgba(229, 197, 133, ${alpha})`;
        ctx.beginPath();
        ctx.arc(cx + px * R, cy - py * R, dotR, 0, Math.PI * 2);
        ctx.fill();
      }

      // 3D elevated arcs between real cloud regions
      const activeRegions = regionsRef.current;
      const regMap = new Map(activeRegions.map((r) => [r.code, r]));

      ARC_PAIRS.forEach(([aCode, bCode], idx) => {
        const a = regMap.get(aCode);
        const b = regMap.get(bCode);
        if (!a || !b) return;
        const va = latLngToVec3(a.lat, a.lng, 1);
        const vb = latLngToVec3(b.lat, b.lng, 1);
        const isAlert = a.health_status === 'outage' || b.health_status === 'outage';
        const isDeg = a.health_status === 'degraded' || b.health_status === 'degraded';

        const steps = 28;
        const pts: Array<{ x: number; y: number; z: number }> = [];
        const midLen = 1.24 + (idx % 3) * 0.05;
        const mid: Vec3 = [va[0] + vb[0], va[1] + vb[1], va[2] + vb[2]];
        const mNorm = Math.hypot(mid[0], mid[1], mid[2]) || 1;
        const ctrl: Vec3 = [(mid[0] / mNorm) * midLen, (mid[1] / mNorm) * midLen, (mid[2] / mNorm) * midLen];

        for (let s = 0; s <= steps; s++) {
          const u = s / steps;
          const inv = 1 - u;
          const bx = inv * inv * va[0] + 2 * inv * u * ctrl[0] + u * u * vb[0];
          const by = inv * inv * va[1] + 2 * inv * u * ctrl[1] + u * u * vb[1];
          const bz = inv * inv * va[2] + 2 * inv * u * ctrl[2] + u * u * vb[2];
          const [rxp, ryp, rzp] = rotatePoint([bx, by, bz], rot.rx, rot.ry);
          pts.push({ x: cx + rxp * R, y: cy - ryp * R, z: rzp });
        }

        // Draw arc curve
        ctx.beginPath();
        let vis = false;
        for (const p of pts) {
          if (p.z > -0.25) {
            if (!vis) {
              ctx.moveTo(p.x, p.y);
              vis = true;
            } else {
              ctx.lineTo(p.x, p.y);
            }
          } else {
            vis = false;
          }
        }
        ctx.strokeStyle = isAlert
          ? 'rgba(232, 129, 62, 0.58)'
          : isDeg
            ? 'rgba(229, 197, 133, 0.42)'
            : 'rgba(229, 197, 133, 0.2)';
        ctx.lineWidth = isAlert ? 1.6 : 1;
        ctx.stroke();

        // Animated traveling telemetry pulse along arc
        const pulseU = (t * (isAlert ? 0.52 : 0.3) + idx * 0.17) % 1;
        const pi = Math.min(steps, Math.floor(pulseU * steps));
        const pp = pts[pi];
        if (pp && pp.z > -0.1) {
          const pg = ctx.createRadialGradient(pp.x, pp.y, 0, pp.x, pp.y, isAlert ? 6.5 : 4.5);
          pg.addColorStop(0, isAlert ? '#FFE5D0' : '#FFF7E2');
          pg.addColorStop(0.45, isAlert ? 'rgba(232, 129, 62, 0.9)' : 'rgba(229, 197, 133, 0.85)');
          pg.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = pg;
          ctx.beginPath();
          ctx.arc(pp.x, pp.y, isAlert ? 6.5 : 4.5, 0, Math.PI * 2);
          ctx.fill();
        }
      });

      // Plot region markers (sorted back-to-front)
      const projected = activeRegions
        .map((r) => {
          const [px, py, pz] = rotatePoint(latLngToVec3(r.lat, r.lng, 1.015), rot.rx, rot.ry);
          return { r, x: cx + px * R, y: cy - py * R, z: pz };
        })
        .sort((a, b) => a.z - b.z);

      // Draw marker dots first (back to front)
      for (const { r, x, y, z } of projected) {
        if (z < -0.15) continue;
        const alpha = Math.min(1, (z + 0.15) * 1.6);
        const color =
          r.health_status === 'outage' ? '#F06449' : r.health_status === 'degraded' ? '#E8813E' : '#E5C585';

        if (r.health_status !== 'healthy') {
          const wave = (t * 1.4 + (r.code.length % 3) * 0.4) % 1;
          ctx.strokeStyle =
            r.health_status === 'outage'
              ? `rgba(240, 100, 73, ${(1 - wave) * 0.8 * alpha})`
              : `rgba(232, 129, 62, ${(1 - wave) * 0.65 * alpha})`;
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(x, y, 4 + wave * 15, 0, Math.PI * 2);
          ctx.stroke();
        }

        ctx.fillStyle = color;
        ctx.globalAlpha = alpha;
        ctx.beginPath();
        ctx.arc(x, y, r.health_status === 'outage' ? 4.4 : 3.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 1;
      }

      // Draw labels front-to-back with priority for outage/degraded & zero box overlap
      if (showLabels) {
        const placed: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
        const sevRank = (s: string) => (s === 'outage' ? 3 : s === 'degraded' ? 2 : 1);
        const labelOrder = [...projected]
          .filter((p) => p.z > 0.28)
          .sort((a, b) => sevRank(b.r.health_status) - sevRank(a.r.health_status) || b.z - a.z);

        ctx.font = '600 9.5px "JetBrains Mono", monospace';
        for (const { r, x, y, z } of labelOrder) {
          const label = r.code;
          const tw = ctx.measureText(label).width;
          const bw = tw + 10;
          const bh = 16;
          // Try 4 clean anchor positions (right, left, above, below)
          const candidates = [
            { lx: x + 8, ly: y - 8 },
            { lx: x - bw - 8, ly: y - 8 },
            { lx: x - bw / 2, ly: y - bh - 8 },
            { lx: x - bw / 2, ly: y + 8 },
          ];
          const chosen = candidates.find(
            (c) =>
              c.lx >= 4 &&
              c.lx + bw <= w - 4 &&
              c.ly >= 4 &&
              c.ly + bh <= h - 4 &&
              !placed.some((p) => !(c.lx + bw + 4 < p.x1 || c.lx - 4 > p.x2 || c.ly + bh + 3 < p.y1 || c.ly - 3 > p.y2))
          );
          if (!chosen) continue;
          placed.push({ x1: chosen.lx, y1: chosen.ly, x2: chosen.lx + bw, y2: chosen.ly + bh });

          ctx.globalAlpha = Math.min(1, (z + 0.1) * 1.45);
          ctx.fillStyle = 'rgba(18, 12, 8, 0.9)';
          ctx.strokeStyle =
            r.health_status === 'outage'
              ? 'rgba(240, 100, 73, 0.7)'
              : r.health_status === 'degraded'
                ? 'rgba(232, 129, 62, 0.55)'
                : 'rgba(229, 197, 133, 0.35)';
          ctx.lineWidth = 0.85;
          ctx.beginPath();
          ctx.roundRect(chosen.lx, chosen.ly, bw, bh, 4);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = '#F6EDE2';
          ctx.fillText(label, chosen.lx + 5, chosen.ly + 11);
          ctx.globalAlpha = 1;
        }
      }

      // Orbiting satellite glint
      const satAngle = t * 0.7;
      const sx = cx + Math.cos(satAngle) * R * 1.24 * Math.cos(-0.34) - Math.sin(satAngle) * R * 1.24 * Math.sin(0.42) * Math.sin(-0.34);
      const sy = cy + Math.cos(satAngle) * R * 1.24 * Math.sin(-0.34) + Math.sin(satAngle) * R * 1.24 * Math.sin(0.42) * Math.cos(-0.34);
      ctx.fillStyle = '#F8E8C2';
      ctx.beginPath();
      ctx.arc(sx, sy, 2.2, 0, Math.PI * 2);
      ctx.fill();

      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, [showLabels]);

  const onPointerDown = (e: React.PointerEvent) => {
    if (!interactive) return;
    rotRef.current.dragging = true;
    rotRef.current.lastX = e.clientX;
    rotRef.current.lastY = e.clientY;
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (!interactive || !rotRef.current.dragging) return;
    const dx = e.clientX - rotRef.current.lastX;
    const dy = e.clientY - rotRef.current.lastY;
    rotRef.current.lastX = e.clientX;
    rotRef.current.lastY = e.clientY;
    rotRef.current.ry += dx * 0.0065;
    rotRef.current.rx = Math.max(-0.85, Math.min(0.85, rotRef.current.rx + dy * 0.0065));
    rotRef.current.vy = dx * 0.0022;
    rotRef.current.vx = dy * 0.0018;
  };
  const onPointerUp = () => {
    rotRef.current.dragging = false;
  };

  return (
    <canvas
      ref={canvasRef}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      className={`w-full h-full block select-none ${interactive ? 'cursor-grab active:cursor-grabbing' : ''} ${className}`}
      title={interactive ? 'Drag to orbit the 3D global telemetry globe' : undefined}
    />
  );
}
