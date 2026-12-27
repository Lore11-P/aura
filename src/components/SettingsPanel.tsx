import { useEffect, useState, type CSSProperties } from 'react';
import { RefreshCw, RotateCcw, X } from 'lucide-react';
import {
  applyCustomLyrics,
  refetchLyrics,
  usePlayer,
} from '../player/store';
import {
  patchSettings,
  resetSettings,
  useSettings,
  type Settings,
} from '../state/settings';
import { THEMES, type ThemeId } from '../types';
import { SpotifySection } from './SourceModal';

function Switch({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      className={`sw ${checked ? 'on' : ''}`}
      onClick={() => onChange(!checked)}
    >
      <span className="sw-dot" />
    </button>
  );
}

function SliderRow({
  label,
  value,
  min,
  max,
  step = 1,
  display,
  onChange,
  hint,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  display: string;
  onChange: (v: number) => void;
  hint?: string;
}) {
  const pct = ((value - min) / (max - min)) * 100;
  return (
    <label className="set-slider">
      <div className="set-slider-head">
        <span className="set-label">{label}</span>
        <span className="set-value">{display}</span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        style={{ '--fill': `${pct}%` } as CSSProperties}
        onChange={(e) => onChange(Number(e.target.value))}
      />
      {hint && <span className="set-hint">{hint}</span>}
    </label>
  );
}

function ToggleRow({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <div className="set-row">
      <div className="set-row-text">
        <span className="set-label">{label}</span>
        {hint && <span className="set-hint">{hint}</span>}
      </div>
      <Switch checked={checked} onChange={onChange} />
    </div>
  );
}

