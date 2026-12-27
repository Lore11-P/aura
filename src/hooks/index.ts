import { useEffect, useRef, useState, type RefObject } from 'react';
import { audioEngine } from '../audio/engine';
import { lyricCursorAt, type LyricCursor } from '../lyrics/lrc';
import { playerNow } from '../player/store';
import { useSetting } from '../state/settings';
import type { LyricsDoc } from '../types';

const EMPTY_CURSOR: LyricCursor = {
  lineIndex: -1,
  line: null,
  wordIndex: -1,
  spoken: 0,
  totalWords: 0,
  nextLine: null,
  done: false,
};

/**
 * Subscribes to the playback clock and returns the lyric cursor.
 * Re-renders only when the active line / word actually changes.
 */
export function useLyricCursor(lyrics: LyricsDoc | null): LyricCursor {
  const offsetMs = useSetting('lyricOffsetMs');
  const [cursor, setCursor] = useState<LyricCursor>(EMPTY_CURSOR);

  useEffect(() => {
    if (!lyrics || lyrics.lines.length === 0) {
      setCursor(EMPTY_CURSOR);
      return;
    }
    const off = offsetMs / 1000;
    let raf = 0;
    let key = '';
    const tick = () => {
      const c = lyricCursorAt(lyrics.lines, playerNow() + off);
      const k = `${c.lineIndex}|${c.spoken}|${c.nextLine ? c.nextLine.time : -1}`;
      if (k !== key) {
        key = k;
        setCursor(c);
      }
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, [lyrics, offsetMs]);

  return cursor;
}

/** Re-renders on an interval with the live playback position (for progress bars). */
export function usePlaybackTime(intervalMs = 200): number {
  const [t, setT] = useState(() => playerNow());
  useEffect(() => {
    const id = window.setInterval(() => setT(playerNow()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);
  return t;
}

/** Wall clock, updated on an interval. */
export function useNow(intervalMs = 1000): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);
  return now;
}

/** Tracks an element's content-box size with a ResizeObserver. */
export function useElementSize<T extends HTMLElement>(): [RefObject<T | null>, { w: number; h: number }] {
  const ref = useRef<T | null>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      const r = el.getBoundingClientRect();
      setSize((prev) => {
        const w = Math.round(r.width);
        const h = Math.round(r.height);
        return prev.w === w && prev.h === h ? prev : { w, h };
      });
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, size];
}

export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => (typeof window !== 'undefined' ? window.matchMedia(query).matches : false));
  useEffect(() => {
    const mq = window.matchMedia(query);
    const handler = () => setMatches(mq.matches);
    handler();
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, [query]);
  return matches;
}

/** Smoothed audio frame values exposed as CSS variables on a root element. */
export function useAudioCssVars(ref: React.RefObject<HTMLElement | null>) {
  useEffect(() => {
    let raf = 0;
    let last = 0;
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      if (now - last < 33) return;
      last = now;
      const el = ref.current;
      if (!el) return;
      const fr = audioEngine.getFrame();
      el.style.setProperty('--beat', fr.beat.toFixed(3));
      el.style.setProperty('--energy', fr.energy.toFixed(3));
      el.style.setProperty('--bass', fr.bass.toFixed(3));
      el.style.setProperty('--treble', fr.treble.toFixed(3));
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [ref]);
}
