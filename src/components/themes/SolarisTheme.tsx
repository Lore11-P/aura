import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Pause, Play, SkipBack, SkipForward } from 'lucide-react';
import { DEMO_TRACKS } from '../../audio/demoLibrary';
import { useAudioCssVars, useLyricCursor, useNow, usePlaybackTime } from '../../hooks';
import { formatTime, type LyricCursor } from '../../lyrics/lrc';
import { seek, skipNext, skipPrev, togglePlay, usePlayer } from '../../player/store';
import { useSettings } from '../../state/settings';
import type { LyricLine, LyricsDoc, TrackInfo } from '../../types';
import { CoverArt, Equalizer, ProgressBar } from '../ui/Bits';
import { SolarisScene } from './solarisScene';

// ---------------------------------------------------------------------------
// Lyrics overlay
// ---------------------------------------------------------------------------

function findPrevLine(lyrics: LyricsDoc | null, cursor: LyricCursor): LyricLine | null {
  if (!lyrics || cursor.lineIndex < 0) return null;
  for (let i = cursor.lineIndex - 1; i >= 0; i--) {
    const l = lyrics.lines[i];
    if (!l.instrumental && l.words.length > 0) return l;
  }
  return null;
}

function SolarisLyrics() {
  const { lyrics, lyricsStatus, track, isPlaying, source, spotify } = usePlayer();
  const settings = useSettings();
  const cursor = useLyricCursor(lyrics);
  const line = cursor.line;
  const prev = useMemo(() => findPrevLine(lyrics, cursor), [lyrics, cursor]);

  const kicker =
    lyricsStatus === 'loading'
      ? 'FINDING LYRICS…'
      : line
        ? 'LIVE LYRICS'
        : lyrics?.instrumental
          ? 'INSTRUMENTAL'
          : lyricsStatus === 'none' || source === 'capture'
            ? 'AURA LIVE'
            : isPlaying
              ? 'NOW PLAYING'
              : 'PAUSED';

  // which words are visible: line mode shows everything once the line starts
  const lineMode = settings.lyricsMode === 'line';
  const activeWords = line ? line.words.map((w, i) => {
    let state: 'upcoming' | 'current' | 'spoken';
    if (lineMode) state = cursor.spoken > 0 ? (i === cursor.spoken - 1 ? 'current' : 'spoken') : 'upcoming';
    else state = i >= cursor.spoken ? 'upcoming' : i === cursor.spoken - 1 ? 'current' : 'spoken';
    return { text: w.text, state };
  }) : [];

  return (
    <section
      className="sol-lyrics"
      style={{ fontSize: `calc(clamp(26px, 3.2vw, 62px) * ${settings.lyricScale})` }}
    >
      <div className="sol-kicker">
        <span className={`sol-live-dot ${isPlaying ? '' : 'idle'}`} />
        {kicker}
        <span className="sol-kicker-sep">/</span>
        <span className="sol-kicker-track">{track?.title?.toUpperCase() ?? 'AURA WALLPAPER'}</span>
      </div>

      {line ? (
        <div className="sol-lines">
          {prev && (
            <div className="sol-line sol-line-prev" key={`p-${prev.time}`}>
              {prev.text}
            </div>
          )}
          <div className="sol-line sol-line-active" key={`a-${line.time}`}>
            {activeWords.map((w, i) => (
              <span key={i} className={`sol-word sol-word-${w.state}`}>
                {w.text}
              </span>
            ))}
          </div>
          {cursor.nextLine && (
            <div className="sol-line sol-line-next" key={`n-${cursor.nextLine.time}`}>
              {cursor.nextLine.text}
            </div>
          )}
        </div>
      ) : (
        <div className="sol-lines">
          <div className="sol-line sol-line-idle">
            {track?.title ?? (source === 'capture' ? 'Live audio' : 'AURA')}
          </div>
          <div className="sol-idle-sub">
            {source === 'capture'
              ? 'Reactive visualiser listening to live sound'
              : lyricsStatus === 'loading'
                ? 'Searching LRCLIB for synced lyrics…'
                : lyricsStatus === 'none'
                  ? 'No synced lyrics for this track — sit back and enjoy the visuals'
                  : source === 'spotify' && spotify.error
                    ? spotify.error
                    : source === 'spotify' && !track
                      ? 'Play a song on Spotify — AURA will follow along'
                      : track?.artist ?? 'Living lyrics wallpaper'}
          </div>
          {cursor.nextLine && (
            <div className="sol-line sol-line-next sol-line-upnext" key={`u-${cursor.nextLine.time}`}>
              {cursor.nextLine.text}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Widgets
// ---------------------------------------------------------------------------

function SolarisWidgets() {
  const player = usePlayer();
  const { track, spotifyQueue, demoIndex, source, spotify, isPlaying, duration } = player;
  const settings = useSettings();
  const time = usePlaybackTime(250);
  const now = useNow(1000);

  const queue: TrackInfo[] = useMemo(() => {
    if (source === 'demo') {
      return [1, 2].map((k) => DEMO_TRACKS[(demoIndex + k) % DEMO_TRACKS.length]).map((t) => ({
        id: t.id,
        title: t.title,
        artist: t.artist,
        album: t.album,
        duration: t.duration,
        palette: t.palette,
        glyph: t.glyph,
      }));
    }
    if (source === 'spotify') return spotifyQueue.slice(0, 3);
    return [];
  }, [source, demoIndex, spotifyQueue]);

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

  return (
    <aside className="sol-widgets">
      {settings.showWidgets && track && (
        <div className="glass sol-card sol-np">
          <div className="sol-np-head">
            <CoverArt track={track} size={48} radius={12} />
            <div className="sol-np-meta">
              <div className="sol-label">NOW PLAYING</div>
              <div className="sol-np-title">{track.title}</div>
              <div className="sol-np-artist">{track.artist}</div>
            </div>
            <Equalizer playing={isPlaying} />
          </div>
          <ProgressBar value={time} max={duration} onSeek={seek} className="sol-progress" />
          <div className="sol-np-times">
            <span>{formatTime(time)}</span>
            <span>{formatTime(duration)}</span>
          </div>
          <div className="sol-np-actions">
            <button className="sol-iconbtn" onClick={() => skipPrev()} aria-label="Previous">
              <SkipBack size={15} fill="currentColor" />
            </button>
            <button className="sol-iconbtn sol-playbtn" onClick={() => void togglePlay()} aria-label={isPlaying ? 'Pause' : 'Play'}>
              {isPlaying ? <Pause size={15} fill="currentColor" /> : <Play size={15} fill="currentColor" />}
            </button>
            <button className="sol-iconbtn" onClick={() => skipNext()} aria-label="Next">
              <SkipForward size={15} fill="currentColor" />
            </button>
            <span className="sol-src-tag">{sourceLabel}</span>
          </div>
        </div>
      )}

      {settings.showWidgets && queue.length > 0 && (
        <div className="glass sol-card sol-queue">
          <div className="sol-label sol-q-label">{source === 'spotify' ? 'UP NEXT' : 'AFTER THIS'}</div>
          {queue.map((t, i) => (
            <div className="sol-q-item" key={`${t.id}-${i}`}>
              <CoverArt track={t} size={34} radius={9} />
              <div className="sol-q-text">
                <div className="sol-q-title">{t.title}</div>
                <div className="sol-q-artist">{t.artist}</div>
              </div>
            </div>
          ))}
        </div>
      )}

      {settings.showClock && (
        <div className="glass sol-card sol-chip">
          <div className="sol-chip-time">
            {now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })}
          </div>
          <div className="sol-chip-meta">
            <span>{now.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}</span>
            <span className={spotify.error && source === 'spotify' ? 'sol-chip-warn' : ''}>
              {source === 'spotify' && spotify.error
                ? 'SPOTIFY · WAITING'
                : spotify.connected && source === 'spotify'
                  ? `SPOTIFY · ${(spotify.deviceName || 'LIVE').toUpperCase()}`
                  : 'AURA · LIVING WALLPAPER'}
            </span>
          </div>
        </div>
      )}
    </aside>
  );
}

// ---------------------------------------------------------------------------
// RGB keyboard silhouette
// ---------------------------------------------------------------------------

const KB_ROWS: { keys: string[]; accents?: Record<number, 1 | 2> }[][] = [
  [
    { keys: ['esc', '1', '2', '3', '4', '5', '6', '7', '8', '9', '0', '-', '=', 'del'] },
    { keys: ['tab', 'Q', 'W', 'E', 'R', 'T', 'Y', 'U', 'I', 'O', 'P', '[', ']'], accents: { 1: 1, 2: 1 } },
    { keys: ['caps', 'A', 'S', 'D', 'F', 'G', 'H', 'J', 'K', 'L', ';', "'", 'return'], accents: { 1: 2, 2: 1, 3: 2 } },
    { keys: ['shift', 'Z', 'X', 'C', 'V', 'B', 'N', 'M', ',', '.', '/', 'shift'], accents: { 1: 2, 2: 1, 3: 2 } },
    { keys: ['fn', 'ctrl', 'opt', 'cmd', ' ', 'cmd', 'opt', '◀', '▲', '▼', '▶'] },
  ],
];

function SolarisKeyboard() {
  return (
    <div className="solaris-keyboard" aria-hidden="true">
      <div className="kb">
        {KB_ROWS.map((rowGroup, r) =>
          rowGroup.map((row, k) => (
            <div className="kb-row" key={`${r}-${k}`}>
              {row.keys.map((key, i) => {
                const accent = row.accents?.[i];
                const wide = key === ' ' || key === 'shift' || key === 'return' || key === 'caps' || key === 'cmd' || key === 'opt';
                return (
                  <span
                    key={i}
                    className={`kb-key ${accent ? `kb-accent-${accent}` : ''} ${key === ' ' ? 'kb-space' : ''} ${wide ? 'kb-wide' : ''}`}
                  >
                    {key.length === 1 && key !== ' ' ? key : ''}
                  </span>
                );
              })}
            </div>
          )),
        )}
      </div>
      <div className="kb-glow" />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Theme
// ---------------------------------------------------------------------------

export function SolarisTheme() {
  const rootRef = useRef<HTMLDivElement>(null);
  const glRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<SolarisScene | null>(null);
  const settings = useSettings();
  const [failed, setFailed] = useState(false);

  const optsRef = useRef({
    motion: settings.motion,
    glow: settings.glow,
    quality: settings.quality,
  });
  optsRef.current = { motion: settings.motion, glow: settings.glow, quality: settings.quality };

  useAudioCssVars(rootRef);

  useEffect(() => {
    const host = glRef.current;
    if (!host) return;
    let scene: SolarisScene | null = null;
    try {
      scene = new SolarisScene(host, {
        getMotion: () => optsRef.current.motion,
        getGlow: () => optsRef.current.glow,
        getQuality: () => optsRef.current.quality,
      });
      sceneRef.current = scene;
    } catch {
      setFailed(true);
    }
    return () => {
      scene?.dispose();
      sceneRef.current = null;
    };
  }, []);

  useEffect(() => {
    sceneRef.current?.resize();
  }, [settings.quality]);

  const hue = settings.hueShift;
  const vars = {
    '--kb-hue': 214 + hue,
  } as CSSProperties;

  return (
    <div className="theme solaris" ref={rootRef} style={vars}>
      <div
        className="solaris-gl"
        ref={glRef}
        style={{ filter: hue ? `hue-rotate(${hue}deg)` : undefined }}
      />
      {failed && <div className="solaris-fallback" />}
      <div className="solaris-vignette" />
      <div className="solaris-floor" />

      <SolarisLyrics />
      <SolarisWidgets />
      <SolarisKeyboard />

      <div className="sol-sign">
        <span className="sol-sign-mark">SOLARIS</span>
        <span className="sol-sign-sub">AURA LIVING WALLPAPER</span>
      </div>
    </div>
  );
}
