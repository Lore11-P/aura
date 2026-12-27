// AURA Lyrics Widget — native GNOME Shell extension.
//
// Draws synced, word-by-word lyrics (and an optional clock) directly on the wallpaper
// layer of the GNOME desktop: above the wallpaper, below windows, icons and the top bar.
// No browser, no window. Track metadata and playback position come from any MPRIS player
// on the session bus (Spotify desktop app, Rhythmbox, VLC, …); lyrics come from LRCLIB
// with a local cache and are displayed word by word.
//
// Config: ~/.config/aura-widget/config.json (reloaded live when saved):
//   { "clock": true, "clock_24h": true, "offset_ms": 0, "size": 1.0, "max_width": 0.72,
//     "position_x": 0.5, "position_y": 0.56 }
// Use the "AURA Widget — Move lyrics" mini app (aura-widget-mover) to drag the block anywhere.

import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';

import { LyricsService } from './lrclib.js';
import { MprisWatcher } from './mpris.js';
import { AuraWidgetView } from './view.js';
import { lyricFrame } from './model.js';

const POLL_MS = 300;
const TICK_MS = 80;
const CLOCK_MS = 1000;

const DEFAULT_CONFIG = {
  clock: true,
  clock_24h: true,
  offset_ms: 0,
  size: 1.0,
  max_width: 0.72,
  // Centre of the lyrics block as a fraction of the monitor (0..1).
  position_x: 0.5,
  position_y: 0.56,
};

const DAYS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

function configPath() {
  return GLib.build_filenamev([GLib.get_user_config_dir(), 'aura-widget', 'config.json']);
}

function loadConfig(log) {
  const path = configPath();
  let text = null;
  try {
    const [ok, bytes] = GLib.file_get_contents(path);
    if (ok && bytes) text = new TextDecoder('utf-8').decode(bytes);
  } catch (e) {
    /* missing */
  }
  if (text === null) {
    try {
      GLib.mkdir_with_parents(GLib.path_get_dirname(path), 0o755);
      GLib.file_set_contents(path, JSON.stringify(DEFAULT_CONFIG, null, 2) + '\n');
    } catch (e) {
      /* read-only config dir: defaults are fine */
    }
    return { ...DEFAULT_CONFIG };
  }
  try {
    const obj = JSON.parse(text);
    return { ...DEFAULT_CONFIG, ...(obj && typeof obj === 'object' ? obj : {}) };
  } catch (e) {
    log('config.json is not valid JSON, using defaults');
    return { ...DEFAULT_CONFIG };
  }
}

function clockStrings(cfg) {
  const d = new Date();
  let hh = d.getHours();
  let suffix = '';
  if (cfg.clock_24h === false) {
    suffix = hh >= 12 ? ' PM' : ' AM';
    hh = hh % 12 || 12;
  }
  const time = `${String(hh).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}${suffix}`;
  const date = `${DAYS[d.getDay()]}, ${MONTHS[d.getMonth()]} ${d.getDate()}`;
  return { time, date };
}

export default class AuraWidgetExtension extends Extension {
  enable() {
    this._log = msg => {
      try {
        console.warn(`aura-widget: ${msg}`);
      } catch (e) {
        /* ignore */
      }
    };
    this._config = loadConfig(this._log);

    this._view = new AuraWidgetView({ log: this._log });
    this._view.mount(this._config);
    this._clock = clockStrings(this._config);
    this._view.setClock(this._clock);

    this._lyrics = new LyricsService({ log: this._log });
    this._mpris = new MprisWatcher({ log: this._log });

    this._state = null;
    this._anchorUs = 0;
    this._trackKey = '';
    this._doc = null;
    this._frameKey = null;
    this._pollBusy = false;
    this._retryId = 0;
    this._configReloadId = 0;

    // Live config reload. Writes made by the mini app (atomic temp file + rename) emit
    // several GFileMonitor events per save; coalesce them into one reload.
    try {
      const path = configPath();
      GLib.mkdir_with_parents(GLib.path_get_dirname(path), 0o755);
      this._configMonitor = Gio.File.new_for_path(path).monitor_file(Gio.FileMonitorFlags.NONE, null);
      this._configChangedId = this._configMonitor.connect('changed', () => {
        if (this._configReloadId) return;
        this._configReloadId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 40, () => {
          this._configReloadId = 0;
          if (!this._view) return GLib.SOURCE_REMOVE;
          this._config = loadConfig(this._log);
          this._view.setConfig(this._config);
          this._clock = clockStrings(this._config);
          this._view.setClock(this._clock);
          this._frameKey = null;
          return GLib.SOURCE_REMOVE;
        });
      });
    } catch (e) {
      this._configMonitor = null;
      this._configReloadId = 0;
    }

