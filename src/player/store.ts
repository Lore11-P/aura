import { useSyncExternalStore } from 'react';
import { audioEngine, type CaptureKind } from '../audio/engine';
import { DEMO_TRACKS, type DemoTrack } from '../audio/demoLibrary';
import { parseLrc } from '../lyrics/lrc';
import { fetchLyrics, guessFromFilename } from '../lyrics/lrclib';
import * as spotify from '../spotify/spotify';
import * as navidrome from '../navidrome/navidrome';
import { getSettings, patchSettings } from '../state/settings';
import type { LyricsDoc, SourceKind, Toast, TrackInfo } from '../types';

export interface SpotifyState {
  connected: boolean;
  profileName?: string;
  product?: string;
  deviceName?: string;
  playing: boolean;
  /** playback anchor for local interpolation */
  anchorTime: number;
  anchorPerf: number;
  error?: string;
}

export interface NavidromeState {
  connected: boolean;
  server?: string;
  username?: string;
  serverType?: string;
  error?: string;
  busy?: boolean;
}

export interface PlayerState {
  ready: boolean;
  source: SourceKind;
  track: TrackInfo | null;
  lyrics: LyricsDoc | null;
  lyricsStatus: 'idle' | 'loading' | 'ok' | 'none';
  isPlaying: boolean;
  duration: number;
  demoIndex: number;
  spotifyQueue: TrackInfo[];
  spotify: SpotifyState;
  navidrome: NavidromeState;
  navidromeQueue: TrackInfo[];
  navidromeIndex: number;
  captureKind: CaptureKind | null;
  volume: number;
  muted: boolean;
  loadingFile: boolean;
  toasts: Toast[];
  /** bumped whenever a brand-new track starts (lets themes replay intros) */
  trackEpoch: number;
}

const LAST_SOURCE_KEY = 'aura.lastSource';

/**
 * Wallpaper mode (?wallpaper=1): launched fullscreen behind the desktop by the GNOME
 * extension / `launch.sh --wallpaper`. No chrome, auto-start, silent demo visuals.
 */
export const WALLPAPER_MODE = (() => {
  try {
    return new URLSearchParams(window.location.search).has('wallpaper');
  } catch {
    return false;
  }
})();

function trackInfoFromDemo(t: DemoTrack): TrackInfo {
  return {
    id: t.id,
    title: t.title,
    artist: t.artist,
    album: t.album,
    duration: t.duration,
    palette: t.palette,
    glyph: t.glyph,
    bpm: t.bpm,
  };
}

function makeInitialState(): PlayerState {
  const t = DEMO_TRACKS[0];
  return {
    ready: false,
    source: 'demo',
    track: trackInfoFromDemo(t),
    lyrics: parseLrc(t.lyricsLrc, 'built-in'),
    lyricsStatus: 'ok',
    isPlaying: false,
    duration: t.duration,
    demoIndex: 0,
    spotifyQueue: [],
    spotify: {
      connected: false,
      playing: false,
      anchorTime: 0,
      anchorPerf: 0,
    },
    navidrome: { connected: false },
    navidromeQueue: [],
    navidromeIndex: 0,
    captureKind: null,
    volume: 0.85,
    muted: false,
    loadingFile: false,
    toasts: [],
    trackEpoch: 0,
  };
}

let state: PlayerState = makeInitialState();
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((l) => l());
}

function set(patch: Partial<PlayerState>) {
  state = { ...state, ...patch };
  emit();
}

function setSpotify(patch: Partial<SpotifyState>) {
  state = { ...state, spotify: { ...state.spotify, ...patch } };
  emit();
}

function setNavd(patch: Partial<NavidromeState>) {
  state = { ...state, navidrome: { ...state.navidrome, ...patch } };
  emit();
}

