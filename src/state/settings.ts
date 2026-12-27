import { useSyncExternalStore } from 'react';
import type { ThemeId } from '../types';

export interface Settings {
  theme: ThemeId;
  /** switch theme automatically to the recommended one when changing demo track */
  autoTheme: boolean;
  /** global animation intensity multiplier 0..1.5 */
  motion: number;
  /** audio analysis sensitivity 0.5..2 */
  sensitivity: number;
  /** lyric typography scale 0.75..1.35 */
  lyricScale: number;
  /** glow / bloom intensity 0..1.5 */
  glow: number;
  /** global hue rotation in degrees -180..180 */
  hueShift: number;
  /** word-by-word kinetic lyrics or line-by-line */
  lyricsMode: 'word' | 'line';
  /** lyric timing offset in ms (-1500..1500) */
  lyricOffsetMs: number;
  /** automatically look up synced lyrics on LRCLIB */
  autoLyrics: boolean;
  /** show wallpaper widgets (now playing card, queue…) */
  showWidgets: boolean;
  showClock: boolean;
  /** Pablo theme controls (the on-wallpaper "Luma" panel drives these) */
  pabloMinimal: boolean;
  pabloOpacity: number; // 0..100
  pabloHue: number; // -180..180
  pabloBlur: number; // 0..40
  pabloWidgets: boolean;
  pabloMotion: boolean;
  pabloPanel: boolean;
  /** Reel mode overlays: hook caption + IG-style handle */
  reelMode: boolean;
  reelHook: string;
  reelHandle: string;
  spotifyClientId: string;
  /** render quality */
  quality: 'high' | 'balanced';
}

export const DEFAULT_SETTINGS: Settings = {
  theme: 'solaris',
  autoTheme: true,
  motion: 1,
  sensitivity: 1,
  lyricScale: 1,
  glow: 1,
  hueShift: 0,
  lyricsMode: 'word',
  lyricOffsetMs: 0,
  autoLyrics: true,
  showWidgets: true,
  showClock: true,
  pabloMinimal: false,
  pabloOpacity: 72,
  pabloHue: 0,
  pabloBlur: 0,
  pabloWidgets: true,
  pabloMotion: true,
  pabloPanel: true,
  reelMode: false,
  reelHook: 'Can your Spotify do this?',
  reelHandle: '@AURA.WALLPAPER',
  spotifyClientId: '',
  quality: 'high',
};

const KEY = 'aura.settings.v1';

function load(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<Settings>;
    return { ...DEFAULT_SETTINGS, ...parsed };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

let current: Settings = typeof window !== 'undefined' ? load() : { ...DEFAULT_SETTINGS };
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((l) => l());
}

function persist() {
  try {
    localStorage.setItem(KEY, JSON.stringify(current));
  } catch {
    /* noop */
  }
}

export function getSettings(): Settings {
  return current;
}

export function patchSettings(patch: Partial<Settings>) {
  current = { ...current, ...patch };
  persist();
  emit();
}

export function resetSettings() {
  current = { ...DEFAULT_SETTINGS, spotifyClientId: current.spotifyClientId };
  persist();
  emit();
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function useSettings(): Settings {
  return useSyncExternalStore(subscribe, getSettings, getSettings);
}

export function useSetting<K extends keyof Settings>(key: K): Settings[K] {
  return useSyncExternalStore(
    subscribe,
    () => current[key],
    () => current[key],
  );
}
