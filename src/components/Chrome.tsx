import { useEffect, useState, type CSSProperties } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  Info,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { usePlaybackTime } from '../hooks';
import { formatTime } from '../lyrics/lrc';
import {
  dismissToast,
  seek,
  setVolume,
  skipNext,
  skipPrev,
  toggleMute,
  togglePlay,
  usePlayer,
} from '../player/store';
import { patchSettings, useSettings } from '../state/settings';
import { DEMO_TRACKS } from '../audio/demoLibrary';
import { THEMES } from '../types';
import { AuraMark, Equalizer, ProgressBar } from './ui/Bits';

export function toggleFullscreen() {
  if (document.fullscreenElement) {
    void document.exitFullscreen().catch(() => {});
  } else {
    void document.documentElement.requestFullscreen().catch(() => {});
  }
}

export function useFullscreen(): boolean {
  const [fs, setFs] = useState(!!document.fullscreenElement);
  useEffect(() => {
    const on = () => setFs(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', on);
    return () => document.removeEventListener('fullscreenchange', on);
  }, []);
  return fs;
}

export function sourceLabel(player: ReturnType<typeof usePlayer>): string {
  switch (player.source) {
    case 'demo':
      return `Demo · ${DEMO_TRACKS[player.demoIndex]?.title ?? 'Synth'}`;
    case 'spotify':
      return player.spotify.connected ? `Spotify${player.spotify.deviceName ? ` · ${player.spotify.deviceName}` : ''}` : 'Spotify';
    case 'file':
      return 'Local file';
    case 'capture':
      return player.captureKind === 'system' ? 'System audio' : 'Microphone';
    case 'navidrome':
      return `Navidrome${player.navidrome.server ? ` · ${player.navidrome.server.replace(/^https?:\/\//, '')}` : ''}`;
    default:
      return 'Source';
  }
}

function sourceShort(player: ReturnType<typeof usePlayer>): string {
  switch (player.source) {
    case 'demo':
      return 'Demo';
    case 'spotify':
      return 'Spotify';
    case 'file':
      return 'File';
    case 'capture':
      return player.captureKind === 'system' ? 'System' : 'Mic';
    case 'navidrome':
      return 'Navidrome';
    default:
      return 'Source';
  }
}

// ---------------------------------------------------------------------------
// Top bar
// ---------------------------------------------------------------------------

export function TopBar({
  visible,
  onOpenSource,
  onOpenSettings,
}: {
  visible: boolean;
  onOpenSource: () => void;
  onOpenSettings: () => void;
}) {
  const player = usePlayer();
  const settings = useSettings();
  const fs = useFullscreen();

  return (
    <header className={`topbar ${visible ? 'show' : ''}`} aria-hidden={!visible}>
      <div className="topbar-brand">
        <AuraMark size={24} />
        <span className="topbar-logo">AURA</span>
      </div>

      <nav className="theme-switch" aria-label="Scenes">
        {THEMES.map((t, i) => (
          <button
            key={t.id}
            className={`theme-pill ${settings.theme === t.id ? 'active' : ''}`}
            aria-current={settings.theme === t.id ? 'page' : undefined}
            onClick={() => patchSettings({ theme: t.id })}
            title={`${t.name} — ${t.tagline} (${i + 1})`}
          >
            <span className="theme-pill-key">{i + 1}</span>
            <span className="theme-pill-name">{t.name}</span>
          </button>
        ))}
      </nav>

      <div className="topbar-right">
        <button className="topbar-source" onClick={onOpenSource} title="Change audio source">
          <Equalizer playing={player.isPlaying} className="topbar-eq" />
          <span className="topbar-source-label">{sourceLabel(player)}</span>
          <span className="topbar-source-short">{sourceShort(player)}</span>
          <ChevronDown size={14} className="topbar-chev" />
        </button>
        <button className="icon-btn tb-play" onClick={() => void togglePlay()} aria-label={player.isPlaying ? 'Pause' : 'Play'} title="Play / Pause (Space)">
          {player.isPlaying ? <Pause size={16} fill="currentColor" /> : <Play size={16} fill="currentColor" />}
        </button>
        <button className="icon-btn" onClick={onOpenSettings} aria-label="Settings" title="Settings (S)">
          <SlidersHorizontal size={16} />
        </button>
        <button className="icon-btn" onClick={toggleFullscreen} aria-label="Fullscreen" title="Fullscreen (F)">
          {fs ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
        </button>
      </div>
    </header>
  );
}

// ---------------------------------------------------------------------------
// Dock
// ---------------------------------------------------------------------------

export function Dock({ visible }: { visible: boolean }) {
  const player = usePlayer();
  const time = usePlaybackTime(150);
  const vol = player.muted ? 0 : player.volume;

  return (
    <footer className={`dock ${visible ? 'show' : ''}`} aria-hidden={!visible}>
      <div className="dock-controls">
        <button className="icon-btn" onClick={() => skipPrev()} aria-label="Previous" title="Previous / restart">
          <SkipBack size={15} fill="currentColor" />
        </button>
        <button className="dock-play" onClick={() => void togglePlay()} aria-label={player.isPlaying ? 'Pause' : 'Play'}>
          {player.isPlaying ? <Pause size={16} fill="currentColor" /> : <Play size={16} fill="currentColor" />}
        </button>
        <button className="icon-btn" onClick={() => skipNext()} aria-label="Next" title="Next">
          <SkipForward size={15} fill="currentColor" />
        </button>
      </div>
      <span className="dock-time">{formatTime(time)}</span>
      <ProgressBar value={time} max={player.duration} onSeek={seek} className="dock-progress" />
      <span className="dock-time dock-time-total">{formatTime(player.duration)}</span>
      <div className="dock-vol">
        <button className="icon-btn" onClick={toggleMute} aria-label="Mute" title="Mute (M)">
          {vol <= 0 ? <VolumeX size={15} /> : <Volume2 size={15} />}
        </button>
        <input
          type="range"
          min={0}
          max={100}
          value={Math.round(vol * 100)}
          aria-label="Volume"
          style={{ '--fill': `${Math.round(vol * 100)}%` } as CSSProperties}
          onChange={(e) => setVolume(Number(e.target.value) / 100)}
        />
      </div>
    </footer>
  );
}

// ---------------------------------------------------------------------------
// Toasts
// ---------------------------------------------------------------------------

export function Toasts() {
  const { toasts } = usePlayer();
  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((t) => (
        <div className={`toast toast-${t.kind}`} key={t.id}>
          <span className="toast-icon">
            {t.kind === 'error' ? <AlertCircle size={16} /> : t.kind === 'success' ? <CheckCircle2 size={16} /> : <Info size={16} />}
          </span>
          <span className="toast-text">{t.text}</span>
          <button className="toast-x" onClick={() => dismissToast(t.id)} aria-label="Dismiss">
            <X size={14} />
          </button>
        </div>
      ))}
    </div>
  );
}
