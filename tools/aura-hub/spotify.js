// AURA Hub — Spotify integration over MPRIS (session D-Bus).
// Pure Gio/GLib (no GTK) so tests can exercise parsing and error paths headless.

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';

const MPRIS_OBJECT_PATH = '/org/mpris/MediaPlayer2';
const MPRIS_PROPERTIES_IFACE = 'org.freedesktop.DBus.Properties';
const MPRIS_PLAYER_IFACE = 'org.mpris.MediaPlayer2.Player';
const POLL_TIMEOUT_MS = 800;
const CONTROL_TIMEOUT_MS = 1500;

const CONTROL_METHODS = Object.freeze({
  playpause: 'PlayPause',
  next: 'Next',
  previous: 'Previous',
  play: 'Play',
  pause: 'Pause',
  stop: 'Stop',
});

const toNumber = (value) => {
  try {
    return Number(value);
  } catch (e) {
    return NaN;
  }
};

const isPlainObject = (value) => {
  if (!value || typeof value !== 'object') return false;
  if (Array.isArray(value)) return false;
  if (value instanceof GLib.Variant) return false;
  if (typeof value.recursiveUnpack === 'function') return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};

/**
 * Normalise a (recursively unpacked) org.mpris.MediaPlayer2.Player props bag.
 * Returns null when props is missing/not an object.
 */
export function parseMprisProps(player, props) {
  if (!props || typeof props !== 'object') return null;

  const status = typeof props.PlaybackStatus === 'string' ? props.PlaybackStatus : 'Stopped';
  const playing = status === 'Playing';

  // Metadata is expected already unpacked; a raw GLib.Variant (or anything
  // else that is not a plain object) is treated as empty metadata.
  const md = isPlainObject(props.Metadata) ? props.Metadata : {};

  const title = typeof md['xesam:title'] === 'string' ? md['xesam:title'].trim() : '';
  const album = typeof md['xesam:album'] === 'string' ? md['xesam:album'].trim() : '';

  let artist = '';
  const rawArtist = md['xesam:artist'];
  if (Array.isArray(rawArtist)) {
    artist = rawArtist
      .filter((name) => typeof name === 'string')
      .map((name) => name.trim())
      .filter((name) => name !== '')
      .join(', ');
  } else if (typeof rawArtist === 'string') {
    artist = rawArtist.trim();
  }

  const artUrl = typeof md['mpris:artUrl'] === 'string' ? md['mpris:artUrl'] : '';
  const trackId = String(md['mpris:trackid'] ?? '');

  const rawDurationMs = toNumber(md['mpris:length'] || 0) / 1000;
  const durationMs = Number.isFinite(rawDurationMs) && rawDurationMs > 0 ? rawDurationMs : 0;

  const rawPositionMs = toNumber(props.Position || 0) / 1000;
  const positionMs = Number.isFinite(rawPositionMs) && rawPositionMs > 0 ? rawPositionMs : 0;

  const rateNum = toNumber(props.Rate);
  const rate = rateNum > 0 ? rateNum : 1;

  return {
    player,
    status,
    playing,
    title,
    artist,
    album,
    artUrl,
    trackId,
    durationMs,
    positionMs,
    rate,
  };
}

export class SpotifyMpris {
  constructor({ log = () => {}, busName = 'org.mpris.MediaPlayer2.spotify' } = {}) {
    this._log = typeof log === 'function' ? log : () => {};
    this._busName = busName;
    this._bus = Gio.DBus.session;
    this._busy = false;
  }

  _callCb(cb, ...args) {
    if (typeof cb !== 'function') return;
    try {
      cb(...args);
    } catch (e) {
      try {
        this._log(`spotify: callback error: ${(e && e.message) || e}`);
      } catch (_) {
        /* logging must never throw */
      }
    }
  }

  /** Poll the current player state; non-overlapping, cb(null) on any failure. */
  poll(cb) {
    if (this._busy) return;
    this._busy = true;

    let settled = false;
    const finish = (state) => {
      if (settled) return;
      settled = true;
      this._busy = false;
      this._callCb(cb, state);
    };

    try {
      this._bus.call(
        this._busName,
        MPRIS_OBJECT_PATH,
        MPRIS_PROPERTIES_IFACE,
        'GetAll',
        new GLib.Variant('(s)', [MPRIS_PLAYER_IFACE]),
        null,
        Gio.DBusCallFlags.NONE,
        POLL_TIMEOUT_MS,
        null,
        (connection, res) => {
          if (settled) return;
          let state = null;
          try {
            const source =
              connection && typeof connection.call_finish === 'function' ? connection : this._bus;
            const reply = source.call_finish(res);
            const [props] = reply.recursiveUnpack();
            state = parseMprisProps(this._busName, props);
          } catch (e) {
            state = null;
          }
          finish(state);
        }
      );
    } catch (e) {
      finish(null);
    }
  }

  /** Send a player command ('playpause', 'next', 'previous', 'play', 'pause', 'stop', 'seek'). */
  control(action, value, cb) {
    const done = (ok, err) => this._callCb(cb, ok, err);

    try {
      let method = null;
      let params = null;

      if (
        typeof action === 'string' &&
        Object.prototype.hasOwnProperty.call(CONTROL_METHODS, action)
      ) {
        method = CONTROL_METHODS[action];
      } else if (action === 'seek') {
        method = 'Seek';
        params = new GLib.Variant('(x)', [Math.round(Number(value) || 0)]);
      } else {
        done(false, 'azione sconosciuta');
        return;
      }

      this._bus.call(
        this._busName,
        MPRIS_OBJECT_PATH,
        MPRIS_PLAYER_IFACE,
        method,
        params,
        null,
        Gio.DBusCallFlags.NONE,
        CONTROL_TIMEOUT_MS,
        null,
        (connection, res) => {
          try {
            const source =
              connection && typeof connection.call_finish === 'function' ? connection : this._bus;
            source.call_finish(res);
            done(true, '');
          } catch (e) {
            done(false, (e && e.message) || String(e));
          }
        }
      );
    } catch (e) {
      done(false, (e && e.message) || String(e));
    }
  }
}

/** Start the Spotify desktop client without blocking; true if a process was spawned. */
export function launchSpotify() {
  const flags = Gio.SubprocessFlags.STDOUT_SILENCE | Gio.SubprocessFlags.STDERR_SILENCE;
  try {
    const snapPath = '/snap/bin/spotify';
    if (GLib.file_test(snapPath, GLib.FileTest.EXISTS)) {
      Gio.Subprocess.new([snapPath], flags);
      return true;
    }

    const gtkLaunch = GLib.find_program_in_path('gtk-launch');
    if (!gtkLaunch) return false;

    Gio.Subprocess.new([gtkLaunch, 'spotify_spotify'], flags);
    return true;
  } catch (e) {
    return false;
  }
}
