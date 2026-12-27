import { useElementSize, useLyricCursor, usePlaybackTime } from '../../hooks';
import { formatTime } from '../../lyrics/lrc';
import { seek, usePlayer } from '../../player/store';
import { useSettings } from '../../state/settings';
import { CoverArt, ProgressBar } from '../ui/Bits';
import { EmberBackdrop } from './backdrops';

export function EmberLyrics({ size }: { size: { w: number; h: number } }) {
  const { lyrics, lyricsStatus, track, isPlaying, source } = usePlayer();
  const settings = useSettings();
  const cursor = useLyricCursor(lyrics);
  const line = cursor.line;
  const W = size.w || (typeof window !== 'undefined' ? window.innerWidth : 1280);
  const H = size.h || (typeof window !== 'undefined' ? window.innerHeight : 720);
  const lineMode = settings.lyricsMode === 'line';

  const n = line ? line.words.length : 0;
  const longest = line ? Math.max(...line.words.map((w) => w.text.length), 1) : 8;
  const fs = line
    ? Math.min(
        (H * 0.7) / Math.max(1.25, n * 1.015),
        (W * 0.52) / Math.max(3.8, longest * 0.58),
        H * 0.2,
        W * 0.15,
      ) * settings.lyricScale
    : 42 * settings.lyricScale;

  return (
    <section className="emb-lyrics" style={{ fontSize: `${Math.max(16, fs)}px` }}>
      {line ? (
        <div className="emb-stack" key={`l-${line.time}`}>
          {line.words.map((w, i) => {
            let state: 'spoken' | 'current' | 'pending' | 'upcoming';
            if (lineMode) {
              if (cursor.spoken === 0) state = 'upcoming';
              else if (i === cursor.spoken - 1) state = 'current';
              else if (i < cursor.spoken) state = 'spoken';
              else state = 'pending';
            } else {
              if (i === cursor.spoken - 1) state = 'current';
              else if (i < cursor.spoken) state = 'spoken';
              else state = 'upcoming';
            }
            return (
              <div className={`emb-row emb-row-${state}`} key={i}>
                {state === 'current' && (
                  <>
                    <span className="emb-ghost emb-ghost-1" aria-hidden="true">
                      {w.text}
                    </span>
                    <span className="emb-ghost emb-ghost-2" aria-hidden="true">
                      {w.text}
                    </span>
                  </>
                )}
                <span className="emb-word">{w.text}</span>
                {state === 'current' && <span className="emb-spark" aria-hidden="true" />}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="emb-idle" key="idle">
          <div className="emb-idle-glyph">{lyricsStatus === 'loading' ? '···' : '♪'}</div>
          <div className="emb-idle-title">{track?.title ?? (source === 'capture' ? 'Live audio' : 'AURA')}</div>
          <div className="emb-idle-sub">
            {source === 'capture'
              ? 'Listening to live sound'
              : lyricsStatus === 'none'
                ? 'No synced lyrics for this track'
                : lyricsStatus === 'loading'
                  ? 'Finding synced lyrics…'
                  : track?.artist ?? (isPlaying ? '' : 'Press play')}
          </div>
          {cursor.nextLine && <div className="emb-idle-next">“{cursor.nextLine.text}”</div>}
        </div>
      )}
    </section>
  );
}

export function EmberTheme({ embedded = false }: { embedded?: boolean }) {
  const [rootRef, size] = useElementSize<HTMLDivElement>();
  const { track, duration, source } = usePlayer();
  const time = usePlaybackTime(250);

  return (
    <div className={`theme ember ${embedded ? 'embedded' : ''}`} ref={rootRef}>
      <EmberBackdrop />
      <div className="emb-vignette" />
      {!embedded && (
        <>
          <div className="emb-corner">
            {track ? (
              <>
                <CoverArt track={track} size={22} radius={6} />
                <span>
                  {track.artist} · {track.title}
                </span>
              </>
            ) : (
              <span>{source === 'capture' ? 'AURA · LIVE CAPTURE' : 'AURA'}</span>
            )}
          </div>
          <div className="emb-footer">
            <div className="emb-sign">
              EMBER <span>· AURA LIVING WALLPAPER</span>
            </div>
            <ProgressBar value={time} max={duration} onSeek={seek} className="emb-progress" showKnob={false} />
            <div className="emb-time">
              {formatTime(time)} <span>/ {formatTime(duration)}</span>
            </div>
          </div>
        </>
      )}
      <EmberLyrics size={size} />
    </div>
  );
}
