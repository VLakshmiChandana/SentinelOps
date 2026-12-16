import { useEffect, useRef } from 'react';

export function ModelOrbit3D({ lunaShare = 62, terraShare = 29, solShare = 9 }: { lunaShare?: number; terraShare?: number; solShare?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let raf = 0;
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

    // Octahedron wireframe vertices & edges for radiant Sol core
    const verts: Array<[number, number, number]> = [
      [0, 1, 0],
      [0, -1, 0],
      [1, 0, 0],
      [-1, 0, 0],
      [0, 0, 1],
      [0, 0, -1],
    ];
    const edges = [
      [0, 2], [0, 3], [0, 4], [0, 5],
      [1, 2], [1, 3], [1, 4], [1, 5],
      [2, 4], [4, 3], [3, 5], [5, 2],
    ];

    const rot = ([x, y, z]: [number, number, number], rx: number, ry: number): [number, number, number] => {
      const cy = Math.cos(ry), sy = Math.sin(ry);
      const x1 = x * cy + z * sy, z1 = -x * sy + z * cy;
      const cx = Math.cos(rx), sx = Math.sin(rx);
      return [x1, y * cx - z1 * sx, y * sx + z1 * cx];
    };

    const draw = () => {
      t += 0.018;
      const rect = canvas.getBoundingClientRect();
      const w = rect.width;
      const h = rect.height;
      const cx = w / 2;
      const cy = h / 2;
      const base = Math.min(w, h) * 0.42;

      ctx.clearRect(0, 0, w, h);

      // Core burnt-amber bloom
      const glow = ctx.createRadialGradient(cx, cy, 4, cx, cy, base * 1.15);
      glow.addColorStop(0, 'rgba(232, 129, 62, 0.45)');
      glow.addColorStop(0.35, 'rgba(229, 197, 133, 0.16)');
      glow.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(cx, cy, base * 1.15, 0, Math.PI * 2);
      ctx.fill();

      // 3 inclined orbital rings
      const rings = [
        { name: 'LUNA', share: lunaShare, r: base * 0.96, tiltX: 1.05, tiltZ: -0.35, color: '#E8DFD1', speed: 1.15, count: Math.max(3, Math.round(lunaShare / 10)) },
        { name: 'TERRA', share: terraShare, r: base * 0.72, tiltX: 0.75, tiltZ: 0.42, color: '#E5C585', speed: -0.78, count: Math.max(2, Math.round(terraShare / 12)) },
        { name: 'SOL', share: solShare, r: base * 0.48, tiltX: 1.25, tiltZ: 0.12, color: '#E8813E', speed: 0.52, count: Math.max(1, Math.round(solShare / 10)) },
      ];

      for (const ring of rings) {
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(ring.tiltZ);
        ctx.scale(1, Math.cos(ring.tiltX));
        ctx.beginPath();
        ctx.arc(0, 0, ring.r, 0, Math.PI * 2);
        ctx.strokeStyle = ring.color + '44';
        ctx.lineWidth = 1.2;
        ctx.stroke();
        ctx.restore();

        // Orbiting glowing token particles
        for (let i = 0; i < ring.count; i++) {
          const a = t * ring.speed + (i * Math.PI * 2) / ring.count;
          const lx = Math.cos(a) * ring.r;
          const ly = Math.sin(a) * ring.r * Math.cos(ring.tiltX);
          const rx = lx * Math.cos(ring.tiltZ) - ly * Math.sin(ring.tiltZ);
          const ry = lx * Math.sin(ring.tiltZ) + ly * Math.cos(ring.tiltZ);
          ctx.fillStyle = ring.color;
          ctx.beginPath();
          ctx.arc(cx + rx, cy + ry, i === 0 ? 4.2 : 2.3, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // Spinning 3D Sol Octahedron Core
      const cr = base * 0.28;
      const pv = verts.map((v) => {
        const [x, y, z] = rot(v, t * 0.65, t * 0.95);
        return { x: cx + x * cr, y: cy - y * cr, z };
      });
      ctx.strokeStyle = '#F5D89A';
      ctx.lineWidth = 1.3;
      for (const [a, b] of edges) {
        ctx.beginPath();
        ctx.moveTo(pv[a].x, pv[a].y);
        ctx.lineTo(pv[b].x, pv[b].y);
        ctx.stroke();
      }
      ctx.fillStyle = 'rgba(232, 129, 62, 0.25)';
      ctx.beginPath();
      ctx.arc(cx, cy, cr * 0.55, 0, Math.PI * 2);
      ctx.fill();

      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [lunaShare, terraShare, solShare]);

  return <canvas ref={ref} className="w-full h-full block" />;
}
