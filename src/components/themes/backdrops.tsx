import { useEffect, useRef, type CSSProperties } from 'react';
import { audioEngine } from '../../audio/engine';
import { useSettings } from '../../state/settings';

const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));

// ---------------------------------------------------------------------------
// NEBULA – purple galaxy, nebula clouds, twinkling stars, planets and two
// crossing audio-reactive light beams.
// ---------------------------------------------------------------------------

export function NebulaBackdrop({ className = '', style }: { className?: string; style?: CSSProperties }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const settings = useSettings();
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  useEffect(() => {
    const canvas = ref.current;
    const parent = canvas?.parentElement;
    if (!canvas || !parent) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let w = 0;
    let h = 0;
    let dpr = 1;

    const resize = () => {
      const r = parent.getBoundingClientRect();
      dpr = Math.min(window.devicePixelRatio || 1, settingsRef.current.quality === 'high' ? 1.5 : 1.1);
      w = Math.max(1, Math.round(r.width));
      h = Math.max(1, Math.round(r.height));
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
    };
    const ro = new ResizeObserver(resize);
    ro.observe(parent);
    resize();

    // deterministic random helper
    let seed = 1337;
    const rnd = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    const stars = Array.from({ length: 170 }, () => ({
      x: rnd(),
      y: rnd(),
      r: 0.35 + rnd() * 1.15,
      ph: rnd() * 6.283,
      sp: 0.5 + rnd() * 1.9,
      warm: rnd() > 0.78,
    }));
    const dust = Array.from({ length: 90 }, () => ({
      x: rnd(),
      y: rnd(),
      r: 4 + rnd() * 16,
      a: 0.03 + rnd() * 0.05,
      ph: rnd() * 6.283,
    }));
    const rocks = [
      { x: 0.56, y: 0.62, s: 1.0, rot: 0.5, ph: 0.3 },
      { x: 0.7, y: 0.5, s: 0.62, rot: 2.1, ph: 1.9 },
      { x: 0.45, y: 0.36, s: 0.5, rot: 4.4, ph: 3.2 },
    ];

    const start = performance.now();
    let raf = 0;

    const drawBeam = (
      sx: number, sy: number, angle: number, len: number, width: number,
      rgb: string, glow: number, headR: number, t: number,
    ) => {
      const ex = sx + Math.cos(angle) * len;
      const ey = sy + Math.sin(angle) * len;
      const grad = ctx.createLinearGradient(sx, sy, ex, ey);
      grad.addColorStop(0, `rgba(${rgb},0)`);
      grad.addColorStop(0.25, `rgba(${rgb},0.22)`);
      grad.addColorStop(0.72, `rgba(${rgb},0.78)`);
      grad.addColorStop(0.94, 'rgba(255,255,255,0.98)');
      grad.addColorStop(1, 'rgba(255,255,255,1)');
      ctx.save();
      ctx.lineCap = 'round';
      ctx.strokeStyle = grad;
      ctx.shadowColor = `rgba(${rgb},0.95)`;
      ctx.shadowBlur = 26 * glow;
      ctx.lineWidth = width;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(ex, ey);
      ctx.stroke();
      // bright core line
      ctx.strokeStyle = `rgba(255,255,255,${0.25 + 0.25 * glow})`;
      ctx.lineWidth = Math.max(1, width * 0.32);
      ctx.beginPath();
      ctx.moveTo(sx + Math.cos(angle) * len * 0.35, sy + Math.sin(angle) * len * 0.35);
      ctx.lineTo(ex, ey);
      ctx.stroke();
      // comet head glow
      ctx.shadowBlur = 0;
      const hg = ctx.createRadialGradient(ex, ey, 0, ex, ey, headR * 3.2);
      hg.addColorStop(0, 'rgba(255,255,255,0.98)');
      hg.addColorStop(0.22, `rgba(${rgb},0.85)`);
      hg.addColorStop(1, `rgba(${rgb},0)`);
      ctx.fillStyle = hg;
      ctx.beginPath();
      ctx.arc(ex, ey, headR * 3.2, 0, Math.PI * 2);
      ctx.fill();
      // sparkle trail
      for (let i = 0; i < 4; i++) {
        const k = 0.55 + i * 0.11 + 0.02 * Math.sin(t * 3 + i);
        const px = sx + Math.cos(angle) * len * k;
        const py = sy + Math.sin(angle) * len * k;
        ctx.fillStyle = `rgba(255,255,255,${0.25 + 0.3 * Math.sin(t * 5 + i * 2.1) ** 2})`;
        ctx.beginPath();
        ctx.arc(px, py, Math.max(0.8, width * 0.28), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    };

    const draw = (now: number) => {
      raf = requestAnimationFrame(draw);
      if (w === 0 || h === 0) return;
      const t = (now - start) / 1000;
      const f = audioEngine.getFrame();
      const st = settingsRef.current;
      const mAmt = clamp(st.motion, 0, 1.5);
      const glow = clamp(st.glow, 0, 1.5);
      const m = Math.min(w, h);

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.globalCompositeOperation = 'source-over';

      // ---- deep space base ------------------------------------------------
      const base = ctx.createLinearGradient(0, 0, w, h);
      base.addColorStop(0, '#0b0524');
      base.addColorStop(0.48, '#1a0f48');
      base.addColorStop(1, '#070318');
      ctx.fillStyle = base;
      ctx.fillRect(0, 0, w, h);

      // ---- nebula clouds --------------------------------------------------
      ctx.globalCompositeOperation = 'screen';
      const drift = (base: number, amp: number, sp: number, ph = 0) => base + amp * Math.sin(t * sp * (0.3 + 0.7 * mAmt) + ph);
      const blobs: [number, number, number, string, number][] = [
        [drift(0.3, 0.05, 0.11), drift(0.4, 0.04, 0.09, 1), 0.62, '88,38,196', 0.62],
        [drift(0.64, 0.06, 0.08, 2), drift(0.34, 0.05, 0.1, 0.6), 0.5, '176,86,255', 0.5],
        [drift(0.78, 0.04, 0.12, 1.4), drift(0.72, 0.04, 0.09, 2.2), 0.42, '236,72,153', 0.32],
        [drift(0.12, 0.03, 0.13, 3), drift(0.8, 0.03, 0.1, 1.1), 0.46, '56,84,248', 0.34],
        [drift(0.5, 0.03, 0.06, 4), drift(0.55, 0.03, 0.07, 0.2), 0.85, '60,22,140', 0.45],
      ];
      for (const [bx, by, br, rgb, ba] of blobs) {
        const r = br * m * (1 + 0.07 * f.bass);
        const g = ctx.createRadialGradient(bx * w, by * h, 0, bx * w, by * h, r);
        g.addColorStop(0, `rgba(${rgb},${ba * (0.75 + 0.4 * f.energy)})`);
        g.addColorStop(0.45, `rgba(${rgb},${ba * 0.38})`);
        g.addColorStop(1, `rgba(${rgb},0)`);
        ctx.fillStyle = g;
        ctx.fillRect(bx * w - r, by * h - r, r * 2, r * 2);
      }
      // diagonal violet smoke streak (reference-like)
      ctx.save();
      ctx.translate(w * 0.56, h * 0.46);
      ctx.rotate(-0.5 + 0.05 * Math.sin(t * 0.07));
      const smoke = ctx.createRadialGradient(0, 0, 0, 0, 0, m * 0.62);
      smoke.addColorStop(0, `rgba(150,70,255,${0.34 + 0.15 * f.mid})`);
      smoke.addColorStop(0.5, 'rgba(120,50,230,0.12)');
      smoke.addColorStop(1, 'rgba(120,50,230,0)');
      ctx.fillStyle = smoke;
      ctx.scale(1.55, 0.52);
      ctx.beginPath();
      ctx.arc(0, 0, m * 0.62, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // dust specks
      for (const d of dust) {
        const x = d.x * w + 12 * Math.sin(t * 0.2 + d.ph);
        const y = d.y * h + 8 * Math.cos(t * 0.16 + d.ph * 1.3);
        const g = ctx.createRadialGradient(x, y, 0, x, y, d.r * (1 + 0.3 * f.treble));
        g.addColorStop(0, `rgba(200,170,255,${d.a * (1.2 + 0.8 * f.treble)})`);
        g.addColorStop(1, 'rgba(200,170,255,0)');
        ctx.fillStyle = g;
        ctx.fillRect(x - d.r * 1.4, y - d.r * 1.4, d.r * 2.8, d.r * 2.8);
      }

      // ---- planets --------------------------------------------------------
      const drawPlanet = (px: number, py: number, r: number, c0: string, c1: string, ring: boolean) => {
        ctx.save();
        if (ring) {
          ctx.strokeStyle = 'rgba(255,220,180,0.35)';
          ctx.lineWidth = Math.max(1, r * 0.14);
          ctx.beginPath();
          ctx.ellipse(px, py, r * 1.9, r * 0.55, -0.4, 0, Math.PI * 2);
          ctx.stroke();
        }
        const g = ctx.createRadialGradient(px - r * 0.35, py - r * 0.35, r * 0.1, px, py, r);
        g.addColorStop(0, c0);
        g.addColorStop(1, c1);
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(px, py, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,0.25)';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.restore();
      };
      drawPlanet(w * 0.2 + 6 * Math.sin(t * 0.2), h * 0.3 + 4 * Math.cos(t * 0.17), m * 0.032 * (1 + 0.06 * f.bass), '#e6dcff', '#4b2a9c', false);
      drawPlanet(w * 0.83 + 5 * Math.sin(t * 0.16 + 1), h * 0.68 + 4 * Math.sin(t * 0.21), m * 0.02, '#ffe0b8', '#8a3d18', true);

      // rocks near the beams
      for (const rk of rocks) {
        const px = rk.x * w + 8 * Math.sin(t * 0.25 + rk.ph);
        const py = rk.y * h + 6 * Math.cos(t * 0.22 + rk.ph) + 10 * f.beat * 0.4;
        ctx.save();
        ctx.translate(px, py);
        ctx.rotate(rk.rot + t * 0.12);
        ctx.fillStyle = 'rgba(190,180,225,0.55)';
        ctx.beginPath();
        const s = rk.s * m * 0.016;
        ctx.moveTo(-s, 0);
        ctx.lineTo(-s * 0.35, -s * 0.8);
        ctx.lineTo(s * 0.55, -s * 0.55);
        ctx.lineTo(s, s * 0.15);
        ctx.lineTo(s * 0.2, s * 0.75);
        ctx.lineTo(-s * 0.6, s * 0.5);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }

      // ---- stars ----------------------------------------------------------
      ctx.globalCompositeOperation = 'lighter';
      for (const s of stars) {
        const tw = 0.35 + 0.65 * Math.abs(Math.sin(t * s.sp + s.ph));
        const a = clamp(tw * (0.55 + 0.55 * f.treble), 0, 1);
        const r = s.r * (1 + 0.5 * f.treble);
        ctx.fillStyle = s.warm ? `rgba(255,236,214,${a})` : `rgba(226,220,255,${a})`;
        ctx.beginPath();
        ctx.arc(s.x * w, s.y * h, r, 0, Math.PI * 2);
        ctx.fill();
      }

      // ---- crossing audio-reactive beams ---------------------------------
      const reactA = clamp(0.38 + 0.52 * (f.mid * 0.65 + f.energy * 0.5) + 0.1 * f.beat, 0, 1.15);
      const reactB = clamp(0.34 + 0.5 * (f.highMid * 0.6 + f.treble * 0.6) + 0.08 * f.beat, 0, 1.1);
      // faint parallel echoes
      const angA = -0.4;
      const angB = -0.59;
      ctx.save();
      drawBeam(w * 0.4, h * 0.64, angA, m * 1.1 * reactA * 0.86, Math.max(1.2, m * 0.0035), '170,120,255', glow * 0.35, m * 0.006, t);
      drawBeam(w * 0.29, h * 0.77, angB, m * 0.86 * reactB * 0.8, Math.max(1.2, m * 0.003), '255,120,190', glow * 0.3, m * 0.006, t);
      ctx.restore();
      // main beams
      drawBeam(w * 0.34, h * 0.7, angA, m * 1.16 * reactA, Math.max(2.2, m * 0.0062 * (1 + 0.35 * f.beat)), '150,255,120', glow, m * 0.011 * (1 + 0.4 * f.beat), t);
      drawBeam(w * 0.25, h * 0.83, angB, m * 0.94 * reactB, Math.max(2, m * 0.0052 * (1 + 0.3 * f.beat)), '255,105,190', glow, m * 0.009 * (1 + 0.35 * f.beat), t);

      // ---- vignette -------------------------------------------------------
      ctx.globalCompositeOperation = 'source-over';
      const vg = ctx.createRadialGradient(w * 0.5, h * 0.5, m * 0.25, w * 0.5, h * 0.5, Math.max(w, h) * 0.78);
      vg.addColorStop(0, 'rgba(4,2,14,0)');
      vg.addColorStop(1, 'rgba(4,2,14,0.62)');
      ctx.fillStyle = vg;
      ctx.fillRect(0, 0, w, h);
    };

    raf = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, []);

  return (
    <canvas
      ref={ref}
      className={`bd-canvas ${className}`}
      style={{ ...style, filter: settings.hueShift ? `hue-rotate(${settings.hueShift}deg)` : undefined }}
    />
  );
}

// ---------------------------------------------------------------------------
// EMBER – molten mesh gradient (orange / coral / royal blue / violet)
// ---------------------------------------------------------------------------

export function EmberBackdrop({ className = '', style }: { className?: string; style?: CSSProperties }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const settings = useSettings();
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  useEffect(() => {
    const canvas = ref.current;
    const parent = canvas?.parentElement;
    if (!canvas || !parent) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let w = 0;
    let h = 0;
    const resize = () => {
      const r = parent.getBoundingClientRect();
      // low internal resolution keeps large gradients smooth & fast
      w = Math.max(160, Math.round(r.width * 0.5));
      h = Math.max(120, Math.round(r.height * 0.5));
      canvas.width = w;
      canvas.height = h;
    };
    const ro = new ResizeObserver(resize);
    ro.observe(parent);
    resize();

    const start = performance.now();
    let raf = 0;

    const draw = (now: number) => {
      raf = requestAnimationFrame(draw);
      if (w === 0 || h === 0) return;
      const t = (now - start) / 1000;
      const f = audioEngine.getFrame();
      const st = settingsRef.current;
      const mAmt = clamp(st.motion, 0, 1.5);
      const speed = 0.25 + 0.75 * mAmt;
      const sp = (s: number) => s * speed;
      const m = Math.min(w, h);

      // base gradient: royal blue → violet
      const base = ctx.createLinearGradient(0, 0, w, h);
      base.addColorStop(0, '#1c34e6');
      base.addColorStop(0.5, '#3430df');
      base.addColorStop(1, '#5a28cf');
      ctx.fillStyle = base;
      ctx.fillRect(0, 0, w, h);
      ctx.globalCompositeOperation = 'source-over';

      const blob = (cx: number, cy: number, ry: number, rgb: string, a: number) => {
        ctx.save();
        ctx.translate(cx, cy);
        ctx.scale(1, ry);
        const r = m * 0.64;
        const g = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
        g.addColorStop(0, `rgba(${rgb},${a})`);
        g.addColorStop(0.42, `rgba(${rgb},${a * 0.82})`);
        g.addColorStop(0.76, `rgba(${rgb},${a * 0.28})`);
        g.addColorStop(1, `rgba(${rgb},0)`);
        ctx.fillStyle = g;
        ctx.fillRect(-r, -r, r * 2, r * 2);
        ctx.restore();
      };

      const bass = f.bass;
      // deep violet bottom-right
      blob(w * (0.96 + 0.03 * Math.sin(t * sp(0.15) + 1)), h * (0.98 + 0.04 * Math.cos(t * sp(0.13))), 1.9, '118,36,224', 0.7);
      // royal blue flowing on the right
      blob(w * (0.87 + 0.06 * Math.sin(t * sp(0.21) + 2.2)), h * (0.42 + 0.08 * Math.cos(t * sp(0.19) + 0.5)), 1.6, '28,74,255', 0.95);
      // hot pink lower-left
      blob(w * (0.07 + 0.05 * Math.sin(t * sp(0.13) + 3)), h * (0.88 + 0.04 * Math.cos(t * sp(0.2) + 1)), 1.8, '255,56,148', 0.88);
      // hot coral/red centre
      blob(w * (0.5 + 0.07 * Math.sin(t * sp(0.23))), h * (0.58 + 0.07 * Math.cos(t * sp(0.18) + 1.3)), 1.5, '255,46,68', 0.9 + 0.08 * bass);
      // tangerine upper-left
      blob(w * (0.15 + 0.06 * Math.cos(t * sp(0.16) + 0.8)), h * (0.13 + 0.05 * Math.sin(t * sp(0.2) + 2)), 1.35, '255,130,34', 1.0);
      // golden highlight top
      blob(w * (0.32 + 0.06 * Math.sin(t * sp(0.25) + 1.7)), h * (0.02 + 0.04 * Math.cos(t * sp(0.17))), 1.0, '255,192,76', 0.8 + 0.1 * f.treble);

      // subtle darkening at corners for depth
      const vg = ctx.createRadialGradient(w * 0.5, h * 0.5, m * 0.35, w * 0.5, h * 0.5, Math.max(w, h) * 0.75);
      vg.addColorStop(0, 'rgba(16,6,40,0)');
      vg.addColorStop(1, 'rgba(16,6,40,0.32)');
      ctx.fillStyle = vg;
      ctx.fillRect(0, 0, w, h);
    };

    raf = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, []);

  return (
    <canvas
      ref={ref}
      className={`bd-canvas ${className}`}
      style={{ ...style, filter: settings.hueShift ? `hue-rotate(${settings.hueShift}deg)` : undefined }}
    />
  );
}
