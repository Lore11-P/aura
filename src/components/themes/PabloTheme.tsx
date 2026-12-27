import { useEffect, useRef, type CSSProperties } from 'react';
import { Pause, Play, SkipBack, SkipForward } from 'lucide-react';
import { audioEngine } from '../../audio/engine';
import { useAudioCssVars, useLyricCursor, useNow, usePlaybackTime } from '../../hooks';
import { formatTime } from '../../lyrics/lrc';
import { seek, skipNext, skipPrev, togglePlay, usePlayer } from '../../player/store';
import { getSettings, patchSettings, useSettings, type Settings } from '../../state/settings';
import { CoverArt, ProgressBar } from '../ui/Bits';

const ROW_SIZES = [
  0.85, 0.86, 1.12, 0.86, 0.82, 1.75, 0.86, 1.02, 0.8, 1.5, 0.84, 0.9, 0.82, 2.0, 0.86, 0.92, 0.8, 1.3, 0.85, 0.84,
  0.9, 0.82, 1.55, 0.86, 0.9, 0.84, 0.88, 0.82,
];

const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));

// ---------------------------------------------------------------------------
// Orbit visualiser – elliptical rings with orbiting spectrum nodes
// ---------------------------------------------------------------------------

function OrbitViz({ size = 210 }: { size?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const motionRef = useRef(getSettings().motion);
  motionRef.current = useSettings().motion;

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(size * dpr);
    canvas.height = Math.round(size * dpr);
    canvas.style.width = `${size}px`;
    canvas.style.height = `${size}px`;

    const rings = [0.46, 0.71, 0.94];
    const dots = [
      { ring: 0, speed: 0.62, band: 6, ph: 0.3, s: 0.026 },
      { ring: 0, speed: -0.34, band: 14, ph: 2.6, s: 0.016 },
      { ring: 1, speed: 0.4, band: 22, ph: 2.1, s: 0.021 },
      { ring: 1, speed: -0.28, band: 34, ph: 4.4, s: 0.017 },
      { ring: 2, speed: 0.24, band: 46, ph: 1.2, s: 0.016 },
      { ring: 2, speed: -0.19, band: 58, ph: 3.8, s: 0.013 },
    ];
    const start = performance.now();
    let raf = 0;

    const draw = (now: number) => {
      raf = requestAnimationFrame(draw);
      const t = (now - start) / 1000;
      const f = audioEngine.getFrame();
      const motion = 0.3 + 0.7 * clamp(motionRef.current, 0, 1.5);
      const R = size * 0.43;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, size, size);
      ctx.save();
      ctx.translate(size / 2, size / 2);
      ctx.rotate(-0.36);

      // rings
      rings.forEach((rr, k) => {
        ctx.strokeStyle = `rgba(255, 240, 216, ${[0.55, 0.36, 0.24][k]})`;
        ctx.lineWidth = k === 0 ? 1.4 : 1.1;
        ctx.beginPath();
        ctx.ellipse(0, 0, R * rr, R * rr * 0.56, 0, 0, Math.PI * 2);
        ctx.stroke();
      });

      // core glow
      const core = size * 0.022 * (1 + f.bass * 0.9 + f.beat * 0.4);
      const g = ctx.createRadialGradient(0, 0, 0, 0, 0, core * 5.2);
      g.addColorStop(0, 'rgba(255, 250, 236, 1)');
      g.addColorStop(0.3, 'rgba(255, 199, 116, 0.85)');
      g.addColorStop(1, 'rgba(255, 150, 60, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(0, 0, core * 5.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#fff8ea';
      ctx.beginPath();
      ctx.arc(0, 0, core * 0.55, 0, Math.PI * 2);
      ctx.fill();

      // orbiting nodes
      for (const d of dots) {
        const rr = R * rings[d.ring];
        const a = d.ph + t * d.speed * motion;
        const val = f.spectrum[d.band] ?? 0;
        const x = Math.cos(a) * rr;
        const y = Math.sin(a) * rr * 0.56;
        // trailing echo
        for (let k = 1; k <= 3; k++) {
          const ta = a - Math.sign(d.speed) * k * 0.09;
          ctx.fillStyle = `rgba(255, 226, 186, ${0.16 / k})`;
          ctx.beginPath();
          ctx.arc(Math.cos(ta) * rr, Math.sin(ta) * rr * 0.56, size * d.s * 0.8, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.fillStyle = `rgba(255, ${Math.round(232 - val * 40)}, ${Math.round(204 - val * 72)}, 0.92)`;
        ctx.shadowColor = 'rgba(255, 170, 84, 0.9)';
        ctx.shadowBlur = 7 + val * 12;
        ctx.beginPath();
        ctx.arc(x, y, size * d.s * (1 + val * 1.25), 0, Math.PI * 2);
        ctx.fill();
        ctx.shadowBlur = 0;
      }
      ctx.restore();
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [size]);

  return <canvas ref={ref} className="pb-orbit-canvas" aria-hidden="true" />;
}

// ---------------------------------------------------------------------------
// Floating kinetic lyric word
// ---------------------------------------------------------------------------

function PabloLyricWord({ minimal = false }: { minimal?: boolean }) {
  const { lyrics } = usePlayer();
  const cursor = useLyricCursor(lyrics);
  const settings = useSettings();
  const word = cursor.line && cursor.spoken > 0 ? cursor.line.words[cursor.spoken - 1] : null;

  if (!word) {
    if (!cursor.nextLine) return null;
    return (
      <div className={`pb-lyric pb-lyric-idle ${minimal ? 'pb-lyric-min' : ''}`}>
        <span className="pb-lyric-spark" aria-hidden="true">
          ✦
        </span>
        <span className="pb-lyric-idle-text">{cursor.nextLine.text}</span>
      </div>
    );
  }
  const key = `${cursor.lineIndex}-${cursor.spoken - 1}`;
  const size = minimal ? `clamp(38px, 4.2vw, 78px)` : `clamp(46px, 5.4vw, 100px)`;
  return (
    <div
      className={`pb-lyric ${minimal ? 'pb-lyric-min' : ''}`}
      style={{ fontSize: `calc(${size} * ${settings.lyricScale})` }}
    >
      <span className="pb-lyric-spark" aria-hidden="true">
        ✦
      </span>
      <span className="pb-lyric-ghost" aria-hidden="true" key={`g-${key}`}>
        {word.text}
      </span>
      <span className="pb-lyric-word" key={key}>
        {word.text}
      </span>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Luma panel – functional settings window living inside the wallpaper
// ---------------------------------------------------------------------------

function Toggle({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      className={`luma-toggle ${checked ? 'on' : ''}`}
      onClick={() => onChange(!checked)}
    >
      <span className="luma-toggle-dot" />
    </button>
  );
}

function LumaSlider({
  label,
  value,
  min,
  max,
  display,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  display: string;
  onChange: (v: number) => void;
}) {
  const pct = ((value - min) / (max - min)) * 100;
  return (
    <label className="luma-slider">
      <div className="luma-slider-head">
        <span>{label}</span>
        <span className="luma-val">{display}</span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={1}
        value={value}
        style={{ '--fill': `${pct}%` } as CSSProperties}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </label>
  );
}

function LumaPanel({ album }: { album: string }) {
  const s = useSettings();
  const patch = (p: Partial<Settings>) => patchSettings(p);
  return (
    <aside className="luma" aria-label="Luma wallpaper settings">
      <div className="luma-titlebar">
        <span className="luma-lights" aria-hidden="true">
          <i className="red" />
          <i className="yellow" />
          <i className="green" />
        </span>
        <span className="luma-title">Luma</span>
        <button className="luma-x" onClick={() => patch({ pabloPanel: false })} aria-label="Hide Luma panel">
          ×
        </button>
      </div>
      <div className="luma-body">
        <div className="luma-hero">
          <div className="luma-thumb" aria-hidden="true">
            <span className="luma-thumb-text">{album}</span>
          </div>
          <div className="luma-hero-meta">
            <div className="luma-strong">AURA Live Wallpaper</div>
            <div className="luma-dim">Desktop · Synced lyrics</div>
            <div className="luma-badge-row">
              <span className="luma-badge">4K</span>
              <span className="luma-badge">Audio reactive</span>
            </div>
          </div>
        </div>

        <div className="luma-section">
          <div className="luma-row">
            <span>Active wallpaper</span>
            <Toggle checked={!s.pabloMinimal} onChange={(v) => patch({ pabloMinimal: !v })} />
          </div>
          <LumaSlider label="Opacity" value={s.pabloOpacity} min={10} max={100} display={`${s.pabloOpacity}%`} onChange={(v) => patch({ pabloOpacity: v })} />
          <LumaSlider label="Hue" value={s.pabloHue} min={-180} max={180} display={`${s.pabloHue}°`} onChange={(v) => patch({ pabloHue: v })} />
          <LumaSlider label="Blur" value={s.pabloBlur} min={0} max={40} display={`${s.pabloBlur} px`} onChange={(v) => patch({ pabloBlur: v })} />
          <LumaSlider label="Motion" value={Math.round(s.motion * 100)} min={0} max={150} display={`${Math.round(s.motion * 100)}%`} onChange={(v) => patch({ motion: v / 100 })} />
        </div>

        <div className="luma-section">
          <div className="luma-wheel-row">
            <button
              className="luma-wheel"
              style={{ transform: `rotate(${s.pabloHue}deg)` }}
              onClick={() => patch({ pabloHue: 0 })}
              aria-label="Reset hue"
              title="Reset hue"
            >
              <span />
            </button>
            <div className="luma-wheel-meta">
              <div className="luma-strong">Tint wheel</div>
              <div className="luma-dim">Click to reset hue to 0°</div>
              <div className="luma-row luma-row-tight">
                <span>Show widgets</span>
                <Toggle checked={s.pabloWidgets} onChange={(v) => patch({ pabloWidgets: v })} />
              </div>
            </div>
          </div>
          <div className="luma-row">
            <span>Wallpaper motion</span>
            <Toggle checked={s.pabloMotion} onChange={(v) => patch({ pabloMotion: v })} />
          </div>
          <div className="luma-row">
            <span>Show clock</span>
            <Toggle checked={s.showClock} onChange={(v) => patch({ showClock: v })} />
          </div>
        </div>

        <button className="luma-hide-btn" onClick={() => patch({ pabloPanel: false })}>
          Hide panel
        </button>
      </div>
    </aside>
  );
}

// ---------------------------------------------------------------------------
// Theme
// ---------------------------------------------------------------------------

export function PabloTheme() {
  const rootRef = useRef<HTMLDivElement>(null);
  const settings = useSettings();
  const player = usePlayer();
  const { track, duration, source, isPlaying } = player;
  const now = useNow(1000);
  const time = usePlaybackTime(250);
  useAudioCssVars(rootRef);

  const minimal = settings.pabloMinimal;
  const phrase = (track?.album || track?.title || 'AURA').toUpperCase();
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const dateLong = now.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }).toUpperCase();
  const sourceLabel =
    source === 'spotify'
      ? 'SPOTIFY'
      : source === 'demo'
        ? 'DEMO SYNTH'
        : source === 'file'
          ? 'LOCAL FILE'
          : source === 'navidrome'
            ? 'NAVIDROME'
            : 'LIVE CAPTURE';

  const rootStyle = {
    '--pb-opacity': settings.pabloOpacity / 100,
  } as CSSProperties;

  return (
    <div
      className={`theme pablo ${minimal ? 'pb-minimal' : ''} ${settings.pabloPanel ? 'pb-has-panel' : ''} ${settings.pabloMotion ? '' : 'pb-still'}`}
      ref={rootRef}
      style={rootStyle}
    >
      {/* ---------- full wallpaper ---------- */}
      <div className="pb-bg-wrap" aria-hidden="true">
        <div className="pb-bg" style={{ filter: settings.pabloHue ? `hue-rotate(${settings.pabloHue}deg)` : undefined }} />
        <div
          className="pb-wallpaper"
          style={{
            filter: `blur(${settings.pabloBlur}px) hue-rotate(${settings.pabloHue}deg)`,
          }}
        >
          {ROW_SIZES.map((s, i) => (
            <div
              className={`pb-row ${s > 1.3 ? 'pb-row-big' : s > 1 ? 'pb-row-mid' : ''}`}
              key={i}
              style={{ fontSize: `calc(${s} * var(--pb-row-fs))` }}
            >
              <div className="pb-row-inner" style={{ animationDuration: `${30 + (i % 7) * 5}s`, animationDirection: i % 2 ? 'alternate-reverse' : 'alternate' }}>
                {Array.from({ length: 16 }).map((_, k) => (
                  <span key={k}>{phrase}</span>
                ))}
              </div>
            </div>
          ))}
        </div>
        <div className="pb-vignette" />
        <div className="pb-grain" />
      </div>

      {/* ---------- minimal ambient mode ---------- */}
      <div className="pb-min-bg" aria-hidden="true" />

      {minimal ? (
        <div className="pb-min">
          {settings.showClock && (
            <div className="pb-min-clockrow">
              <div className="pb-min-date">{dateLong}</div>
              <div className="pb-min-clock">
                {hh}:{mm}
              </div>
            </div>
          )}
          <div className="pb-min-orbit">
            <OrbitViz size={240} />
          </div>
          <PabloLyricWord minimal />
          {track && (
            <div className="pb-min-track">
              {track.title} <span>· {track.artist}</span>
            </div>
          )}
        </div>
      ) : (
        <div className="pb-full">
          <div className="pb-orbit">
            <OrbitViz size={210} />
          </div>

          {settings.showClock && (
            <div className="pb-hero">
              <div className="pb-date">{dateLong}</div>
              <div className="pb-clock">
                {hh}:{mm}
              </div>
            </div>
          )}

          <PabloLyricWord />

          {settings.pabloWidgets && track && (
            <div className="pb-card">
              <CoverArt track={track} size={80} radius={14} />
              <div className="pb-card-main">
                <div className="pb-card-top">
                  <div className="pb-card-titles">
                    <div className="pb-card-title">{track.title}</div>
                    <div className="pb-card-artist">
                      {track.artist}
                      {track.album ? ` · ${track.album}` : ''}
                    </div>
                  </div>
                  <span className="pb-card-src">{sourceLabel}</span>
                </div>
                <ProgressBar value={time} max={duration} onSeek={seek} className="pb-progress" />
                <div className="pb-card-bottom">
                  <div className="pb-card-times">
                    {formatTime(time)} <span>/ {formatTime(duration)}</span>
                  </div>
                  <div className="pb-card-btns">
                    <button onClick={() => skipPrev()} aria-label="Previous">
                      <SkipBack size={15} fill="currentColor" />
                    </button>
                    <button className="pb-play" onClick={() => void togglePlay()} aria-label={isPlaying ? 'Pause' : 'Play'}>
                      {isPlaying ? <Pause size={16} fill="currentColor" /> : <Play size={16} fill="currentColor" />}
                    </button>
                    <button onClick={() => skipNext()} aria-label="Next">
                      <SkipForward size={15} fill="currentColor" />
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ---------- Luma panel ---------- */}
      {settings.pabloPanel ? (
        <LumaPanel album={phrase} />
      ) : (
        <button className="pb-luma-chip" onClick={() => patchSettings({ pabloPanel: true })}>
          <span className="pb-luma-chip-dot" /> Luma
        </button>
      )}

      <div className="pb-sign">
        PABLO <span>· AURA LIVING WALLPAPER</span>
      </div>
    </div>
  );
}
