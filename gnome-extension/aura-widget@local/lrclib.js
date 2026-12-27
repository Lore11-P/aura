// AURA Widget — LRCLIB client with an on-disk cache (libsoup 3 + Gio + GLib).
// Looks up synced lyrics for a track: exact /api/get first, then /api/search with a small
// fuzzy scoring (title, artist, album, duration).

import Soup from 'gi://Soup';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import { parseLrc } from './lrc.js';

const API = 'https://lrclib.net/api';
const UA = 'AURA-Widget/1.0 (GNOME Shell native lyrics widget)';

function fold(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[’'`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanTitle(title) {
  return String(title || '')
    .replace(/\s*[([][^)\]]*(remaster|remastered|live|version|edit|mono|stereo|deluxe|explicit|single|radio)[^)\]]*[)\]]\s*/gi, ' ')
    .replace(/\s+-\s+(remaster(ed)?|live|radio edit|single version|album version|mono|stereo).*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function primaryArtist(artist) {
  return String(artist || '').split(/\s*(?:,|&|;|\/|\bfeat\.?\b|\bft\.?\b|\bwith\b|\band\b)\s*/i)[0].trim();
}

function tokens(s) {
  return fold(s).split(/[^a-z0-9]+/).filter(Boolean);
}

function similarity(a, b) {
  const fa = fold(a);
  const fb = fold(b);
  if (!fa || !fb) return 0;
  if (fa === fb) return 1;
  if (fa.includes(fb) || fb.includes(fa)) return 0.75 + 0.2 * Math.min(fa.length, fb.length) / Math.max(fa.length, fb.length);
  const ta = new Set(tokens(a));
  const tb = new Set(tokens(b));
  let inter = 0;
  for (const t of ta) if (tb.has(t)) inter++;
  const union = ta.size + tb.size - inter;
  return union > 0 ? 0.7 * (inter / union) : 0;
}

function durationScore(candSec, wantSec) {
  if (!wantSec || !candSec) return 0.5;
  const d = Math.abs(candSec - wantSec);
  if (d <= 3) return 1.0;
  if (d <= 10) return 1.0 - ((d - 3) / 7) * 0.5;
  return Math.max(-1.5, 0.5 - (d -10) * 0.03);
}

/** Pick the best synced candidate from an LRCLIB search result. */
export function pickBestCandidate(list, { artist, title, album, durationSec }) {
  let best = null;
  let bestScore = -Infinity;
  for (const c of list || []) {
    if (!c || typeof c.syncedLyrics !== 'string' || !c.syncedLyrics.trim()) continue;
    if (c.instrumental) continue;
    const titleSim = similarity(c.trackName, title);
    if (titleSim < 0.4) continue;
    const artistSim = artist ? similarity(c.artistName, artist) : 0;
    if (artist && artistSim < 0.35) continue;
    const albumSim = album ? similarity(c.albumName, album) : 0;
    const score = 2.0 * titleSim + 1.5 * artistSim + 0.8 * albumSim + 1.5 * durationScore(c.duration, durationSec);
    if (score > bestScore) {
      bestScore = score;
      best = c;
    }
  }
  return best;
}

function encodeParams(obj) {
  return Object.entries(obj)
    .filter(([, v]) => v !== '' && v !== undefined && v !== null)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
    .join('&');
}

function cacheKey({ artist, title, album, durationSec }) {
  return [fold(artist), fold(title), fold(album), Math.round(durationSec || 0)].join('|');
}

export class LyricsService {
  constructor({ cacheDir = null, userAgent = UA, timeout = 10, log = () => {} } = {}) {
    this._log = log;
    this._session = new Soup.Session({ user_agent: userAgent, timeout, idle_timeout: 20 });
    this._cancellable = new Gio.Cancellable();
    this._cacheDir = cacheDir || GLib.build_filenamev([GLib.get_user_cache_dir(), 'aura-widget', 'lyrics']);
    this._mem = new Map(); // key -> parsed doc (or null for "no lyrics")
    this._pending = new Map(); // key -> [callbacks]
  }

  destroy() {
    try {
      this._cancellable.cancel();
      this._session.abort();
    } catch (e) {
      /* already gone */
    }
  }

  /**
   * Look up lyrics for `{ artist, title, album, durationSec }`.
   * Calls `cb(doc | null, error | null)` once; `doc = { synced, lines }`.
   */
  lookup(track, cb) {
    const key = cacheKey(track);
    if (this._mem.has(key)) {
      cb(this._mem.get(key), null);
      return;
    }
    if (this._pending.has(key)) {
      this._pending.get(key).push(cb);
      return;
    }
    this._pending.set(key, [cb]);

    const finish = (doc, err) => {
      const cbs = this._pending.get(key) || [];
      this._pending.delete(key);
      if (doc && doc.lines && doc.lines.length) {
        this._mem.set(key, doc);
        this._saveCache(key, doc);
      } else if (err === 'none') {
        this._mem.set(key, null); // remember "no lyrics" for this session
      }
      for (const f of cbs) {
        try {
          f(doc || null, err || null);
        } catch (e) {
          this._log('lookup callback failed: ' + e);
        }
      }
    };

    const cached = this._loadCache(key);
    if (cached) {
      finish(cached, null);
      return;
    }
    this._fetchRemote(track, finish);
  }

  _cachePath(key) {
    const hash = GLib.compute_checksum_for_string(GLib.ChecksumType.SHA256, key, -1);
    return GLib.build_filenamev([this._cacheDir, `${hash}.json`]);
  }

  _loadCache(key) {
    try {
      const path = this._cachePath(key);
      const [ok, bytes] = GLib.file_get_contents(path);
      if (!ok || !bytes) return null;
      const obj = JSON.parse(new TextDecoder('utf-8').decode(bytes));
      if (obj && Array.isArray(obj.lines) && obj.lines.length) {
        const lines = obj.lines.filter(l => l && typeof l.text === 'string' && Number.isFinite(l.start) && Number.isFinite(l.end) && Array.isArray(l.words));
        if (lines.length) return { synced: true, lines };
      }
    } catch (e) {
      /* cache miss / corrupt */
    }
    return null;
  }

  _saveCache(key, doc) {
    try {
      // Store the parsed document (canonical, independent of how it was fetched).
      GLib.mkdir_with_parents(this._cacheDir, 0o755);
      const payload = JSON.stringify({ v: 1, lines: doc.lines });
      GLib.file_set_contents(this._cachePath(key), payload);
    } catch (e) {
      this._log('cache write failed: ' + e);
    }
  }

  _getJson(url, cb) {
    let msg;
    try {
      msg = Soup.Message.new('GET', url);
    } catch (e) {
      cb(null, 0);
      return;
    }
    if (!msg) {
      cb(null, 0);
      return;
    }
    try {
      msg.request_headers.append('Accept', 'application/json');
    } catch (e) { /* ignore */ }
    this._session.send_and_read_async(msg, GLib.PRIORITY_DEFAULT, this._cancellable, (sess, res) => {
      let status = 0;
      try {
        const bytes = sess.send_and_read_finish(res);
        status = msg.get_status();
        if (bytes && status === 200) {
          const text = new TextDecoder('utf-8').decode(bytes.get_data());
          cb(JSON.parse(text), status);
          return;
        }
      } catch (e) {
        /* network error, cancelled or bad JSON */
      }
      cb(null, status);
    });
  }

  _fetchRemote(track, done) {
    const artist = (track.artist || '').trim();
    const title = (track.title || '').trim();
    const album = (track.album || '').trim();
    const durationSec = Math.round(track.durationSec || 0);
    if (!title) {
      done(null, 'none');
      return;
    }
    const pArtist = primaryArtist(artist) || artist;
    const cTitle = cleanTitle(title) || title;
    let tries = 0;

    const finishSearch = () => {
      const query = encodeParams({ track_name: cTitle, artist_name: pArtist });
      this._getJson(`${API}/search?${query}`, (json, status) => {
        if (!Array.isArray(json)) {
          done(null, 'network');
          return;
        }
        const pick = pickBestCandidate(json, { artist, title, album, durationSec });
        if (!pick) {
          done(null, 'none');
          return;
        }
        const doc = parseLrc(pick.syncedLyrics, durationSec * 1000);
        if (!doc.lines.length) {
          done(null, 'none');
          return;
        }
        done(doc, null);
      });
    };

    const tryExact = (a, t) => {
      const query = encodeParams({ artist_name: a, track_name: t, album_name: album, duration: durationSec > 0 ? durationSec : '' });
      this._getJson(`${API}/get?${query}`, (json, status) => {
        tries++;
        if (status === 200 && json && typeof json.syncedLyrics === 'string' && json.syncedLyrics.trim()) {
          if (json.instrumental) {
            done(null, 'none');
            return;
          }
          const doc = parseLrc(json.syncedLyrics, durationSec * 1000);
          if (doc.lines.length) {
            done(doc, null);
            return;
          }
        }
        if (status === 429 || status >= 500) {
          done(null, 'network');
          return;
        }
        const canRetryClean = tries === 1 && (pArtist !== artist || cTitle !== title);
        if (canRetryClean) {
          tryExact(pArtist, cTitle);
          return;
        }
        finishSearch();
      });
    };

    tryExact(artist, title);
  }
}
