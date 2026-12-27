/**
 * Spotify Web API integration using OAuth 2.0 Authorization Code + PKCE.
 * Runs entirely in the browser (no backend, no client secret).
 *
 * Setup (once):
 *  1. Create an app at https://developer.spotify.com/dashboard
 *  2. Add the Redirect URI shown in AURA → Settings → Spotify
 *  3. Paste the Client ID into AURA and press Connect
 */

import type { TrackInfo } from '../types';

const AUTH_URL = 'https://accounts.spotify.com/authorize';
const TOKEN_URL = 'https://accounts.spotify.com/api/token';
const API = 'https://api.spotify.com/v1';

const SCOPES = [
  'user-read-playback-state',
  'user-read-currently-playing',
  'user-modify-playback-state',
].join(' ');

const K_VERIFIER = 'aura.spotify.verifier';
const K_CLIENT = 'aura.spotify.clientId';
const K_TOKENS = 'aura.spotify.tokens';
const K_STATE = 'aura.spotify.state';

export interface StoredTokens {
  access_token: string;
  refresh_token?: string;
  expires_at: number; // ms epoch
}

export interface SpotifyPlayback {
  isPlaying: boolean;
  progressMs: number;
  track: TrackInfo | null;
  deviceName?: string;
  deviceType?: string;
}

export interface SpotifyProfile {
  name: string;
  product?: string;
  image?: string;
}

// ---------------------------------------------------------------------------
// PKCE helpers
// ---------------------------------------------------------------------------