export function getPlayerState(): PlayerState {
  return state;
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

export function usePlayer(): PlayerState {
  return useSyncExternalStore(subscribe, getPlayerState, getPlayerState);
}

// ---------------------------------------------------------------------------
// Toasts
// ---------------------------------------------------------------------------

let toastId = 0;

export function toast(kind: Toast['kind'], text: string) {
  const id = ++toastId;
  set({ toasts: [...state.toasts.slice(-2), { id, kind, text }] });
  window.setTimeout(() => dismissToast(id), kind === 'error' ? 6000 : 3800);
}

export function dismissToast(id: number) {
  set({ toasts: state.toasts.filter((t) => t.id !== id) });
}

// ---------------------------------------------------------------------------
// Playback clock
// ---------------------------------------------------------------------------

export function playerNow(): number {
  if (state.source === 'spotify') {
    const s = state.spotify;
    const dur = state.duration || 0;
    const t = s.anchorTime + (s.playing ? (performance.now() - s.anchorPerf) / 1000 : 0);
    return Math.max(0, dur ? Math.min(dur, t) : t);
  }
  return audioEngine.now();
}

export function playerDuration(): number {
  return state.duration || 0;
}

// ---------------------------------------------------------------------------
// Demo mode
// ---------------------------------------------------------------------------

let currentDemoToken = 0;

export async function playDemo(index: number, opts: { autoTheme?: boolean; keepPolling?: boolean } = {}) {
  const i = ((index % DEMO_TRACKS.length) + DEMO_TRACKS.length) % DEMO_TRACKS.length;
  const t = DEMO_TRACKS[i];
  currentDemoToken++;
  // in wallpaper mode Spotify polling keeps running so playback is picked up automatically
  if (!opts.keepPolling && !WALLPAPER_MODE) stopSpotifyPolling();
  audioEngine.ensure();
  audioEngine.sensitivity = getSettings().sensitivity;
  audioEngine.setVirtual(null);
  audioEngine.loadDemo(t.song, true);
  await audioEngine.resume();
  const doc = parseLrc(t.lyricsLrc, 'built-in');
  if (!WALLPAPER_MODE) {
    try {
      localStorage.setItem(LAST_SOURCE_KEY, 'demo');
    } catch {
      /* noop */
    }
  }
  set({
    source: 'demo',
    demoIndex: i,
    track: trackInfoFromDemo(t),
    lyrics: doc,
    lyricsStatus: 'ok',
    duration: t.duration,
    isPlaying: audioEngine.isPlaying(),
    captureKind: null,
    trackEpoch: state.trackEpoch + 1,
    spotify: { ...state.spotify, error: undefined },
  });
  if (opts.autoTheme && getSettings().autoTheme) {
    patchSettings({ theme: t.recommendedTheme });
  }
}

export function nextDemo() {
  void playDemo(state.demoIndex + 1, { autoTheme: true });
}

export function prevDemo() {
  void playDemo(state.demoIndex - 1, { autoTheme: true });
}

// ---------------------------------------------------------------------------
// Transport
// ---------------------------------------------------------------------------

export async function togglePlay() {
  if (!state.ready) {
    await enter();
    return;
  }
  switch (state.source) {
    case 'demo': {
      if (audioEngine.isPlaying()) audioEngine.demoPause();
      else {
        await audioEngine.resume();
        audioEngine.demoPlay();
      }
      set({ isPlaying: audioEngine.isPlaying() });
      break;
    }
    case 'file':
    case 'navidrome': {
      if (audioEngine.isPlaying()) audioEngine.filePause();
      else await audioEngine.filePlay();
      set({ isPlaying: audioEngine.isPlaying() });
      break;
    }
    case 'spotify': {
      const target = !state.spotify.playing;
      const now = performance.now();
      // optimistic anchor update
      setSpotify({
        playing: target,
        anchorTime: playerNow(),
        anchorPerf: now,
      });
      set({ isPlaying: target });
      try {
        await spotify.controlPlayback(target ? 'play' : 'pause');
        scheduleSpotifyPoll(700);
      } catch (err) {
        // revert
        setSpotify({ playing: !target, anchorPerf: now });
        set({ isPlaying: !target });
        const msg = err instanceof Error ? err.message : 'Playback control failed';
        toast('error', `Spotify: ${msg}. Playback control requires Premium and an active device.`);
      }
      break;
    }
    case 'capture':
      toast('info', 'Live audio capture is running — pick another source to switch.');
      break;
  }
}

export function seek(seconds: number) {
  const t = Math.max(0, Math.min(state.duration || 1e9, seconds));
  switch (state.source) {
    case 'demo':
      audioEngine.demoSeek(t);
      break;
    case 'file':
    case 'navidrome':
      audioEngine.fileSeek(t);
      break;
    case 'spotify': {
      const now = performance.now();
      setSpotify({ anchorTime: t, anchorPerf: now });
      spotify.controlPlayback('seek', t * 1000).catch((err) => {
        toast('error', `Spotify seek failed: ${err instanceof Error ? err.message : 'unknown error'}`);
      });
      scheduleSpotifyPoll(600);
      break;
    }
    default:
      break;
  }
}

export function skipNext() {
  if (state.source === 'demo') {
    nextDemo();
  } else if (state.source === 'spotify') {
    spotify.controlPlayback('next').then(() => scheduleSpotifyPoll(650)).catch((err) => {
      toast('error', `Spotify: ${err instanceof Error ? err.message : 'skip failed'}`);
    });
  } else if (state.source === 'navidrome') {
    if (state.navidromeQueue.length > 1) void playNavidromeIndex(state.navidromeIndex + 1);
  } else if (state.source === 'file') {
    seek(0);
  }
}

export function skipPrev() {
  if (state.source === 'demo') {
    prevDemo();
  } else if (state.source === 'spotify') {
    spotify.controlPlayback('prev').then(() => scheduleSpotifyPoll(650)).catch((err) => {
      toast('error', `Spotify: ${err instanceof Error ? err.message : 'skip failed'}`);
    });
  } else if (state.source === 'navidrome') {
    if (state.navidromeQueue.length > 1) void playNavidromeIndex(state.navidromeIndex - 1);
  } else if (state.source === 'file') {
    seek(0);
  }
}

// ---------------------------------------------------------------------------
// Navidrome (Subsonic API)
// ---------------------------------------------------------------------------

const NAVIDROME_KEY = 'aura.navidrome.session.v1';

export function getNavidromeSession(): navidrome.NavidromeSession | null {
  try {
    const raw = localStorage.getItem(NAVIDROME_KEY);
    if (!raw) return null;
    const s = JSON.parse(raw) as navidrome.NavidromeSession;
    if (!s || !s.server || !s.username || !s.token || !s.salt) return null;
    return s;
  } catch {
    return null;
  }
}

function saveNavidromeSession(session: navidrome.NavidromeSession | null) {
  try {
    if (session) localStorage.setItem(NAVIDROME_KEY, JSON.stringify(session));
    else localStorage.removeItem(NAVIDROME_KEY);
  } catch {
    /* noop */
  }
}

export async function connectNavidrome(input: navidrome.NavidromeInput): Promise<boolean> {
  setNavd({ busy: true, error: undefined });
  let session: navidrome.NavidromeSession | null = null;
  try {
    session = navidrome.makeSession(input);
    const info = await navidrome.pingNavidrome(session);
    const songs = await navidrome.getRandomSongs(session, 40);
    const queue = songs.map((s) => navidrome.songToTrack(session!, s));
    saveNavidromeSession(session);
    set({ navidromeQueue: queue, navidromeIndex: 0 });
    setNavd({
      connected: true,
      busy: false,
      server: session.server,
      username: session.username,
      serverType: info.type ? `${info.type}${info.serverVersion ? ' ' + info.serverVersion.split(' ')[0] : ''}` : undefined,
      error: undefined,
    });
    toast('success', `Navidrome connected — ${queue.length} tracks loaded from your library`);
    return true;
  } catch (err) {
    setNavd({ busy: false, error: err instanceof Error ? err.message : 'Navidrome connection failed' });
    return false;
  }
}

/** Reload a fresh random sample from the library (keeps the playing track at the top of the list). */
export async function refreshNavidrome(): Promise<void> {
  const session = getNavidromeSession();
  if (!session) return;
  setNavd({ busy: true, error: undefined });
  try {
    const songs = await navidrome.getRandomSongs(session, 40);
    let queue = songs.map((s) => navidrome.songToTrack(session, s));
    let index = 0;
    if (state.source === 'navidrome' && state.track) {
      const current = state.track;
      queue = [current, ...queue.filter((t) => t.id !== current.id)];
      index = 0;
    }
    set({ navidromeQueue: queue, navidromeIndex: state.source === 'navidrome' ? index : state.navidromeIndex });
    setNavd({ busy: false, connected: true, server: session.server, username: session.username, error: undefined });
  } catch (err) {
    setNavd({ busy: false, error: err instanceof Error ? err.message : 'Library refresh failed' });
  }
}

export async function playNavidromeIndex(index: number): Promise<void> {
  const session = getNavidromeSession();
  if (!session) {
    setNavd({ connected: false, error: 'No Navidrome session — please reconnect.' });
    return;
  }
  const q = state.navidromeQueue;
  if (q.length === 0) return;
  const i = ((index % q.length) + q.length) % q.length;
  const track = q[i];
  currentDemoToken++;
  stopSpotifyPolling();
  audioEngine.setVirtual(null);
  audioEngine.ensure();
  try {
    const url = navidrome.streamUrl(session, navidrome.songIdFromTrack(track));
    const dur = await audioEngine.loadStreamUrl(url);
    await audioEngine.filePlay();
    lyricsReq++;
    const useAuto = getSettings().autoLyrics;
    set({
      source: 'navidrome',
      navidromeIndex: i,
      track,
      lyrics: null,
      lyricsStatus: useAuto ? 'loading' : 'idle',
      duration: track.duration || dur || 0,
      isPlaying: audioEngine.isPlaying(),
      captureKind: null,
      trackEpoch: state.trackEpoch + 1,
    });
    setNavd({ connected: true, error: undefined });
    if (useAuto) void resolveLyricsFor(track);
    else set({ lyricsStatus: 'none' });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'playback failed';
    setNavd({ error: msg });
    toast('error', `Navidrome: ${msg}`);
  }
}

export function disconnectNavidrome() {
  saveNavidromeSession(null);
  setNavd({ connected: false, server: undefined, username: undefined, serverType: undefined, error: undefined, busy: false });
  set({ navidromeQueue: [], navidromeIndex: 0 });
  if (state.source === 'navidrome') {
    void playDemo(state.demoIndex, { autoTheme: false });
  }
  toast('info', 'Navidrome disconnected.');
}

export function setVolume(v: number, muted = state.muted) {
  audioEngine.setVolume(v, muted);
  set({ volume: v, muted });
}

export function toggleMute() {
  set({ muted: !state.muted });
  audioEngine.setVolume(state.volume, !state.muted);
}

// ---------------------------------------------------------------------------
// Local file
// ---------------------------------------------------------------------------

function fnv(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

export async function loadFile(file: File) {
  if (!state.ready) set({ ready: true });
  currentDemoToken++;
  stopSpotifyPolling();
  audioEngine.setVirtual(null);
  set({ loadingFile: true });
  try {
    const url = URL.createObjectURL(file);
    const dur = await audioEngine.loadFileUrl(url);
    const guess = guessFromFilename(file.name);
    const id = `local-${fnv(file.name + file.size)}`;
    const track: TrackInfo = {
      id,
      title: guess.title || file.name.replace(/\.[a-z0-9]{2,5}$/i, ''),
      artist: guess.artist || 'Local file',
      album: '',
      duration: dur || 0,
      palette: spotify.paletteFor(id),
      glyph: '♪',
      bpm: spotify.estimateBpm(id),
    };
    await audioEngine.filePlay();
    try {
      localStorage.setItem(LAST_SOURCE_KEY, 'file');
    } catch {
      /* noop */
    }
    set({
      source: 'file',
      loadingFile: false,
      track,
      lyrics: null,
      lyricsStatus: 'idle',
      duration: dur || 0,
      isPlaying: true,
      captureKind: null,
      trackEpoch: state.trackEpoch + 1,
    });
    if (getSettings().autoLyrics) {
      void resolveLyricsFor(track);
    }
  } catch (err) {
    set({ loadingFile: false });
    toast('error', `Could not play this file: ${err instanceof Error ? err.message : 'unknown error'}`);
  }
}

// ---------------------------------------------------------------------------
// Audio capture
// ---------------------------------------------------------------------------

export async function startCapture(kind: CaptureKind) {
  if (!state.ready) set({ ready: true });
  currentDemoToken++;
  stopSpotifyPolling();
  audioEngine.setVirtual(null);
  try {
    await audioEngine.startCapture(kind);
    try {
      localStorage.setItem(LAST_SOURCE_KEY, 'capture');
    } catch {
      /* noop */
    }
    set({
      source: 'capture',
      captureKind: kind,
      track: null,
      lyrics: null,
      lyricsStatus: 'idle',
      isPlaying: true,
      duration: 0,
      trackEpoch: state.trackEpoch + 1,
    });
    toast('success', kind === 'mic' ? 'Listening to your microphone — sing along!' : 'Listening to system audio.');
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Permission denied';
    toast('error', `Audio capture failed: ${msg}`);
  }
}

// ---------------------------------------------------------------------------
// Lyrics
// ---------------------------------------------------------------------------

let lyricsReq = 0;

export async function resolveLyricsFor(track: TrackInfo) {
  const req = ++lyricsReq;
  set({ lyricsStatus: 'loading', lyrics: null });
  const doc = await fetchLyrics({
    title: track.title,
    artist: track.artist === 'Local file' ? '' : track.artist,
    album: track.album || undefined,
    duration: track.duration || undefined,
  });
  if (req !== lyricsReq) return;
  if (doc && doc.lines.length > 0) {
    set({ lyrics: doc, lyricsStatus: 'ok' });
  } else if (doc?.instrumental) {
    set({
      lyrics: { synced: true, lines: [], source: 'lrclib', instrumental: true },
      lyricsStatus: 'ok',
    });
  } else {
    set({ lyrics: null, lyricsStatus: 'none' });
  }
}

export function applyCustomLyrics(text: string) {
  const doc = parseLrc(text, 'custom');
  if (doc.lines.length === 0) {
    toast('error', 'No valid LRC timestamps found. Lines must look like [00:12.34] lyric text.');
    return false;
  }
  lyricsReq++;
  set({ lyrics: doc, lyricsStatus: 'ok' });
  toast('success', `Loaded ${doc.lines.length} custom lyric lines.`);
  return true;
}

export function refetchLyrics() {
  if (state.track && state.source !== 'demo') {
    void resolveLyricsFor(state.track);
  }
}

// ---------------------------------------------------------------------------
// Spotify
// ---------------------------------------------------------------------------

let pollTimer: number | null = null;
let pollInterval: number | null = null;

function scheduleSpotifyPoll(delay: number) {
  if (pollTimer !== null) window.clearTimeout(pollTimer);
  pollTimer = window.setTimeout(() => {
    pollTimer = null;
    void pollSpotify();
  }, delay);
}

function stopSpotifyPolling() {
  if (pollInterval !== null) {
    window.clearInterval(pollInterval);
    pollInterval = null;
  }
  if (pollTimer !== null) {
    window.clearTimeout(pollTimer);
    pollTimer = null;
  }
}

function startSpotifyPolling() {
  stopSpotifyPolling();
  void pollSpotify();
  pollInterval = window.setInterval(() => void pollSpotify(), 2600);
}

export async function connectSpotify(clientId: string) {
  try {
    if (!clientId.trim()) throw new Error('Enter your Spotify Client ID first');
    patchSettings({ spotifyClientId: clientId.trim() });
    await spotify.beginAuth(clientId.trim());
  } catch (err) {
    toast('error', err instanceof Error ? err.message : 'Could not start Spotify login');
  }
}

export function disconnectSpotify() {
  spotify.clearTokens();
  stopSpotifyPolling();
  audioEngine.setVirtual(null);
  setSpotify({
    connected: false,
    playing: false,
    profileName: undefined,
    product: undefined,
    deviceName: undefined,
    error: undefined,
  });
  if (state.source === 'spotify') {
    void playDemo(state.demoIndex, { autoTheme: true });
  }
  toast('info', 'Spotify disconnected.');
}

export function startSpotify() {
  if (!spotify.hasTokens()) return;
  audioEngine.ensure();
  stopSpotifyPolling();
  currentDemoToken++;
  try {
    localStorage.setItem(LAST_SOURCE_KEY, 'spotify');
  } catch {
    /* noop */
  }
  lyricsReq++;
  engineVirtualForTrack(null);
  set({
    source: 'spotify',
    ready: true,
    // the real track (and its lyrics) arrive with the first poll
    track: null,
    lyrics: null,
    lyricsStatus: 'idle',
    duration: 0,
    isPlaying: false,
    spotifyQueue: [],
    captureKind: null,
    trackEpoch: state.trackEpoch + 1,
  });
  startSpotifyPolling();
  void spotify.fetchProfile().then((p) => {
    if (p) setSpotify({ profileName: p.name, product: p.product });
  });
}

function engineVirtualForTrack(track: TrackInfo | null) {
  const bpm = track?.bpm ?? 98;
  const seed = (fnv(track?.id || 'aura') % 9) + 1;
  audioEngine.setVirtual({
    bpm,
    seed,
    getTime: () => playerNow(),
    isPlaying: () => state.spotify.playing,
  });
}

async function pollSpotify() {
  if (!spotify.hasTokens()) return;
  // wallpaper mode keeps polling while the ambient demo is running, so real playback is picked up automatically
  if (state.source !== 'spotify' && !(WALLPAPER_MODE && state.source === 'demo')) return;
  try {
    const pb = await spotify.fetchPlayback();
    const ambientNow = WALLPAPER_MODE && state.source === 'demo';
    if (state.source !== 'spotify' && !ambientNow) return;
    const now = performance.now();
    if (!pb || !pb.track) {
      if (WALLPAPER_MODE) {
        // wallpaper: stay on the silent ambient demo while waiting for music
        setSpotify({ connected: true, playing: false, error: undefined });
        if (state.source !== 'demo') void playDemo(state.demoIndex, { autoTheme: false, keepPolling: true });
        return;
      }
      if (state.track || state.lyrics) lyricsReq++;
      set({ track: null, lyrics: null, lyricsStatus: 'idle', duration: 0, isPlaying: false, spotifyQueue: [] });
      setSpotify({ connected: true, playing: false, error: 'Nothing is playing on Spotify. Start a song on any device.' });
      return;
    }
    const prev = state.track;
    const changed = !prev || prev.id !== pb.track.id || state.source !== 'spotify' || prev.id === 'midnight-drive';
    const track = pb.track;
    setSpotify({
      connected: true,
      playing: pb.isPlaying,
      anchorTime: pb.progressMs / 1000,
      anchorPerf: now,
      deviceName: pb.deviceName,
      error: undefined,
      product: state.spotify.product,
    });
    if (changed && prev?.id !== track.id) {
      lyricsReq++;
      set({
        source: 'spotify',
        track,
        duration: track.duration || 0,
        isPlaying: pb.isPlaying,
        lyrics: null,
        lyricsStatus: getSettings().autoLyrics ? 'loading' : 'idle',
        trackEpoch: state.trackEpoch + 1,
      });
      engineVirtualForTrack(track);
      if (getSettings().autoLyrics) void resolveLyricsFor(track);
      else set({ lyricsStatus: 'none' });
      void spotify.fetchQueue().then((q) => set({ spotifyQueue: q }));
    } else {
      set({ source: 'spotify', isPlaying: pb.isPlaying, duration: track.duration || state.duration });
    }
  } catch (err) {
    if (err instanceof spotify.SpotifyApiError && err.status === 401) {
      spotify.clearTokens();
      stopSpotifyPolling();
      audioEngine.setVirtual(null);
      setSpotify({ connected: false, playing: false, error: 'Spotify session expired. Please reconnect.' });
      if (state.source === 'spotify') void playDemo(state.demoIndex);
      toast('error', 'Spotify session expired — please reconnect.');
    } else {
      setSpotify({ error: err instanceof Error ? err.message : 'Spotify request failed' });
    }
  }
}

// ---------------------------------------------------------------------------
// Bootstrap / lifecycle
// ---------------------------------------------------------------------------

let booted = false;

export async function bootstrapPlayer() {
  if (booted) return;
  booted = true;

  audioEngine.onEvent = (ev) => {
    if (ev === 'file-ended') {
      if (state.source === 'navidrome' && state.navidromeQueue.length > 1) {
        // auto-advance through the Navidrome library list
        void playNavidromeIndex((state.navidromeIndex + 1) % state.navidromeQueue.length);
      } else {
        set({ isPlaying: false });
      }
    }
  };

  // restore a saved Navidrome session (the derived token is verified lazily on first use)
  const ndSession = getNavidromeSession();
  if (ndSession) {
    setNavd({ connected: true, server: ndSession.server, username: ndSession.username });
  }
  audioEngine.setVolume(state.volume, state.muted);

  if (WALLPAPER_MODE) {
    // Wallpaper: silent by default (the demo synth still drives the visuals through the
    // analyser, which is tapped before the volume stage). Press M to unmute.
    document.title = 'AURA Wallpaper';
    audioEngine.ensure();
    audioEngine.setVolume(0, true);
    set({ muted: true });
  }

  // If we're returning from a Spotify login redirect, finish the exchange.
  try {
    const loggedIn = await spotify.handleAuthRedirect();
    const clientId = spotify.getStoredClientId();
    if (clientId && !getSettings().spotifyClientId) patchSettings({ spotifyClientId: clientId });
    if (loggedIn) {
      setSpotify({ connected: true });
      startSpotify();
    } else if (spotify.hasTokens()) {
      setSpotify({ connected: true });
    }
  } catch (err) {
    toast('error', err instanceof Error ? err.message : 'Spotify login failed');
  }

  // Keep React transport state in sync with the low-level engine
  window.setInterval(() => {
    if (state.source === 'demo' || state.source === 'file' || state.source === 'capture' || state.source === 'navidrome') {
      const p = state.source === 'capture' ? !!state.captureKind : audioEngine.isPlaying();
      if (p !== state.isPlaying) set({ isPlaying: p });
      if (state.source === 'file' || state.source === 'navidrome') {
        const d = audioEngine.duration;
        if (Number.isFinite(d) && d > 0 && Math.abs(d - state.duration) > 0.25) set({ duration: d });
      }
    }
  }, 200);

  if (WALLPAPER_MODE) {
    // enter immediately — no start overlay in wallpaper mode
    set({ ready: true });
    void audioEngine.resume();
    if (spotify.hasTokens()) {
      setSpotify({ connected: true });
      void (async () => {
        // start with the silent ambient demo, then follow real Spotify playback as soon as it starts
        await playDemo(state.demoIndex, { autoTheme: false, keepPolling: true });
        startSpotifyPolling();
      })();
    } else {
      void playDemo(state.demoIndex, { autoTheme: false });
    }
  }
}

export async function enter() {
  if (state.ready && state.isPlaying) return;
  audioEngine.ensure();
  audioEngine.sensitivity = getSettings().sensitivity;
  await audioEngine.resume();
  let last: string | null = null;
  try {
    last = localStorage.getItem(LAST_SOURCE_KEY);
  } catch {
    /* noop */
  }
  if (spotify.hasTokens() && last === 'spotify') {
    set({ ready: true });
    startSpotify();
  } else {
    set({ ready: true });
    await playDemo(state.demoIndex, { autoTheme: false });
  }
}
