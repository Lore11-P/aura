// AURA Widget — MPRIS watcher (reads what any media player is playing via D-Bus).
// Works with the Spotify desktop app, Rhythmbox, VLC, mpv, browsers exposing MPRIS, etc.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const MPRIS_PREFIX = 'org.mpris.MediaPlayer2.';
const PLAYER_PATH = '/org/mpris/MediaPlayer2';
const PLAYER_IFACE = 'org.mpris.MediaPlayer2.Player';
const IGNORED = new Set(['org.mpris.MediaPlayer2.playerctld']);

function parseProps(player, props) {
  if (!props) return null;
  const status = typeof props.PlaybackStatus === 'string' ? props.PlaybackStatus : 'Stopped';
  const rawMd = props.Metadata;
  const md = rawMd && typeof rawMd === 'object' && !(rawMd instanceof GLib.Variant) ? rawMd : {};
  const rawTitle = md['xesam:title'];
  const title = typeof rawTitle === 'string' ? rawTitle.trim() : '';
  const artistRaw = md['xesam:artist'];
  let artist = '';
  if (Array.isArray(artistRaw)) artist = artistRaw.map(String).join(', ');
  else if (typeof artistRaw === 'string') artist = artistRaw;
  const album = typeof md['xesam:album'] === 'string' ? md['xesam:album'].trim() : '';
  const lenUs = Number(md['mpris:length'] || 0);
  const posUs = Number(props.Position || 0);
  const trackId = md['mpris:trackid'] !== undefined ? String(md['mpris:trackid']) : (md['xesam:url'] ? String(md['xesam:url']) : '');
  return {
    player,
    status,
    playing: status === 'Playing',
    title,
    artist: artist.trim(),
    album,
    trackId,
    durationMs: Number.isFinite(lenUs) && lenUs > 0 ? lenUs / 1000 : 0,
    positionMs: Number.isFinite(posUs) && posUs > 0 ? posUs / 1000 : 0,
    rate: Number(props.Rate) > 0 ? Number(props.Rate) : 1,
  };
}

export class MprisWatcher {
  constructor({ log = () => {} } = {}) {
    this._log = log;
    this._bus = Gio.DBus.session;
    this._busy = false;
    this._lastPlayer = null;
  }

  /**
   * Poll the session bus once. Calls `cb(state | null)`; never calls `cb` while a previous
   * poll is still in flight. `state = { player, status, playing, title, artist, album,
   * trackId, durationMs, positionMs, rate }`.
   */
  poll(cb) {
    if (this._busy) return;
    this._busy = true;
    try {
      this._bus.call(
        'org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus', 'ListNames',
        null, null, Gio.DBusCallFlags.NONE, 800, null,
        (bus, res) => {
          let names = [];
          try {
            const reply = bus.call_finish(res);
            const [all] = reply.recursiveUnpack();
            names = (all || []).filter(n => typeof n === 'string' && n.startsWith(MPRIS_PREFIX) && !IGNORED.has(n));
          } catch (e) {
            this._finishPoll(cb, null);
            return;
          }
          if (!names.length) {
            this._lastPlayer = null;
            this._finishPoll(cb, null);
            return;
          }
          // Prefer the player that was active last time, then the others.
          names.sort((a, b) => Number(b === this._lastPlayer) - Number(a === this._lastPlayer));
          const results = [];
          let left = names.length;
          for (const name of names) {
            try {
              this._bus.call(
                name, PLAYER_PATH, 'org.freedesktop.DBus.Properties', 'GetAll',
                new GLib.Variant('(s)', [PLAYER_IFACE]), null, Gio.DBusCallFlags.NONE, 800, null,
                (conn, r) => {
                  try {
                    const reply = conn.call_finish(r);
                    const [props] = reply.recursiveUnpack();
                    const st = parseProps(name, props);
                    if (st) results.push(st);
                  } catch (e) {
                    /* player vanished or not MPRIS-compliant */
                  }
                  if (--left === 0) this._choose(results, cb);
                });
            } catch (e) {
              if (--left === 0) this._choose(results, cb);
            }
          }
        });
    } catch (e) {
      this._finishPoll(cb, null);
    }
  }

  _finishPoll(cb, state) {
    this._busy = false;
    try {
      cb(state);
    } catch (e) {
      this._log('poll callback failed: ' + e);
    }
  }

  _choose(results, cb) {
    if (!results.length) {
      this._lastPlayer = null;
      this._finishPoll(cb, null);
      return;
    }
    const playing = results.find(r => r.playing && r.title);
    const last = results.find(r => r.player === this._lastPlayer && r.title);
    const any = results.find(r => r.title);
    const chosen = playing || last || any || results[0];
    this._lastPlayer = chosen.player;
    this._finishPoll(cb, chosen);
  }
}
