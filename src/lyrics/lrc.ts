import type { LyricLine, LyricWord, LyricsDoc } from '../types';

/**
 * LRC parser with support for:
 *  - standard line timestamps  [mm:ss.xx]
 *  - multiple timestamps per line
 *  - enhanced (word-level) timestamps  <mm:ss.xx>
 *  - [offset:ms] metadata
 *  - blank / "♪" lines as instrumental breaks
 * When word timestamps are missing, words are distributed across the line
 * proportionally to their length so kinetic typography still feels synced.
 */

const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));

function parseStamp(m: RegExpMatchArray): number {
  const min = parseInt(m[1], 10);
  const sec = parseInt(m[2], 10);
  const fracRaw = m[3] ?? '0';
  const frac = parseInt(fracRaw, 10) / Math.pow(10, fracRaw.length);
  return min * 60 + sec + frac;
}

interface RawLine {
  time: number;
  text: string;
  words: { t: number; text: string }[] | null;
}

function parseEnhancedWords(payload: string): { text: string; words: { t: number; text: string }[] | null } {
  const re = /<(\d{1,3}):(\d{2})(?:[.:](\d{2,3}))?>/g;
  const marks: { t: number; index: number; len: number }[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(payload))) marks.push({ t: parseStamp(m), index: m.index, len: m[0].length });
  if (marks.length === 0) {
    return { text: payload.trim(), words: null };
  }
  // text without tags
  const plain = payload.replace(re, '').replace(/\s+/g, ' ').trim();
  const chunks: { t: number; text: string }[] = [];
  for (let i = 0; i < marks.length; i++) {
    const start = marks[i].index + marks[i].len;
    const end = i + 1 < marks.length ? marks[i + 1].index : payload.length;
    const chunk = payload.slice(start, end).trim();
    if (chunk) chunks.push({ t: marks[i].t, text: chunk });
  }
  // split chunks containing multiple words and distribute timing until next chunk
  const words: { t: number; text: string }[] = [];
  for (let i = 0; i < chunks.length; i++) {
    const parts = chunks[i].text.split(/\s+/);
    const t0 = chunks[i].t;
    const t1 = i + 1 < chunks.length ? chunks[i + 1].t : t0 + 0.35 * parts.length;
    const weights = parts.map((p) => 0.6 + p.length);
    const total = weights.reduce((a, b) => a + b, 0);
    let acc = 0;
    parts.forEach((p, k) => {
      const wStart = t0 + ((t1 - t0) * acc) / total;
      words.push({ t: wStart, text: p });
      acc += weights[k];
    });
  }
  return { text: plain, words };
}

