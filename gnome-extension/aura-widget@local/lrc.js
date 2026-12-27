// AURA Widget — LRC parser and lyric timeline helpers.
// Pure JS (no GI imports) so it can be unit-tested with `gjs -m tests/test-lrc.mjs`.
//
// Supports:
//  - [mm:ss], [mm:ss.xx] (centiseconds), [mm:ss.xxx] (milliseconds), several stamps per line
//  - metadata tags ([ti:..], [ar:..], ...) and [offset:N] (positive shifts lyrics earlier)
//  - enhanced word timings <mm:ss.xx> inside a line
//  - word-level fallback: words are spread over the line proportionally to their length,
//    so the word-by-word reveal always works with plain line-level LRC
//  - instrumental / empty lines are dropped from the render list but still close the
//    timing of the previous line

const STAMP_RE = /^(\d+):(\d{1,2})(?:[.:](\d{1,3}))?$/;
const TAG_RE = /^[a-zA-Z#][\w-]*:/;

/** Parse a timestamp such as `01:23.45` into milliseconds (or null). */
export function stampToMs(text) {
  const m = STAMP_RE.exec(String(text).trim());
  if (!m) return null;
  const min = parseInt(m[1], 10);
  const sec = parseInt(m[2], 10);
  let ms = 0;
  if (m[3] !== undefined) {
    const frac = m[3];
    ms = frac.length === 1 ? parseInt(frac, 10) * 100
      : frac.length === 2 ? parseInt(frac, 10) * 10
        : parseInt(frac, 10);
  }
  return (min * 60 + sec) * 1000 + ms;
}

function parseWordTags(text) {
  const segs = [];
  let i = 0;
  let cur = '';
  let curStart = null;
  let hasTag = false;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '<') {
      const close = text.indexOf('>', i + 1);
      if (close > i + 1) {
        const t = stampToMs(text.slice(i + 1, close));
        if (t !== null) {
          hasTag = true;
          if (cur.trim()) segs.push({ text: cur, start: curStart });
          cur = '';
          curStart = t;
          i = close + 1;
          continue;
        }
      }
    }
    cur += ch;
    i++;
  }
  if (cur.trim()) segs.push({ text: cur, start: curStart });
  if (!hasTag) return { text: text.replace(/\s+/g, ' ').trim(), segs: null };
  return {
    text: segs.map(s => s.text.trim()).filter(Boolean).join(' '),
    segs,
  };
}

/** Spread `text` over [startMs, endMs] proportionally to word length. */
export function splitWordsProportional(text, startMs, endMs) {
  const tokens = String(text).split(/\s+/).filter(Boolean);
  if (!tokens.length) return [];
  const span = Math.max(1, endMs - startMs);
  const weights = tokens.map(t => 0.55 + t.length);
  const total = weights.reduce((a, b) => a + b, 0);
  const words = [];
  let acc = 0;
  for (let i = 0; i < tokens.length; i++) {
    const wStart = i === 0 ? startMs : startMs + Math.round(span * (acc / total));
    acc += weights[i];
    const wEnd = startMs + Math.round(span * (acc / total));
    words.push({ text: tokens[i], start: wStart, end: Math.max(wStart + 1, wEnd) });
  }
  return words;
}

function buildWords(text, segsRel, lineStart, lineEnd) {
  if (!text) return [];
  let words = [];
  if (segsRel && segsRel.length) {
    for (let s = 0; s < segsRel.length; s++) {
      const segStart = lineStart + (segsRel[s].rel || 0);
      let segEnd;
      if (s + 1 < segsRel.length) {
        segEnd = lineStart + (segsRel[s + 1].rel || 0);
      } else {
        segEnd = lineEnd;
      }
      if (segEnd <= segStart) segEnd = segStart + Math.max(150, Math.min(600, (lineEnd - segStart) || 300));
      words.push(...splitWordsProportional(segsRel[s].text, segStart, segEnd));
    }
  } else {
    words = splitWordsProportional(text, lineStart, lineEnd);
  }
  const n = words.length;
  for (let i = 0; i < n; i++) {
    let st = Math.max(lineStart, Math.min(words[i].start, Math.max(lineStart, lineEnd - 1)));
    if (i > 0 && st < words[i - 1].start) st = words[i - 1].start;
    words[i].start = st;
  }
  for (let i = 0; i < n; i++) {
    let en = i + 1 < n ? words[i + 1].start : lineEnd;
    if (en <= words[i].start) en = words[i].start + 200;
    words[i].end = en;
  }
  return words;
}

