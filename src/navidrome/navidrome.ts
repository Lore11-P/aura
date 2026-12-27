/**
 * Navidrome / Subsonic API client.
 * Works with Navidrome and any Subsonic-compatible server (v1.16.1 JSON API).
 *
 * Auth: salted token  t = md5(password + salt),  s = salt  (the raw password is
 * never stored — only the derived token + salt are kept in localStorage).
 */

import type { TrackInfo } from '../types';
import { estimateBpm, paletteFor } from '../spotify/spotify';

export interface NavidromeSession {
  server: string;
  username: string;
  salt: string;
  token: string;
}

export interface NavidromeInput {
  server: string;
  username: string;
  password: string;
}

export interface NavidromeSong {
  id: string;
  title: string;
  artist: string;
  album: string;
  duration: number;
  coverArt?: string;
}

const API_VERSION = '1.16.1';
const CLIENT = 'AURA';

// ---------------------------------------------------------------------------
// MD5 (RFC 1321) – Subsonic salted-token auth needs it and WebCrypto has no MD5
// ---------------------------------------------------------------------------

const MD5_S = [
  7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
  4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
];
const MD5_K = (() => {
  const k = new Uint32Array(64);
  for (let i = 0; i < 64; i++) k[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296) >>> 0;
  return k;
})();

export function md5Hex(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const len = bytes.length;
  const bitLen = len * 8;
  const paddedLen = ((len + 8) >> 6) * 64 + 64;
  const buf = new Uint8Array(paddedLen);
  buf.set(bytes);
  buf[len] = 0x80;
  const dv = new DataView(buf.buffer);
  dv.setUint32(paddedLen - 8, bitLen >>> 0, true);
  dv.setUint32(paddedLen - 4, Math.floor(bitLen / 4294967296), true);

  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;
  const M = new Uint32Array(16);

  for (let off = 0; off < paddedLen; off += 64) {
    for (let i = 0; i < 16; i++) M[i] = dv.getUint32(off + i * 4, true);
    let A = a0;
    let B = b0;
    let C = c0;
    let D = d0;
    for (let i = 0; i < 64; i++) {
      let F: number;
      let g: number;
      if (i < 16) {
        F = (B & C) | (~B & D);
        g = i;
      } else if (i < 32) {
        F = (D & B) | (~D & C);
        g = (5 * i + 1) % 16;
      } else if (i < 48) {
        F = B ^ C ^ D;
        g = (3 * i + 5) % 16;
      } else {
        F = C ^ (B | ~D);
        g = (7 * i) % 16;
      }
      F = (F + A + MD5_K[i] + M[g]) >>> 0;
      A = D;
      D = C;
      C = B;
      const sh = MD5_S[i];
      B = (B + ((F << sh) | (F >>> (32 - sh)))) >>> 0;
    }
    a0 = (a0 + A) >>> 0;
    b0 = (b0 + B) >>> 0;
    c0 = (c0 + C) >>> 0;
    d0 = (d0 + D) >>> 0;
  }

  const out = new Uint8Array(16);
  const odv = new DataView(out.buffer);
  odv.setUint32(0, a0, true);
  odv.setUint32(4, b0, true);
  odv.setUint32(8, c0, true);
  odv.setUint32(12, d0, true);
  return Array.from(out, (b) => b.toString(16).padStart(2, '0')).join('');
}

// ---------------------------------------------------------------------------
// Session helpers
// ---------------------------------------------------------------------------