export function parseLrc(src: string, source = 'lrc'): LyricsDoc {
  const raw: RawLine[] = [];
  let offsetSec = 0;

  for (const rawLine of src.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const meta = line.match(/^\[(ti|ar|al|by|length|offset):([^\]]*)\]$/i);
    if (meta) {
      if (meta[1].toLowerCase() === 'offset') {
        const ms = parseFloat(meta[2]);
        if (Number.isFinite(ms)) offsetSec = ms / 1000;
      }
      continue;
    }
    const stamps: number[] = [];
    let rest = line;
    for (;;) {
      const m = rest.match(/^\[(\d{1,3}):(\d{2})(?:[.:](\d{2,3}))?\]/);
      if (!m) break;
      stamps.push(parseStamp(m));
      rest = rest.slice(m[0].length);
    }
    if (stamps.length === 0) continue;
    rest = rest.trim();
    const { text, words } = parseEnhancedWords(rest);
    for (const st of stamps) {
      raw.push({ time: Math.max(0, st - offsetSec), text, words });
    }
  }

  raw.sort((a, b) => a.time - b.time);

  const lines: LyricLine[] = [];
  for (let i = 0; i < raw.length; i++) {
    const cur = raw[i];
    const next = raw[i + 1];
    const isInstrumental = cur.text.length === 0 || /^[♪♫♩\s.·-]+$/.test(cur.text);
    const nextTime = next ? next.time : cur.time + 6;
    const gap = Math.max(0.3, nextTime - cur.time);

    if (isInstrumental) {
      lines.push({ time: cur.time, end: nextTime, text: '', instrumental: true, words: [] });
      continue;
    }

    const parts = cur.text.split(/\s+/).filter(Boolean);
    let words: LyricWord[];

    if (cur.words && cur.words.length > 0) {
      // Enhanced LRC word timings
      const wEnd = clamp(gap, 0.4, Math.max(2, cur.words.length * 0.9 + 0.8));
      words = cur.words.map((w, k) => {
        const start = Math.max(0, w.t - offsetSec - cur.time);
        const nextStart = k + 1 < cur.words!.length ? Math.max(start + 0.08, cur.words![k + 1].t - offsetSec - cur.time) : Math.max(start + 0.25, wEnd);
        return { text: w.text, start, end: nextStart };
      });
    } else {
      // Auto-distribute: estimate singing time from word count & characters
      const charTotal = parts.reduce((a, p) => a + p.length + 1.2, 0);
      const natural = clamp(charTotal * 0.088, 1.5, 6.5);
      const span = Math.min(gap - 0.12, natural);
      const weights = parts.map((p) => 0.55 + p.length);
      const total = weights.reduce((a, b) => a + b, 0);
      let acc = 0;
      words = parts.map((p, k) => {
        const start = (span * acc) / total;
        acc += weights[k];
        const end = (span * acc) / total;
        return { text: p, start, end: Math.max(end, start + 0.12) };
      });
    }
    const wordsRel = words.map((w) => ({ ...w, start: cur.time + w.start, end: cur.time + w.end }));
    const lineEnd = Math.max(cur.time + 0.5, wordsRel[wordsRel.length - 1].end);
    lines.push({
      time: cur.time,
      end: Math.min(next ? Math.max(lineEnd, nextTime - 0.05) : lineEnd + 1.2, next ? nextTime - 0.05 : Infinity),
      text: cur.text,
      words: wordsRel,
    });
  }

  // make sure line.end covers all words
  for (const l of lines) {
    if (l.words.length) {
      const last = l.words[l.words.length - 1];
      l.end = Math.max(l.end, last.end);
    }
  }

  return { synced: true, lines, source };
}

/** Index of the last line whose start time <= t (line-level, ignores end) */
export function findLineIndex(lines: LyricLine[], t: number): number {
  let lo = 0;
  let hi = lines.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].time <= t + 0.0001) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return ans;
}

export interface LyricCursor {
  lineIndex: number;
  line: LyricLine | null;
  wordIndex: number; // last started word (-1 before first word)
  spoken: number; // number of words whose start <= t
  totalWords: number;
  nextLine: LyricLine | null;
  done: boolean;
}

/** Compute full lyric cursor for time t (seconds, already offset-adjusted) */
export function lyricCursorAt(lines: LyricLine[], t: number): LyricCursor {
  const idx = findLineIndex(lines, t);
  if (idx < 0) {
    const first = lines.find((l) => !l.instrumental && l.words.length > 0) ?? null;
    return { lineIndex: -1, line: null, wordIndex: -1, spoken: 0, totalWords: 0, nextLine: first, done: false };
  }
  const line = lines[idx];
  let next: LyricLine | null = null;
  for (let i = idx + 1; i < lines.length; i++) {
    if (!lines[i].instrumental && lines[i].words.length > 0) {
      next = lines[i];
      break;
    }
  }
  if (line.instrumental || line.words.length === 0) {
    return { lineIndex: idx, line: null, wordIndex: -1, spoken: 0, totalWords: 0, nextLine: next, done: false };
  }
  let spoken = 0;
  let wordIndex = -1;
  for (let i = 0; i < line.words.length; i++) {
    if (line.words[i].start <= t + 0.02) {
      spoken = i + 1;
      wordIndex = i;
    } else break;
  }
  const lastEnd = line.words[line.words.length - 1].end;
  const done = t > lastEnd + 0.25;
  return {
    lineIndex: idx,
    line,
    wordIndex,
    spoken,
    totalWords: line.words.length,
    nextLine: next,
    done,
  };
}

/** Convert plain text lyrics (no timestamps) into a static doc (used for previews) */
export function plainToDoc(text: string, source = 'plain'): LyricsDoc {
  const lines: LyricLine[] = text
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s, i) => ({ time: i * 4, end: i * 4 + 4, text: s, words: [] }));
  return { synced: false, lines, source };
}

export function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) sec = 0;
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}
