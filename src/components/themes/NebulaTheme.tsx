import { useMemo } from 'react';
import { useElementSize, useLyricCursor, usePlaybackTime } from '../../hooks';
import { formatTime } from '../../lyrics/lrc';
import { seek, usePlayer } from '../../player/store';
import { useSettings } from '../../state/settings';
import { ProgressBar } from '../ui/Bits';
import { NebulaBackdrop } from './backdrops';

function lineNumber(lyrics: ReturnType<typeof usePlayer>['lyrics'], lineIndex: number): { index: number; total: number } {
  if (!lyrics) return { index: 0, total: 0 };
  let total = 0;
  let index = 0;
  for (let i = 0; i < lyrics.lines.length; i++) {
    const l = lyrics.lines[i];
    if (!l.instrumental && l.words.length > 0) {
      total++;
      if (i <= lineIndex) index = total;
    }
  }
  return { index, total };
}

export function NebulaLyrics({ size }: { size: { w: number; h: number } }) {
  const { lyrics, lyricsStatus, track, isPlaying, source } = usePlayer();
  const settings = useSettings();
  const cursor = useLyricCursor(lyrics);
  const line = cursor.line;
  const W = size.w || (typeof window !== 'undefined' ? window.innerWidth : 1280);
  const H = size.h || (typeof window !== 'undefined' ? window.innerHeight : 720);
  const narrow = W < 720;
  const lineMode = settings.lyricsMode === 'line';

  const n = line ? line.words.length : 0;
  const longest = line ? Math.max(...line.words.map((w) => w.text.length), 1) : 8;
  const fs = line
    ? Math.min(
        W * (narrow ? 0.068 : 0.052),
        (H * 0.6) / Math.max(1.2, n * 1.07),
        (W * (narrow ? 0.6 : 0.4)) / Math.max(4.6, longest * 0.6),
        H * 0.102,
      ) * settings.lyricScale
    : 44 * settings.lyricScale;

  const { index, total } = useMemo(() => lineNumber(lyrics, cursor.lineIndex), [lyrics, cursor.lineIndex]);

  return (
    <section className="nb-lyrics" style={{ fontSize: `${Math.max(18, fs)}px` }}>
      {line ? (
        <>
          <div className="nb-counter">
            <span className="nb-counter-now">{String(index).padStart(2, '0')}</span>
            <span className="nb-counter-total">/ {String(total).padStart(2, '0')}</span>
            <span className="nb-counter-dot" />
            <span className="nb-counter-label">{isPlaying ? 'WORD BY WORD' : 'PAUSED'}</span>
          </div>
          <div className="nb-stack" key={`l-${line.time}`}>
            {line.words.map((w, i) => {
              let state: 'spoken' | 'current' | 'pending' | 'next' | 'upcoming';
              if (lineMode) {
                if (cursor.spoken === 0) state = i === 0 ? 'next' : 'upcoming';
                else if (i === cursor.spoken - 1) state = 'current';
                else if (i < cursor.spoken) state = 'spoken';
                else state = 'pending';
              } else {
                if (i === cursor.spoken - 1) state = 'current';
                else if (i < cursor.spoken) state = 'spoken';
                else if (i === cursor.spoken) state = 'next';
                else state = 'upcoming';
              }
              return (
                <div className={`nb-row nb-row-${state}`} key={i}>
                  <span className="nb-word">{w.text}</span>
                </div>
              );
            })}
          </div>
        </>
      ) : (
        <div className="nb-idle" key="idle">
          <div className="nb-counter">
            <span className="nb-counter-total">
              {lyricsStatus === 'loading'
                ? 'SEARCHING LYRICS…'
                : lyrics?.instrumental
                  ? 'INSTRUMENTAL'
                  : source === 'capture'
                    ? 'LIVE AUDIO'
                    : 'AURA'}
            </span>
          </div>
          <div className="nb-idle-title">{track?.title ?? (source === 'capture' ? 'Listening…' : 'Nothing playing')}</div>
          <div className="nb-idle-sub">
            {source === 'capture'
              ? 'Visualiser reacting to live sound'
              : lyricsStatus === 'none'
                ? 'No synced lyrics for this track — enjoy the view'
                : track?.artist ?? 'Connect Spotify or play a demo track'}
          </div>
          {cursor.nextLine && <div className="nb-idle-next">“{cursor.nextLine.text}”</div>}
        </div>
      )}
    </section>
  );
}

export function NebulaTheme({ embedded = false }: { embedded?: boolean }) {
  const [rootRef, size] = useElementSize<HTMLDivElement>();
  const { track, duration, source } = usePlayer();
  const time = usePlaybackTime(250);
  const label = track ? `${track.artist} · ${track.title}` : source === 'capture' ? 'AURA · LIVE CAPTURE' : 'AURA';

  return (
    <div className={`theme nebula ${embedded ? 'embedded' : ''}`} ref={rootRef}>
      <NebulaBackdrop />
      <div className="nb-vignette" />
      {!embedded && (
        <>
          <div className="nb-corner">{label}</div>
          <div className="nb-footer">
            <div className="nb-sign">
              NEBULA <span>· AURA LIVING WALLPAPER</span>
            </div>
            <ProgressBar value={time} max={duration} onSeek={seek} className="nb-progress" showKnob={false} />
            <div className="nb-time">
              {formatTime(time)} <span>/ {formatTime(duration)}</span>
            </div>
          </div>
        </>
      )}
      <NebulaLyrics size={size} />
    </div>
  );
}
