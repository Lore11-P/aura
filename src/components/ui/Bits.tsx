import { useRef } from 'react';
import type { TrackInfo } from '../../types';

// ---------------------------------------------------------------------------
// CoverArt – real artwork when available, generated gradient art otherwise
// ---------------------------------------------------------------------------

export function CoverArt({
  track,
  size = 48,
  radius,
  className = '',
}: {
  track: TrackInfo;
  size?: number;
  radius?: number;
  className?: string;
}) {
  const p = track.palette ?? ['#16161c', '#6b7280', '#f5f5f5'];
  const r = radius ?? Math.max(8, size * 0.2);
  if (track.coverUrl) {
    return (
      <img
        className={`cover-art ${className}`}
        src={track.coverUrl}
        alt=""
        draggable={false}
        style={{ width: size, height: size, borderRadius: r }}
      />
    );
  }
  // Generated sleeve: one flat tonal field, one glyph, one hairline.
  return (
    <div
      className={`cover-art cover-gen ${className}`}
      style={{
        width: size,
        height: size,
        borderRadius: r,
        background: `linear-gradient(160deg, ${p[1]} 0%, ${p[0]} 100%)`,
      }}
    >
      <span className="cover-glyph" style={{ fontSize: Math.round(size * 0.44), color: p[2] }}>
        {track.glyph ?? '♪'}
      </span>
    </div>
  );
}

// ---------------------------------------------------------------------------
// AuraMark – brand glyph: a pulse ring around a core
// ---------------------------------------------------------------------------

export function AuraMark({ size = 28, className = '' }: { size?: number; className?: string }) {
  // Flat broadcast glyph in one solid colour (inherits `currentColor`).
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 40 40" fill="none" aria-hidden="true">
      <circle cx="20" cy="20" r="3.4" fill="currentColor" />
      <path d="M12.5 12.5a10.6 10.6 0 0 0 0 15M27.5 12.5a10.6 10.6 0 0 1 0 15" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" />
      <path d="M7.6 7.6a17.5 17.5 0 0 0 0 24.8M32.4 7.6a17.5 17.5 0 0 1 0 24.8" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" opacity=".5" />
    </svg>
  );
}

// ---------------------------------------------------------------------------
// Equalizer – tiny animated bars (CSS driven)
// ---------------------------------------------------------------------------

export function Equalizer({ playing, className = '' }: { playing: boolean; className?: string }) {
  return (
    <span className={`eq ${playing ? '' : 'eq-paused'} ${className}`} aria-hidden="true">
      <i />
      <i />
      <i />
      <i />
    </span>
  );
}

// ---------------------------------------------------------------------------
// ProgressBar – seekable progress bar
// ---------------------------------------------------------------------------

export function ProgressBar({
  value,
  max,
  onSeek,
  className = '',
  showKnob = true,
}: {
  value: number;
  max: number;
  onSeek?: (t: number) => void;
  className?: string;
  showKnob?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  const pct = max > 0 ? Math.max(0, Math.min(1, value / max)) : 0;

  const seekFromEvent = (clientX: number) => {
    if (!onSeek || !ref.current || max <= 0) return;
    const r = ref.current.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (clientX - r.left) / r.width));
    onSeek(x * max);
  };

  return (
    <div
      ref={ref}
      className={`progress ${onSeek ? 'progress-seekable' : ''} ${showKnob ? '' : 'progress-noknob'} ${className}`}
      role="slider"
      aria-label="Seek"
      aria-valuemin={0}
      aria-valuemax={Math.round(max)}
      aria-valuenow={Math.round(value)}
      tabIndex={onSeek ? 0 : -1}
      onPointerDown={(e) => {
        if (!onSeek) return;
        dragging.current = true;
        e.currentTarget.setPointerCapture(e.pointerId);
        seekFromEvent(e.clientX);
      }}
      onPointerMove={(e) => {
        if (dragging.current) seekFromEvent(e.clientX);
      }}
      onPointerUp={(e) => {
        dragging.current = false;
        try {
          e.currentTarget.releasePointerCapture(e.pointerId);
        } catch {
          /* noop */
        }
      }}
      onKeyDown={(e) => {
        if (!onSeek) return;
        if (e.key === 'ArrowRight') onSeek(Math.min(max, value + 5));
        if (e.key === 'ArrowLeft') onSeek(Math.max(0, value - 5));
      }}
    >
      <div className="progress-track">
        <div className="progress-fill" style={{ width: `${pct * 100}%` }}>
          <span className="progress-knob" />
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Instagram-style glyph (used by Reel overlay / end card)
// ---------------------------------------------------------------------------

export function InstaGlyph({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect x="2.5" y="2.5" width="19" height="19" rx="5.6" stroke="currentColor" strokeWidth="2" />
      <circle cx="12" cy="12" r="4.4" stroke="currentColor" strokeWidth="2" />
      <circle cx="17.4" cy="6.6" r="1.25" fill="currentColor" />
    </svg>
  );
}