function base64Url(bytes: Uint8Array): string {
  let str = '';
  for (const b of bytes) str += String.fromCharCode(b);
  return btoa(str).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function randomString(len = 64): string {
  const bytes = new Uint8Array(len);
  crypto.getRandomValues(bytes);
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~';
  return Array.from(bytes, (b) => chars[b % chars.length]).join('');
}

async function sha256Base64Url(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return base64Url(new Uint8Array(digest));
}

export function getRedirectUri(): string {
  return window.location.origin + window.location.pathname;
}

export function getStoredClientId(): string {
  try {
    return (
      localStorage.getItem(K_CLIENT) ||
      (import.meta.env.VITE_SPOTIFY_CLIENT_ID as string | undefined) ||
      new URLSearchParams(location.search).get('client_id') ||
      ''
    );
  } catch {
    return '';
  }
}

export function setStoredClientId(id: string) {
  try {
    if (id) localStorage.setItem(K_CLIENT, id.trim());
    else localStorage.removeItem(K_CLIENT);
  } catch {
    /* noop */
  }
}

// ---------------------------------------------------------------------------
// Auth flow
// ---------------------------------------------------------------------------

export async function beginAuth(clientId: string): Promise<void> {
  refreshAuthInvalid = false;
  const id = clientId.trim();
  if (!id) throw new Error('Missing Spotify Client ID');
  setStoredClientId(id);
  const verifier = randomString(96);
  const state = randomString(16);
  sessionStorage.setItem(K_VERIFIER, verifier);
  sessionStorage.setItem(K_STATE, state);
  const challenge = await sha256Base64Url(verifier);
  const params = new URLSearchParams({
    client_id: id,
    response_type: 'code',
    redirect_uri: getRedirectUri(),
    scope: SCOPES,
    code_challenge_method: 'S256',
    code_challenge: challenge,
    state,
  });
  window.location.assign(`${AUTH_URL}?${params.toString()}`);
}

export function loadTokens(): StoredTokens | null {
  try {
    const raw = localStorage.getItem(K_TOKENS);
    return raw ? (JSON.parse(raw) as StoredTokens) : null;
  } catch {
    return null;
  }
}

function saveTokens(t: StoredTokens | null) {
  try {
    if (t) localStorage.setItem(K_TOKENS, JSON.stringify(t));
    else localStorage.removeItem(K_TOKENS);
  } catch {
    /* noop */
  }
}

export function clearTokens() {
  saveTokens(null);
}

/** Handle ?code=... on return from Spotify. Returns true if a login was completed. */
export async function handleAuthRedirect(): Promise<boolean> {
  const url = new URL(window.location.href);
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  const error = url.searchParams.get('error');
  if (error) {
    url.searchParams.delete('error');
    url.searchParams.delete('state');
    history.replaceState({}, '', url.toString());
    throw new Error(`Spotify authorization failed: ${error}`);
  }
  if (!code) return false;

  const verifier = sessionStorage.getItem(K_VERIFIER);
  const expectedState = sessionStorage.getItem(K_STATE);
  const clientId = getStoredClientId();
  url.searchParams.delete('code');
  url.searchParams.delete('state');
  url.searchParams.delete('ubi');
  history.replaceState({}, '', url.toString());

  if (!verifier || !clientId) throw new Error('Spotify login session expired — please connect again.');
  if (expectedState && state && expectedState !== state) throw new Error('Spotify state mismatch — please connect again.');

  const body = new URLSearchParams({
    client_id: clientId,
    grant_type: 'authorization_code',
    code,
    redirect_uri: getRedirectUri(),
    code_verifier: verifier,
  });
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  if (!res.ok) {
    const txt = await res.text();
    throw new Error(`Spotify token exchange failed (${res.status}): ${txt.slice(0, 140)}`);
  }
  const data = (await res.json()) as { access_token: string; refresh_token?: string; expires_in: number };
  refreshAuthInvalid = false;
  saveTokens({
    access_token: data.access_token,
    refresh_token: data.refresh_token,
    expires_at: Date.now() + data.expires_in * 1000,
  });
  sessionStorage.removeItem(K_VERIFIER);
  sessionStorage.removeItem(K_STATE);
  return true;
}

export function hasTokens(): boolean {
  return !!loadTokens()?.access_token;
}

let refreshing: Promise<string | null> | null = null;
/** true when Spotify explicitly rejected the refresh token (invalid_grant) — not for network errors */
let refreshAuthInvalid = false;

export async function getAccessToken(forceRefresh = false): Promise<string | null> {
  const tokens = loadTokens();
  if (!tokens) return null;
  if (!forceRefresh && tokens.expires_at > Date.now() + 60_000) return tokens.access_token;

  if (!tokens.refresh_token) {
    // cannot refresh
    if (!forceRefresh && tokens.access_token) return tokens.access_token;
    return null;
  }
  if (refreshing) return refreshing;
  refreshing = (async () => {
    try {
      const clientId = getStoredClientId();
      let res: Response;
      try {
        res = await fetch(TOKEN_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            grant_type: 'refresh_token',
            refresh_token: tokens.refresh_token!,
            client_id: clientId,
          }),
        });
      } catch {
        // network error (e.g. no connectivity yet at login): keep the tokens and retry later
        return null;
      }
      if (!res.ok) {
        let code = '';
        try {
          const j = (await res.json()) as { error?: string };
          code = j.error || '';
        } catch {
          /* noop */
        }
        if (res.status === 400 || res.status === 401 || code === 'invalid_grant') refreshAuthInvalid = true;
        return null;
      }
      const data = (await res.json()) as { access_token: string; refresh_token?: string; expires_in: number };
      refreshAuthInvalid = false;
      saveTokens({
        access_token: data.access_token,
        refresh_token: data.refresh_token || tokens.refresh_token,
        expires_at: Date.now() + data.expires_in * 1000,
      });
      return data.access_token;
    } catch {
      return null;
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

// ---------------------------------------------------------------------------
// API calls
// ---------------------------------------------------------------------------

export class SpotifyApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function api<T>(path: string, init: RequestInit = {}, retry = true): Promise<T> {
  let token = await getAccessToken();
  if (!token) {
    if (refreshAuthInvalid) throw new SpotifyApiError(401, 'Spotify session expired. Please reconnect.');
    throw new SpotifyApiError(0, 'Spotify unreachable — retrying…');
  }
  const doFetch = (t: string) =>
    fetch(`${API}${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${t}`, Accept: 'application/json', ...(init.headers || {}) },
    });
  let res = await doFetch(token);
  if (res.status === 401 && retry) {
    token = await getAccessToken(true);
    if (token) res = await doFetch(token);
  }
  if (res.status === 204) return undefined as T;
  if (!res.ok) {
    let msg = res.statusText;
    try {
      const j = (await res.json()) as { error?: { message?: string } | string };
      msg = typeof j.error === 'string' ? j.error : j.error?.message || msg;
    } catch {
      /* noop */
    }
    throw new SpotifyApiError(res.status, msg || `Spotify error ${res.status}`);
  }
  const text = await res.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

const PALETTES: [string, string, string][] = [
  ['#0b1834', '#5d8fe8', '#f6e7c9'],
  ['#1b0f4f', '#8b5cf6', '#ff8fd8'],
  ['#3d1a05', '#ff7a1a', '#ffd58a'],
  ['#06251f', '#22c59b', '#d8fff2'],
  ['#2a0820', '#e84a8a', '#ffd0e2'],
  ['#111111', '#8a8a8a', '#f2f2f2'],
];

export function paletteFor(id: string): [string, string, string] {
  return PALETTES[hashString(id || 'aura') % PALETTES.length];
}

export function estimateBpm(id: string): number {
  const h = hashString(id || 'aura');
  // musically plausible "feel" per track, stable across sessions
  return 86 + (h % 36);
}

interface RawTrack {
  id?: string;
  name?: string;
  duration_ms?: number;
  artists?: { name: string }[];
  album?: { name?: string; images?: { url: string; width?: number }[] };
  is_local?: boolean;
}

export function normalizeTrack(raw: RawTrack | null | undefined): TrackInfo | null {
  if (!raw || !raw.name) return null;
  const id = raw.id || `track-${hashString(raw.name)}`;
  const images = raw.album?.images || [];
  const cover = images.length ? images[Math.min(images.length - 1, 1)]?.url || images[0].url : undefined;
  return {
    id,
    title: raw.name,
    artist: (raw.artists || []).map((a) => a.name).join(', ') || 'Unknown artist',
    album: raw.album?.name || '',
    duration: (raw.duration_ms || 0) / 1000,
    coverUrl: cover,
    palette: paletteFor(id),
    glyph: '♪',
    bpm: estimateBpm(id),
  };
}

interface RawPlayer {
  is_playing?: boolean;
  progress_ms?: number | null;
  device?: { name?: string; type?: string };
  item?: RawTrack | null;
}

export async function fetchPlayback(): Promise<SpotifyPlayback | null> {
  const data = await api<RawPlayer | undefined>('/me/player', { cache: 'no-store' });
  if (!data) return null; // 204 – no active device / nothing playing
  return {
    isPlaying: !!data.is_playing,
    progressMs: data.progress_ms ?? 0,
    track: normalizeTrack(data.item),
    deviceName: data.device?.name,
    deviceType: data.device?.type,
  };
}

export async function fetchProfile(): Promise<SpotifyProfile | null> {
  try {
    const data = await api<{ display_name?: string; product?: string; images?: { url: string }[] }>('/me');
    if (!data) return null;
    return { name: data.display_name || 'Spotify user', product: data.product, image: data.images?.[0]?.url };
  } catch {
    return null;
  }
}

export async function fetchQueue(): Promise<TrackInfo[]> {
  try {
    const data = await api<{ queue?: RawTrack[] }>('/me/player/queue', { cache: 'no-store' });
    return (data?.queue || []).map((t) => normalizeTrack(t)).filter((t): t is TrackInfo => !!t).slice(0, 4);
  } catch {
    return [];
  }
}

export type SpotifyAction = 'play' | 'pause' | 'next' | 'prev' | 'seek';

export async function controlPlayback(action: SpotifyAction, positionMs?: number): Promise<void> {
  switch (action) {
    case 'play':
      await api('/me/player/play', { method: 'PUT' });
      break;
    case 'pause':
      await api('/me/player/pause', { method: 'PUT' });
      break;
    case 'next':
      await api('/me/player/next', { method: 'POST' });
      break;
    case 'prev':
      await api('/me/player/previous', { method: 'POST' });
      break;
    case 'seek':
      await api(`/me/player/seek?position_ms=${Math.max(0, Math.round(positionMs || 0))}`, { method: 'PUT' });
      break;
  }
}