/**
 * Parse an LRC document into `{ synced, lines }`.
 * Each line: `{ start, end, text, words: [{ text, start, end }] }` (ms).
 * If the document has no timestamps at all, returns `{ synced: false, lines: [plain lines] }`.
 */
export function parseLrc(raw, durationMs = 0) {
  if (typeof raw !== 'string' || !raw.trim()) return { synced: false, lines: [] };
  const text = raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');

  let offset = 0;
  const offs = /\[offset:\s*([+-]?\d+)\s*\]/i.exec(text);
  if (offs) offset = parseInt(offs[1], 10) || 0;

  const entries = [];
  for (const rawLine of text.split('\n')) {
    let line = rawLine.trim();
    if (!line) continue;
    const stamps = [];
    while (line.startsWith('[')) {
      const close = line.indexOf(']');
      if (close < 0) break;
      const inner = line.slice(1, close);
      const t = stampToMs(inner);
      if (t !== null) {
        stamps.push(t);
        line = line.slice(close + 1).trimStart();
        continue;
      }
      if (TAG_RE.test(inner)) {
        line = line.slice(close + 1).trimStart();
        continue;
      }
      break;
    }
    if (!stamps.length) continue;
    const parsed = parseWordTags(line);
    const segsRel = parsed.segs
      ? parsed.segs.map(s => ({ text: s.text, rel: s.start === null ? 0 : Math.max(0, s.start - stamps[0]) }))
      : null;
    for (const st of stamps) {
      entries.push({ start: Math.max(0, st - offset), text: parsed.text, segsRel });
    }
  }

  if (!entries.length) {
    const lines = raw.replace(/\r\n?/g, '\n').split('\n').map(s => s.trim()).filter(Boolean)
      .map(s => ({ start: 0, end: 0, text: s, words: [] }));
    return { synced: false, lines };
  }

  entries.sort((a, b) => a.start - b.start);
  const lines = [];
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    let end = i + 1 < entries.length ? entries[i + 1].start : 0;
    if (end <= e.start) end = e.start + 300;
    if (i === entries.length - 1) {
      end = durationMs > e.start + 500 ? durationMs : e.start + 8000;
    }
    if (!e.text) continue; // instrumental / empty marker
    const words = buildWords(e.text, e.segsRel, e.start, end);
    lines.push({
      start: e.start,
      end,
      text: words.length ? words.map(w => w.text).join(' ') : e.text,
      words,
    });
  }
  return { synced: true, lines };
}

/**
 * Build a displayable document for the hot-swappable custom text file (lyrics.txt).
 * - If `raw` contains LRC timestamps -> synced document (same shape as parseLrc).
 * - Otherwise each non-empty line becomes a karaoke line lasting `lineMs`, with
 *   word-by-word timing spread across the line, so plain text can be shown live too.
 * Returns `{ synced, plain, lines, totalMs }` or null when the text is empty.
 */
export function parseOverride(raw, lineMs = 4000) {
  if (typeof raw !== 'string') return null;
  const text = raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
  if (!text) return null;
  if (/\[\d+:\d{1,2}(?:[.:]\d{1,3})?\]/.test(text)) {
    const doc = parseLrc(text);
    if (doc.lines.length) {
      const last = doc.lines[doc.lines.length - 1];
      return {
        synced: true, plain: false, lines: doc.lines,
        totalMs: Math.max(1, last.end || last.start + lineMs),
      };
    }
  }
  const lines = [];
  let idx = 0;
  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;
    const start = idx * lineMs;
    const end = start + lineMs;
    const words = splitWordsProportional(line, start, Math.max(start + 600, end - 600));
    lines.push({ start, end, text: line, words });
    idx++;
  }
  if (!lines.length) return null;
  return { synced: false, plain: true, lines, totalMs: lines.length * lineMs };
}

/** Index of the last line whose start <= posMs (-1 before the first line). */
export function findActiveLine(lines, posMs) {
  let lo = 0;
  let hi = lines.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].start <= posMs) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return ans;
}

/** Number of words that have started at posMs (at least 1 while the line is active). */
export function spokenWordCount(line, posMs) {
  let n = 0;
  for (const w of line.words) {
    if (w.start <= posMs) n++;
    else break;
  }
  return n;
}
