// AURA Hub — native Aura wallpaper-manager backend.
// Pure Gio/GLib (no GTK) so the CLI tests can exercise it without a display.
// Nothing here writes to the Aura config or touches the running session
// except through the `aura` binary wrappers when the app calls them.

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';

const DEFAULT_MAX = 300;
const VIDEO_EXTENSIONS = new Set(['mp4', 'webm', 'mkv', 'avi', 'mov']);
const IMAGE_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'webp']);
const AURA_SCHEMA_ID = 'io.github.antwny.aura.wallpaper';
const AURA_EXTENSION_UUID = 'aura-wallpaper@antwny.github.io';
const LIST_ATTRIBUTES = 'standard::name,standard::type,standard::size,standard::is-symlink';
const FILE_ATTRIBUTES = 'standard::type,standard::size';

// ----------------------------------------------------------------- paths / config

function configDir() {
  return GLib.build_filenamev([GLib.get_user_config_dir(), 'aura']);
}

export function auraConfigPath() {
  return GLib.build_filenamev([configDir(), 'config.json']);
}

export function gnomeWallpaperPath() {
  return GLib.build_filenamev([configDir(), 'gnome-wallpaper.json']);
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function readJsonObject(path) {
  try {
    const [ok, bytes] = GLib.file_get_contents(path);
    if (!ok || !bytes) return {};
    const parsed = JSON.parse(new TextDecoder('utf-8').decode(bytes));
    return isPlainObject(parsed) ? parsed : {};
  } catch (e) {
    return {};
  }
}

export function readAuraConfig() {
  return readJsonObject(auraConfigPath());
}

export function readGnomeWallpaper() {
  return readJsonObject(gnomeWallpaperPath());
}

// --------------------------------------------------------------------- wallpaper library

function stringList(value) {
  if (!Array.isArray(value)) return [];
  return value.filter((entry) => typeof entry === 'string' && entry.length > 0);
}

/** Canonical form used for dedupe and for matching `hidden` / `favorites` entries. */
function normalizePath(path) {
  try {
    return GLib.canonicalize_filename(path, null);
  } catch (e) {
    return path;
  }
}

function extensionOf(path) {
  const base = GLib.path_get_basename(path);
  const dot = base.lastIndexOf('.');
  if (dot <= 0) return '';
  return base.slice(dot + 1).toLowerCase();
}

/** Basename without extension, underscores turned into spaces (falls back to the basename). */
function wallpaperName(path) {
  const base = GLib.path_get_basename(path);
  const dot = base.lastIndexOf('.');
  const stem = dot > 0 ? base.slice(0, dot) : base;
  const pretty = stem.replace(/_/g, ' ').trim();
  return pretty || base;
}

function scanDirectory(dirPath, onFile, seenDirs) {
  const key = normalizePath(dirPath);
  if (seenDirs.has(key)) return;
  seenDirs.add(key);

  let enumerator;
  try {
    enumerator = Gio.File.new_for_path(dirPath).enumerate_children(
      LIST_ATTRIBUTES, Gio.FileQueryInfoFlags.NONE, null);
  } catch (e) {
    return; // missing or unreadable directory: tolerate
  }

  try {
    let info;
    while ((info = enumerator.next_file(null)) !== null) {
      const name = info.get_name();
      if (!name || name.startsWith('.')) continue;
      if (info.get_is_symlink()) continue; // never follow links (keeps scans loop-free)
      const type = info.get_file_type();
      const childPath = GLib.build_filenamev([dirPath, name]);
      if (type === Gio.FileType.DIRECTORY) scanDirectory(childPath, onFile, seenDirs);
      else if (type === Gio.FileType.REGULAR) onFile(childPath, info.get_size());
    }
  } catch (e) {
    /* mid-directory read error: keep whatever was already collected */
  } finally {
    try {
      enumerator.close(null);
    } catch (e) {
      /* ignore */
    }
  }
}

/** Size of an existing regular file (explicit custom paths may be symlinks), or -1. */
function regularFileSize(path) {
  try {
    const info = Gio.File.new_for_path(path).query_info(
      FILE_ATTRIBUTES, Gio.FileQueryInfoFlags.NONE, null);
    if (info.get_file_type() !== Gio.FileType.REGULAR) return -1;
    return info.get_size();
  } catch (e) {
    return -1;
  }
}

function normalizeLimit(max) {
  if (max === undefined || max === null) return DEFAULT_MAX;
  const n = Number(max);
  if (!Number.isFinite(n)) return DEFAULT_MAX;
  return Math.max(0, Math.trunc(n));
}

export function listWallpapers(max = DEFAULT_MAX) {
  const limit = normalizeLimit(max);
  if (limit === 0) return [];

  const cfg = readAuraConfig();
  const hidden = new Set(stringList(cfg.hidden).map(normalizePath));
  const favorites = new Set(stringList(cfg.favorites).map(normalizePath));
  const byPath = new Map();

  const addFile = (rawPath, knownSize) => {
    if (typeof rawPath !== 'string' || rawPath.length === 0) return;
    const path = normalizePath(rawPath);
    if (byPath.has(path)) return;

    const base = GLib.path_get_basename(path);
    if (!base || base.startsWith('.')) return;
    if (hidden.has(path)) return;

    const ext = extensionOf(path);
    let isVideo;
    if (VIDEO_EXTENSIONS.has(ext)) isVideo = true;
    else if (IMAGE_EXTENSIONS.has(ext)) isVideo = false;
    else return;

    const sizeBytes = typeof knownSize === 'number' && knownSize >= 0
      ? knownSize
      : regularFileSize(path);
    if (sizeBytes < 0) return;

    byPath.set(path, {
      path,
      name: wallpaperName(path),
      isVideo,
      favorite: favorites.has(path),
      sizeBytes,
    });
  };

  const seenDirs = new Set();
  for (const dir of stringList(cfg.dirs)) scanDirectory(dir, addFile, seenDirs);
  for (const custom of stringList(cfg.custom_videos)) addFile(custom, null);

  const items = [...byPath.values()];
  items.sort((a, b) => {
    if (a.favorite !== b.favorite) return a.favorite ? -1 : 1;
    const an = a.name.toLowerCase();
    const bn = b.name.toLowerCase();
    if (an < bn) return -1;
    if (an > bn) return 1;
    if (a.path < b.path) return -1;
    if (a.path > b.path) return 1;
    return 0;
  });
  return items.slice(0, limit);
}

// -------------------------------------------------------------------- current wallpaper

function nonEmptyString(value) {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function resolveCurrentPath(cfg, gnome) {
  const outputs = isPlainObject(gnome.outputs) ? gnome.outputs : {};
  const star = outputs['*'];
  if (isPlainObject(star)) {
    const path = nonEmptyString(star.path);
    if (path) return path;
  }
  for (const entry of Object.values(outputs)) {
    if (!isPlainObject(entry)) continue;
    const path = nonEmptyString(entry.path);
    if (path) return path;
  }

  const current = nonEmptyString(cfg.current);
  if (current) return current;

  const wallpapers = isPlainObject(cfg.wallpapers) ? cfg.wallpapers : {};
  const starWallpaper = nonEmptyString(wallpapers['*']);
  if (starWallpaper) return starWallpaper;
  for (const value of Object.values(wallpapers)) {
    const path = nonEmptyString(value);
    if (path) return path;
  }
  return null;
}

function auraSchemaDir() {
  return GLib.build_filenamev([
    GLib.get_home_dir(), '.local', 'share', 'gnome-shell', 'extensions',
    AURA_EXTENSION_UUID, 'schemas',
  ]);
}

/** Gio.Settings for Aura's Shell-extension schema, or null when it is not installed. */
function openAuraSettings() {
  try {
    const source = Gio.SettingsSchemaSource.new_from_directory(
      auraSchemaDir(), Gio.SettingsSchemaSource.get_default(), false);
    if (!source) return null;
    const schema = source.lookup(AURA_SCHEMA_ID, true);
    if (!schema) return null;
    return new Gio.Settings({ settings_schema: schema });
  } catch (e) {
    return null;
  }
}

function parseJsonText(text, fallback) {
  try {
    if (typeof text !== 'string' || text === '') return fallback;
    const value = JSON.parse(text);
    return value === null || value === undefined ? fallback : value;
  } catch (e) {
    return fallback;
  }
}

/** Playback state from Aura's extension settings; safe defaults when unavailable. */
function readPlaybackState(currentPath) {
  const state = { playing: true, reasons: [] };
  let settings = null;
  try {
    settings = openAuraSettings();
  } catch (e) {
    settings = null;
  }
  if (!settings) return state;

  let connector = null;
  try {
    const runtime = parseJsonText(settings.get_string('runtime'), {});
    const outputs = isPlainObject(runtime) && isPlainObject(runtime.outputs)
      ? runtime.outputs
      : {};

    let matchedConnector = null;
    let matchedEntry = null;
    for (const [name, entry] of Object.entries(outputs)) {
      if (isPlainObject(entry) && entry.path === currentPath) {
        matchedConnector = name;
        matchedEntry = entry;
        break;
      }
    }
    if (!matchedEntry) {
      for (const [name, entry] of Object.entries(outputs)) {
        if (isPlainObject(entry)) {
          matchedConnector = name;
          matchedEntry = entry;
          break;
        }
      }
    }
    if (matchedEntry) {
      connector = matchedConnector;
      state.playing = typeof matchedEntry.playing === 'boolean' ? matchedEntry.playing : true;
    }
  } catch (e) {
    /* keep defaults */
  }

  try {
    const allReasons = parseJsonText(settings.get_string('pause-reasons'), {});
    if (isPlainObject(allReasons)) {
      const candidates = [];
      const has = (key) => Object.prototype.hasOwnProperty.call(allReasons, key);
      if (connector !== null && has(connector)) candidates.push(allReasons[connector]);
      if (has('*')) candidates.push(allReasons['*']);
      for (const candidate of candidates) {
        if (Array.isArray(candidate)) {
          state.reasons = candidate.map((reason) => (typeof reason === 'string' ? reason : String(reason)));
          break;
        }
      }
    }
  } catch (e) {
    /* keep defaults */
  }

  return state;
}

export function getCurrentWallpaper() {
  const cfg = readAuraConfig();
  const gnome = readGnomeWallpaper();
  const path = resolveCurrentPath(cfg, gnome);
  if (!path) return null;

  const playback = readPlaybackState(path);
  return {
    path,
    name: wallpaperName(path),
    isVideo: VIDEO_EXTENSIONS.has(extensionOf(path)),
    playing: playback.playing,
    paused: !playback.playing,
    reasons: playback.reasons,
  };
}

// ------------------------------------------------------------------------- aura binary

export function auraBinary() {
  const override = GLib.getenv('AURA_BIN');
  if (typeof override === 'string' && override.trim() !== '') return override.trim();

  try {
    const found = GLib.find_program_in_path('aura');
    if (typeof found === 'string' && found.length > 0) return found;
  } catch (e) {
    /* ignore */
  }

  try {
    const local = GLib.build_filenamev([GLib.get_home_dir(), '.local', 'bin', 'aura']);
    if (GLib.file_test(local, GLib.FileTest.EXISTS)) return local;
  } catch (e) {
    /* ignore */
  }

  return null;
}

function errorText(e) {
  if (!e) return 'errore sconosciuto';
  return String(e.message || e);
}

export function runAura(args, cb) {
  const callback = typeof cb === 'function' ? cb : null;
  let called = false;
  const finish = (result) => {
    if (called) return;
    called = true;
    if (callback) callback(result);
  };

  const bin = auraBinary();
  if (!bin) {
    finish({ ok: false, stdout: '', stderr: 'aura non trovato' });
    return;
  }

  const list = Array.isArray(args) ? args : args === undefined || args === null ? [] : [args];
  const argv = [bin, ...list.map((arg) => String(arg))];

  let proc;
  try {
    proc = Gio.Subprocess.new(
      argv, Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE);
  } catch (e) {
    finish({ ok: false, stdout: '', stderr: errorText(e) });
    return;
  }

  try {
    proc.communicate_utf8_async(null, null, (p, res) => {
      try {
        const [, out, err] = p.communicate_utf8_finish(res);
        finish({
          ok: Boolean(p.get_successful()),
          stdout: typeof out === 'string' ? out : '',
          stderr: typeof err === 'string' ? err : '',
        });
      } catch (e) {
        finish({ ok: false, stdout: '', stderr: errorText(e) });
      }
    });
  } catch (e) {
    finish({ ok: false, stdout: '', stderr: errorText(e) });
  }
}

export function applyWallpaper(path, cb) {
  return runAura(['apply', String(path ?? '')], cb);
}

export function nextWallpaper(cb) {
  return runAura(['next'], cb);
}

export function prevWallpaper(cb) {
  return runAura(['prev'], cb);
}

export function togglePause(cb) {
  return runAura(['toggle-pause'], cb);
}

export function stopWallpaper(cb) {
  return runAura(['stop'], cb);
}

/** Start the Aura app window detached; true when the process could be spawned. */
export function launchAuraApp() {
  const bin = auraBinary();
  if (!bin) return false;
  try {
    Gio.Subprocess.new(
      [bin], Gio.SubprocessFlags.STDOUT_SILENCE | Gio.SubprocessFlags.STDERR_SILENCE);
    return true;
  } catch (e) {
    return false;
  }
}