export function normalizeServer(url: string): string {
  let u = url.trim();
  if (!u) throw new Error('Enter the Navidrome server address');
  if (!/^https?:\/\//i.test(u)) u = `http://${u}`;
  return u.replace(/\/+$/, '');
}

function randomSalt(): string {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
  const bytes = new Uint8Array(10);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
}

export function makeSession(input: NavidromeInput): NavidromeSession {
  const server = normalizeServer(input.server);
  const username = input.username.trim();
  if (!username) throw new Error('Enter your Navidrome username');
  if (!input.password) throw new Error('Enter your Navidrome password');
  const salt = randomSalt();
  const token = md5Hex(input.password + salt);
  return { server, username, salt, token };
}

export function authQuery(session: NavidromeSession, extra: Record<string, string | number | undefined> = {}): string {
  const params = new URLSearchParams({
    u: session.username,
    t: session.token,
    s: session.salt,
    v: API_VERSION,
    c: CLIENT,
    f: 'json',
  });
  for (const [k, v] of Object.entries(extra)) {
    if (v !== undefined) params.set(k, String(v));
  }
  return params.toString();
}

// ---------------------------------------------------------------------------
// API calls
// ---------------------------------------------------------------------------

interface SubsonicEnvelope<T> {
  'subsonic-response': T & {
    status: string;
    version?: string;
    type?: string;
    serverVersion?: string;
    error?: { code?: number; message?: string };
  };
}

async function api<T>(
  session: NavidromeSession,
  endpoint: string,
  params: Record<string, string | number | undefined> = {},
): Promise<T> {
  const url = `${session.server}/rest/${endpoint}.view?${authQuery(session, params)}`;
  let res: Response;
  try {
    res = await fetch(url, { headers: { Accept: 'application/json' } });
  } catch {
    throw new Error(`Could not reach ${session.server} — is the server running?`);
  }
  if (!res.ok) {
    if (res.status === 401 || res.status === 403) throw new Error('Invalid Navidrome credentials');
    throw new Error(`Navidrome server replied with ${res.status}`);
  }
  let json: SubsonicEnvelope<T>;
  try {
    json = (await res.json()) as SubsonicEnvelope<T>;
  } catch {
    throw new Error('Invalid response — check that the URL points to a Navidrome/Subsonic server');
  }
  const r = json['subsonic-response'];
  if (!r) throw new Error('Invalid Subsonic response');
  if (r.status !== 'ok') {
    const msg = r.error?.message || 'Subsonic error';
    const code = r.error?.code;
    if (code === 40) throw new Error('Wrong Navidrome username or password');
    throw new Error(msg);
  }
  return r as T;
}

export async function pingNavidrome(session: NavidromeSession): Promise<{ type?: string; serverVersion?: string }> {
  const r = await api<{ type?: string; serverVersion?: string }>(session, 'ping');
  return { type: r.type, serverVersion: r.serverVersion };
}

interface RawSong {
  id: string;
  title?: string;
  artist?: string;
  album?: string;
  duration?: number;
  coverArt?: string;
}

function mapSong(s: RawSong): NavidromeSong {
  return {
    id: s.id,
    title: s.title || 'Untitled',
    artist: s.artist || 'Unknown artist',
    album: s.album || '',
    duration: s.duration || 0,
    coverArt: s.coverArt,
  };
}

export async function getRandomSongs(session: NavidromeSession, size = 40): Promise<NavidromeSong[]> {
  const r = await api<{ randomSongs?: { song?: RawSong[] } }>(session, 'getRandomSongs', { size, type: 'alphabeticalByName' });
  return (r.randomSongs?.song || []).map(mapSong);
}

export async function searchSongs(session: NavidromeSession, query: string, count = 25): Promise<NavidromeSong[]> {
  const r = await api<{ searchResult3?: { song?: RawSong[] } }>(session, 'search3', {
    query,
    songCount: count,
    artistCount: 0,
    albumCount: 0,
  });
  return (r.searchResult3?.song || []).map(mapSong);
}

export function streamUrl(session: NavidromeSession, songId: string): string {
  return `${session.server}/rest/stream.view?${authQuery(session, { id: songId })}`;
}

export function coverUrl(session: NavidromeSession, coverArtId: string, size = 500): string {
  const q = authQuery(session, { id: coverArtId, size });
  return `${session.server}/rest/getCoverArt.view?${q}`;
}

/** Convert a Subsonic song into an AURA track (track.id carries the raw song id after "nd-") */
export function songToTrack(session: NavidromeSession, song: NavidromeSong): TrackInfo {
  const id = `nd-${song.id}`;
  return {
    id,
    title: song.title,
    artist: song.artist,
    album: song.album,
    duration: song.duration,
    coverUrl: song.coverArt ? coverUrl(session, song.coverArt, 500) : undefined,
    palette: paletteFor(id),
    glyph: '♪',
    bpm: estimateBpm(id),
  };
}

export function songIdFromTrack(track: TrackInfo): string {
  return track.id.startsWith('nd-') ? track.id.slice(3) : track.id;
}