export function SettingsPanel({
  open,
  onClose,
  onPlayEndCard,
}: {
  open: boolean;
  onClose: () => void;
  onPlayEndCard: () => void;
}) {
  const s = useSettings();
  const player = usePlayer();
  const [lrc, setLrc] = useState('');
  const patch = (p: Partial<Settings>) => patchSettings(p);

  useEffect(() => {
    if (!open) {
      // release focus from any input inside the drawer so global shortcuts work again
      const active = document.activeElement as HTMLElement | null;
      if (active && active.closest('.drawer')) active.blur();
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const lyricsSourceLabel = !player.lyrics
    ? 'none'
    : player.lyrics.source === 'built-in'
      ? 'built-in (demo)'
      : player.lyrics.source === 'custom'
        ? 'custom LRC'
        : player.lyrics.source;

  return (
    <>
      <div className={`drawer-scrim ${open ? 'show' : ''}`} onClick={onClose} />
      <aside className={`drawer ${open ? 'open' : ''}`} aria-hidden={!open} aria-label="Settings">
        <div className="drawer-head">
          <div>
            <div className="drawer-title">Settings</div>
            <div className="drawer-sub">Scene, playback and lyrics</div>
          </div>
          <div className="drawer-head-actions">
            <button className="icon-btn" onClick={() => resetSettings()} title="Reset to defaults" aria-label="Reset settings">
              <RotateCcw size={15} />
            </button>
            <button className="icon-btn" onClick={onClose} aria-label="Close settings">
              <X size={17} />
            </button>
          </div>
        </div>

        <div className="drawer-body">
          {/* ---------------- Appearance ---------------- */}
          <section className="set-section">
            <div className="set-section-title">Scene</div>
            <div className="scene-grid">
              {(Object.keys(THUMB_CLASS) as ThemeId[]).map((id) => {
                const meta = THEMES.find((t) => t.id === id)!;
                return (
                  <button
                    key={id}
                    className={`scene-card ${s.theme === id ? 'active' : ''}`}
                    onClick={() => patch({ theme: id })}
                    title={meta.hint}
                  >
                    <span className={`scene-thumb ${THUMB_CLASS[id]}`}>
                      <span className="scene-thumb-core" />
                    </span>
                    <span className="scene-name">{meta.name}</span>
                    <span className="scene-tag">{meta.tagline}</span>
                  </button>
                );
              })}
            </div>

            <SliderRow label="Motion" value={s.motion} min={0} max={1.5} step={0.05} display={`${Math.round(s.motion * 100)}%`} onChange={(v) => patch({ motion: v })} hint="Camera drift, pulses and wallpaper movement" />
            <SliderRow label="Audio sensitivity" value={s.sensitivity} min={0.5} max={2} step={0.05} display={`${s.sensitivity.toFixed(2)}×`} onChange={(v) => patch({ sensitivity: v })} hint="How strongly visuals react to sound" />
            <SliderRow label="Glow" value={s.glow} min={0} max={1.5} step={0.05} display={`${Math.round(s.glow * 100)}%`} onChange={(v) => patch({ glow: v })} />
            <SliderRow label="Lyric size" value={s.lyricScale} min={0.75} max={1.35} step={0.01} display={`${Math.round(s.lyricScale * 100)}%`} onChange={(v) => patch({ lyricScale: v })} />
            <SliderRow label="Hue shift" value={s.hueShift} min={-180} max={180} step={1} display={`${s.hueShift}°`} onChange={(v) => patch({ hueShift: v })} />
            <ToggleRow label="Show widgets" hint="Now playing card, queue, clock chips" checked={s.showWidgets} onChange={(v) => patch({ showWidgets: v })} />
            <ToggleRow label="Show clock" checked={s.showClock} onChange={(v) => patch({ showClock: v })} />
            <ToggleRow label="Auto-switch scene with demo tracks" checked={s.autoTheme} onChange={(v) => patch({ autoTheme: v })} />
            <div className="set-row">
              <div className="set-row-text">
                <span className="set-label">Render quality</span>
                <span className="set-hint">High uses crisper WebGL &amp; canvas resolution</span>
              </div>
              <div className="segmented">
                <button className={s.quality === 'high' ? 'active' : ''} onClick={() => patch({ quality: 'high' })}>
                  High
                </button>
                <button className={s.quality === 'balanced' ? 'active' : ''} onClick={() => patch({ quality: 'balanced' })}>
                  Balanced
                </button>
              </div>
            </div>
          </section>

          {/* ---------------- Lyrics ---------------- */}
          <section className="set-section">
            <div className="set-section-title">Lyrics</div>
            <div className="set-row">
              <div className="set-row-text">
                <span className="set-label">Reveal style</span>
                <span className="set-hint">Word-by-word kinetic type or whole lines</span>
              </div>
              <div className="segmented">
                <button className={s.lyricsMode === 'word' ? 'active' : ''} onClick={() => patch({ lyricsMode: 'word' })}>
                  Word
                </button>
                <button className={s.lyricsMode === 'line' ? 'active' : ''} onClick={() => patch({ lyricsMode: 'line' })}>
                  Line
                </button>
              </div>
            </div>
            <SliderRow label="Timing offset" value={s.lyricOffsetMs} min={-1500} max={1500} step={50} display={`${s.lyricOffsetMs > 0 ? '+' : ''}${s.lyricOffsetMs} ms`} onChange={(v) => patch({ lyricOffsetMs: v })} hint="Shift lyrics earlier or later" />
            <ToggleRow label="Auto-fetch synced lyrics (LRCLIB)" checked={s.autoLyrics} onChange={(v) => patch({ autoLyrics: v })} />
            <div className="set-inline">
              <span className="set-lyrics-status">
                Current source: <strong>{player.lyricsStatus === 'loading' ? 'searching…' : lyricsSourceLabel}</strong>
              </span>
              <button className="btn btn-ghost btn-sm" onClick={() => refetchLyrics()} disabled={player.source === 'demo' || player.source === 'capture'}>
                <RefreshCw size={13} /> Refetch
              </button>
            </div>
            <div className="lrc-box">
              <textarea
                className="text-input lrc-input"
                placeholder={'[00:12.34] Paste synced LRC lyrics here…\n[00:16.02] One line per timestamp\n[00:19.50] Word sync <00:19.50>optional'}
                value={lrc}
                onChange={(e) => setLrc(e.target.value)}
                spellCheck={false}
              />
              <button
                className="btn btn-primary btn-sm"
                disabled={!lrc.trim()}
                onClick={() => {
                  if (applyCustomLyrics(lrc)) setLrc('');
                }}
              >
                Apply custom LRC
              </button>
            </div>
          </section>

          {/* ---------------- Reel mode ---------------- */}
          <section className="set-section">
            <div className="set-section-title">Reel overlay</div>
            <ToggleRow label="Show Reel overlay" hint="Hook caption + creator handle like the reference reels" checked={s.reelMode} onChange={(v) => patch({ reelMode: v })} />
            <label className="set-field">
              <span className="set-label">Hook caption</span>
              <input className="text-input" value={s.reelHook} onChange={(e) => patch({ reelHook: e.target.value })} maxLength={80} />
            </label>
            <label className="set-field">
              <span className="set-label">Creator handle</span>
              <input className="text-input" value={s.reelHandle} onChange={(e) => patch({ reelHandle: e.target.value })} maxLength={40} />
            </label>
            <button className="btn btn-ghost btn-sm" onClick={onPlayEndCard} disabled={!s.reelMode}>
              Play Instagram end card (E)
            </button>
          </section>

          {/* ---------------- Spotify ---------------- */}
          <section className="set-section">
            <div className="set-section-title">Spotify</div>
            <SpotifySection compact />
          </section>

          {/* ---------------- Shortcuts ---------------- */}
          <section className="set-section">
            <div className="set-section-title">Keyboard shortcuts</div>
            <div className="shortcut-grid">
              {[
                ['Space', 'Play / pause'],
                ['← / →', 'Seek 5 seconds'],
                ['N / P', 'Next / previous'],
                ['1 – 5', 'Switch scene'],
                ['S', 'Open settings'],
                ['F', 'Fullscreen'],
                ['H', 'Hide interface'],
                ['M', 'Mute'],
                ['E', 'End card (Reel mode)'],
                ['Esc', 'Close panels'],
              ].map(([k, v]) => (
                <div className="shortcut" key={k}>
                  <kbd>{k}</kbd>
                  <span>{v}</span>
                </div>
              ))}
            </div>
          </section>

          <div className="drawer-foot">
            AURA · Living Lyrics Wallpaper · v1.0 — Demo music is original and synthesized in real time with the Web Audio API.
          </div>
        </div>
      </aside>
    </>
  );
}

const THUMB_CLASS: Record<ThemeId, string> = {
  solaris: 'th-solaris',
  duo: 'th-duo',
  nebula: 'th-nebula',
  ember: 'th-ember',
  pablo: 'th-pablo',
};