    this._pollId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, POLL_MS, () => {
      this._poll();
      return GLib.SOURCE_CONTINUE;
    });
    this._tickId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, TICK_MS, () => {
      try {
        this._tick();
      } catch (e) {
        this._log('tick failed: ' + e);
      }
      return GLib.SOURCE_CONTINUE;
    });
    this._clockId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, CLOCK_MS, () => {
      this._clock = clockStrings(this._config);
      this._view.setClock(this._clock);
      return GLib.SOURCE_CONTINUE;
    });
    this._poll();
  }

  disable() {
    for (const id of [this._pollId, this._tickId, this._clockId, this._retryId, this._configReloadId]) {
      if (id) GLib.source_remove(id);
    }
    this._pollId = this._tickId = this._clockId = this._retryId = this._configReloadId = 0;
    if (this._configMonitor) {
      try {
        if (this._configChangedId) this._configMonitor.disconnect(this._configChangedId);
        this._configMonitor.cancel();
      } catch (e) {
        /* ignore */
      }
      this._configMonitor = null;
    }
    if (this._lyrics) {
      this._lyrics.destroy();
      this._lyrics = null;
    }
    if (this._view) {
      this._view.unmount();
      this._view = null;
    }
    this._mpris = null;
    this._state = null;
    this._doc = null;
  }

  _poll() {
    if (this._pollBusy || !this._mpris) return;
    this._pollBusy = true;
    try {
      this._mpris.poll(state => {
        this._pollBusy = false;
        try {
          this._onState(state);
        } catch (e) {
          this._log('state handling failed: ' + e);
        }
      });
    } catch (e) {
      this._pollBusy = false;
      this._log('poll failed: ' + e);
    }
  }

  _onState(state) {
    this._state = state;
    this._anchorUs = GLib.get_monotonic_time();
    if (!state || !state.title) {
      if (this._trackKey !== '') this._setTrack('', null);
      return;
    }
    const key = `${state.artist}|${state.title}|${state.album}|${Math.round(state.durationMs / 1000)}`;
    if (key !== this._trackKey) this._setTrack(key, state);
  }

  _setTrack(key, state) {
    this._trackKey = key;
    this._frameKey = null;
    this._doc = null;
    if (this._retryId) {
      GLib.source_remove(this._retryId);
      this._retryId = 0;
    }
    if (!key || !state) {
      this._view.setLyrics(null);
      return;
    }
    this._view.setLyrics(null);
    this._requestLyrics(key, state);
  }

  _requestLyrics(key, state) {
    const track = {
      artist: state.artist,
      title: state.title,
      album: state.album,
      durationSec: state.durationMs / 1000,
    };
    this._lyrics.lookup(track, (doc, err) => {
      if (key !== this._trackKey) return; // track changed meanwhile
      if (doc) {
        this._doc = doc;
        this._frameKey = null;
        return;
      }
      if (err === 'network') {
        this._retryId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 6000, () => {
          this._retryId = 0;
          if (this._trackKey === key && this._state) this._requestLyrics(key, this._state);
          return GLib.SOURCE_REMOVE;
        });
      }
    });
  }

  _positionMs() {
    const st = this._state;
    if (!st) return 0;
    let pos = st.positionMs;
    if (st.playing && this._anchorUs > 0) {
      const elapsedMs = (GLib.get_monotonic_time() - this._anchorUs) / 1000;
      if (elapsedMs > 0 && elapsedMs < 5000) pos += elapsedMs * (st.rate || 1);
    }
    if (st.durationMs > 0) pos = Math.max(0, Math.min(pos, st.durationMs));
    return pos;
  }

  _tick() {
    if (!this._view) return;
    this._view.raise();

    const st = this._state;
    if (!st || !st.title || st.status === 'Stopped' || !this._doc) {
      if (this._frameKey !== '') {
        this._frameKey = '';
        this._view.setLyrics(null);
      }
      return;
    }
    const offset = Number(this._config.offset_ms) || 0;
    const frame = lyricFrame(this._doc, this._positionMs() + offset);
    if (!frame) {
      if (this._frameKey !== '') {
        this._frameKey = '';
        this._view.setLyrics(null);
      }
      return;
    }
    const key = `${this._trackKey}#${frame.key}`;
    if (key === this._frameKey) return;
    this._frameKey = key;
    this._view.setLyrics({ prev: frame.prev, curMarkup: frame.curMarkup, next: frame.next });
  }
}
