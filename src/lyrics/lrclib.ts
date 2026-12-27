import type { LyricsDoc } from '../types';
import { parseLrc } from './lrc';

/**
 * LRCLIB (https://lrclib.net) – free, open, CORS-enabled synced lyrics API.
 * Docs: https://lrclib.net/docs
 */

const API = 'https://lrclib.net/api';
const CACHE_KEY = 'aura.lyrics.cache.v1';
const mem = new Map<string, LyricsDoc | null>();

interface LrclibRecord {
  id: number;
  trackName: string;
  artistName: string;
  albumName?: string;
  duration?: number;
  instrumental?: boolean;
  plainLyrics?: string | null;
  syncedLyrics?: string | null;
}

function cacheId(q: LyricsQuery): string {
  return `${(q.artist || '').toLowerCase()}|${(q.title || '').toLowerCase()}|${Math.round(q.duration || 0)}`;
}

function readDiskCache(): Record<string, { source: string; synced: string } | null> {
  try {
    return JSON.parse(localStorage.getItem(CACHE_KEY) || '{}');
  } catch {
    return {};
  }
}

function writeDiskCache(id: string, doc: LyricsDoc | null) {
  try {
    const all = readDiskCache();
    all[id] = doc ? { source: doc.source, synced: JSON.stringify(doc) } : null;
    const keys = Object.keys(all);
    if (keys.length > 40) delete all[keys[0]];
    localStorage.setItem(CACHE_KEY, JSON.stringify(all));
  } catch {
    /* storage full / private mode */
  }
}

export interface LyricsQuery {
  title: string;
  artist: string;
  album?: string;
  duration?: number;
}

function fromRecord(rec: LrclibRecord): LyricsDoc | null {
  if (rec.instrumental) {
    return { synced: true, lines: [], source: 'lrclib', instrumental: true };
  }
  if (rec.syncedLyrics && rec.syncedLyrics.trim().length > 0) {
    const doc = parseLrc(rec.syncedLyrics, 'LRCLIB');
    if (doc.lines.length > 0) return doc;
  }
  return null;
}

export async function fetchLyrics(q: LyricsQuery): Promise<LyricsDoc | null> {
  const id = cacheId(q);
  if (mem.has(id)) return mem.get(id)!;

  const disk = readDiskCache();
  if (id in disk) {
    const entry = disk[id];
    let doc: LyricsDoc | null = null;
    if (entry) {
      try {
        doc = JSON.parse(entry.synced) as LyricsDoc;
      } catch {
        doc = null;
      }
    }
    mem.set(id, doc);
    return doc;
  }

  let result: LyricsDoc | null = null;
  const artist = q.artist.split(/,|&| feat/i)[0].trim();

  // 1) exact-ish lookup (needs both artist and title)
  if (artist) {
    try {
      const params = new URLSearchParams({ artist_name: artist, track_name: q.title });
      if (q.album) params.set('album_name', q.album);
      if (q.duration && q.duration > 5) params.set('duration', String(Math.round(q.duration)));
      const res = await fetch(`${API}/get?${params.toString()}`, { headers: { Accept: 'application/json' } });
      if (res.ok) {
        const rec = (await res.json()) as LrclibRecord;
        result = fromRecord(rec);
      }
    } catch {
      /* network / CORS error → try search */
    }
  }

  // 2) fuzzy search fallback
  if (!result) {
    try {
      const params = new URLSearchParams();
      if (artist) {
        params.set('track_name', q.title);
        params.set('artist_name', artist);
      } else {
        params.set('q', q.title);
      }
      const res = await fetch(`${API}/search?${params.toString()}`, { headers: { Accept: 'application/json' } });
      if (res.ok) {
        const arr = (await res.json()) as LrclibRecord[];
        const candidates = arr.filter((r) => r.syncedLyrics && r.syncedLyrics.trim().length > 0);
        if (candidates.length) {
          candidates.sort((a, b) => {
            const da = q.duration ? Math.abs((a.duration ?? 0) - q.duration) : 0;
            const db = q.duration ? Math.abs((b.duration ?? 0) - q.duration) : 0;
            return da - db;
          });
          result = fromRecord(candidates[0]);
        } else {
          // instrumental?
          const inst = arr.find((r) => r.instrumental);
          if (inst) result = { synced: true, lines: [], source: 'lrclib', instrumental: true };
        }
      }
    } catch {
      /* offline */
    }
  }

  mem.set(id, result);
  writeDiskCache(id, result);
  return result;
}

/** Guess artist/title from a filename like "Artist - Title (Official Audio).mp3" */
export function guessFromFilename(name: string): { title: string; artist: string } {
  const base = name
    .replace(/\.[a-z0-9]{2,5}$/i, '')
    .replace(/[\(\[][^\)\]]*(official|audio|lyrics?|video|visualizer|hd|4k|remaster\w*)[^\)\]]*[\)\]]/gi, '')
    .replace(/[_]+/g, ' ')
    .trim();
  const m = base.match(/^(.{1,80}?)\s[-–—]\s(.+)$/);
  if (m) return { artist: m[1].trim(), title: m[2].trim() };
  return { artist: '', title: base };
}
