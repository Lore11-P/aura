// AURA Hub — widget configuration + hot-swappable lyrics.txt helpers.
// Pure Gio/GLib (no GTK) so the CLI tests can exercise it without a display.

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';

export const DEFAULTS = {
  clock: true,
  clock_24h: true,
  offset_ms: 0,
  size: 1.0,
  max_width: 0.72,
  position_x: 0.5,
  position_y: 0.56,
};

export const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

export function configDir() {
  return GLib.build_filenamev([GLib.get_user_config_dir(), 'aura-widget']);
}

export function configPath() {
  return GLib.build_filenamev([configDir(), 'config.json']);
}

export function lyricsOverridePath() {
  return GLib.build_filenamev([configDir(), 'lyrics.txt']);
}

/** Raw config merged over defaults (used by --set so unrelated keys are preserved verbatim). */
export function readConfig() {
  const cfg = { ...DEFAULTS };
  try {
    const [ok, bytes] = GLib.file_get_contents(configPath());
    if (ok && bytes) {
      const obj = JSON.parse(new TextDecoder('utf-8').decode(bytes));
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) Object.assign(cfg, obj);
    }
  } catch (e) {
    /* missing or invalid: defaults */
  }
  return cfg;
}

/** Sanitised config for the app (ranges match the sliders and the extension). */
export function sanitizeConfig(raw) {
  const num = (v, fallback) => {
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
  };
  const cfg = { ...raw };
  cfg.clock = raw.clock !== false;
  cfg.clock_24h = raw.clock_24h !== false;
  cfg.offset_ms = num(raw.offset_ms, 0);
  cfg.size = clamp(num(raw.size, 1) > 0 ? num(raw.size, 1) : 1, 0.5, 1.8);
  cfg.max_width = clamp(num(raw.max_width, 0.72) > 0 ? num(raw.max_width, 0.72) : 0.72, 0.2, 1);
  cfg.position_x = clamp(num(raw.position_x, 0.5), 0, 1);
  cfg.position_y = clamp(num(raw.position_y, 0.56), 0, 1);
  return cfg;
}

export function loadConfig() {
  return sanitizeConfig(readConfig());
}

export function saveConfig(cfg) {
  try {
    const path = configPath();
    GLib.mkdir_with_parents(GLib.path_get_dirname(path), 0o755);
    GLib.file_set_contents(path, JSON.stringify(cfg, null, 2) + '\n');
    return true;
  } catch (e) {
    printerr(`aura-hub: could not save config: ${e.message}`);
    return false;
  }
}

/** Custom text shown by the widget (hot-swapped live by the extension). */
export function readLyricsOverride() {
  try {
    const [ok, bytes] = GLib.file_get_contents(lyricsOverridePath());
    if (ok && bytes) return new TextDecoder('utf-8').decode(bytes);
  } catch (e) {
    /* missing */
  }
  return '';
}

export function writeLyricsOverride(text) {
  try {
    const path = lyricsOverridePath();
    GLib.mkdir_with_parents(GLib.path_get_dirname(path), 0o755);
    const trimmed = String(text ?? '');
    if (trimmed.trim() === '') {
      try {
        if (GLib.file_test(path, GLib.FileTest.EXISTS)) Gio.File.new_for_path(path).delete(null);
      } catch (e) {
        /* ignore */
      }
      return true;
    }
    if (!trimmed.endsWith('\n')) GLib.file_set_contents(path, trimmed + '\n');
    else GLib.file_set_contents(path, trimmed);
    return true;
  } catch (e) {
    printerr(`aura-hub: could not save lyrics.txt: ${e.message}`);
    return false;
  }
}

export function clearLyricsOverride() {
  try {
    const path = lyricsOverridePath();
    if (GLib.file_test(path, GLib.FileTest.EXISTS)) Gio.File.new_for_path(path).delete(null);
  } catch (e) {
    /* ignore */
  }
}
