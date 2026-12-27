// AURA Widget — pure lyricing logic (no GI imports): turns a parsed LRC document plus a
// playback position into the three labels (previous line, active line markup, next line).

const WORD_COLOR = '#fff7ec';
const UPCOMING_ALPHA = 42; // percent, for words not sung yet

/** Escape text for Pango markup. */
export function escapeMarkup(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Pango markup for the active line: words already sung are warm white, upcoming words
 * are the same colour at reduced alpha so they adapt to any wallpaper.
 */
export function buildLineMarkup(line, spoken) {
  const parts = [];
  for (let i = 0; i < line.words.length; i++) {
    const text = escapeMarkup(line.words[i].text);
    if (i < spoken) parts.push(`<span foreground="${WORD_COLOR}">${text}</span>`);
    else parts.push(`<span foreground="${WORD_COLOR}" alpha="${UPCOMING_ALPHA}%">${text}</span>`);
  }
  return parts.join(' ');
}

/**
 * Compute what the widget shows at `posMs`:
 * `{ key, prev, curMarkup, next }` where `key` changes only when a word lights up.
 */
export function lyricFrame(doc, posMs) {
  if (!doc || !Array.isArray(doc.lines) || !doc.lines.length) return null;
  const lines = doc.lines;
  let lo = 0;
  let hi = lines.length - 1;
  let idx = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].start <= posMs) {
      idx = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  if (idx < 0) return { key: 'pre#0', prev: '', curMarkup: '', next: lines[0].text };
  const cur = lines[idx];
  let spoken = 0;
  for (const w of cur.words) {
    if (w.start <= posMs) spoken++;
    else break;
  }
  spoken = Math.max(1, Math.min(spoken, cur.words.length || 1));
  return {
    key: `${idx}#${spoken}`,
    prev: idx > 0 ? lines[idx - 1].text : '',
    curMarkup: buildLineMarkup(cur, spoken),
    next: idx + 1 < lines.length ? lines[idx + 1].text : '',
  };
}
