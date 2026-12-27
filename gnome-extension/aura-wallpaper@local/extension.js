// AURA Wallpaper — GNOME Shell extension
//
// Launches AURA in wallpaper mode (?wallpaper=1) and pins its window at the very
// bottom of the window stack, on all workspaces and fullscreen, so the live scene
// behaves like the desktop background: any window opens above it, Super+D /
// "show desktop" reveals it, and the top bar + dock stay untouched.
//
// Enable  → spawns `launch.sh --wallpaper` (builds + serves AURA on 127.0.0.1:4173)
// Disable → closes the wallpaper window; the previous static wallpaper returns
//
// Hold Esc for ~2 seconds toggles the wallpaper off / back on:
//  - globally (stage captured-event), and
//  - from inside the AURA window itself (the page sets a "DISMISS" title marker
//    when Esc is held while the wallpaper window has focus).

import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Clutter from 'gi://Clutter';
import Shell from 'gi://Shell';

Gio._promisify(Shell.Screenshot.prototype, 'screenshot', 'screenshot_finish');

const WM_CLASS = 'aura-wallpaper';
const TITLE_PREFIX = 'AURA Wallpaper';
const DISMISS_TOKEN = 'DISMISS';
const TICK_MS = 1500;
const LAUNCH_RETRY_MS = 15000;
const MAX_FULLSCREEN_TRIES = 5;
const ESC_HOLD_MS = 2000;
const ESC_RELEASE_GRACE_MS = 160;

export default class AuraWallpaperExtension extends Extension {
  enable() {
    this._config = this._readConfig();
    this._launchingUntil = 0;
    this._arranging = false;
    this._arrangeId = 0;
    this._windowSignals = new Map();
    this._fullscreenTries = new Map();
    this._didInitialArrange = false;
    this._dismissed = false;

    // Esc-hold state
    this._escTimer = 0;
    this._escStartedAt = 0;
    this._escDown = false;
    this._escReleasedAt = 0;
    this._escLatched = false;

    // test-only screenshot hooks
    this._shot1Done = false;
    this._shot2Done = false;
    this._shot3Done = false;
    this._shot1At = 0;
    this._shot2At = 0;
    this._shot3At = 0;

    this._restackId = global.display.connect('restacked', () => this._arrange());
    this._createdId = global.display.connect('window-created', () => this._arrangeSoon());
    this._escStageId = global.stage.connect('captured-event', (actor, event) => this._onCapturedEvent(event));
    this._timerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, TICK_MS, () => {
      this._tick();
      return GLib.SOURCE_CONTINUE;
    });

    this._debug('enable');
    this._launch();
    this._arrangeSoon();
  }

  disable() {
    this._debug('disable');
    if (this._timerId) {
      GLib.source_remove(this._timerId);
      this._timerId = 0;
    }
    if (this._escTimer) {
      GLib.source_remove(this._escTimer);
      this._escTimer = 0;
    }
    if (this._arrangeId) {
      GLib.source_remove(this._arrangeId);
      this._arrangeId = 0;
    }
    if (this._restackId) {
      global.display.disconnect(this._restackId);
      this._restackId = 0;
    }
    if (this._createdId) {
      global.display.disconnect(this._createdId);
      this._createdId = 0;
    }
    if (this._escStageId) {
      global.stage.disconnect(this._escStageId);
      this._escStageId = 0;
    }
    this._disconnectWindowSignals();
    this._fullscreenTries.clear();

    // close the wallpaper window(s) gracefully — Chrome exits when its last app window closes
    for (const win of this._findWindows()) {
      try {
        win.delete(global.get_current_time());
      } catch {
        try {
          win.kill();
        } catch {
          /* already gone */
        }
      }
    }
    this._config = null;
  }

  _disconnectWindowSignals() {
    for (const ids of this._windowSignals.values()) {
      for (const id of ids) {
        try {
          this._source.disconnect(id);
        } catch {
          /* window already gone */
        }
      }
    }
    this._windowSignals.clear();
  }

  // -------------------------------------------------------------------------
  // Esc held for ~2 s → toggle the wallpaper off / back on
  // -------------------------------------------------------------------------

  _onCapturedEvent(event) {
    try {
      const type = event.type();
      if (type !== Clutter.EventType.KEY_PRESS && type !== Clutter.EventType.KEY_RELEASE) return Clutter.EVENT_PROPAGATE;
      if (event.get_key_symbol() !== Clutter.KEY_Escape) return Clutter.EVENT_PROPAGATE;
      if (type === Clutter.EventType.KEY_PRESS) {
        if (this._escLatched) return Clutter.EVENT_PROPAGATE; // still the same physical hold
        const now = Date.now();
        this._escDown = true;
        if (!this._escTimer) {
          this._escStartedAt = now;
          this._debug('esc-down');
          this._escTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 100, () => {
            const t = Date.now();
            if (t - this._escStartedAt >= ESC_HOLD_MS) {
              this._escTimer = 0;
              this._escDown = false;
              this._escLatched = true; // ignore key-repeat until Esc is released
              this._debug('esc-hold-trigger');
              this._toggleDismiss('esc-hold');
              return GLib.SOURCE_REMOVE;
            }
            if (!this._escDown && t - this._escReleasedAt > ESC_RELEASE_GRACE_MS) {
              this._escTimer = 0;
              this._debug('esc-cancel');
              return GLib.SOURCE_REMOVE;
            }
            return GLib.SOURCE_CONTINUE;
          });
        }
      } else if (type === Clutter.EventType.KEY_RELEASE) {
        this._escDown = false;
        this._escReleasedAt = Date.now();
        this._escLatched = false;
      }
    } catch (e) {
      this._debug('esc-error ' + e);
    }
    // never swallow Esc: apps keep receiving it normally
    return Clutter.EVENT_PROPAGATE;
  }

  _toggleDismiss(reason) {
    if (this._dismissed) {
      this._dismissed = false;
      this._lastStack = '';
      this._lastDump = '';
      this._debug('restore (' + reason + ')');
      this._launch();
      this._notify('Sfondo AURA riattivato');
      return;
    }
    this._dismissed = true;
    this._debug('dismiss (' + reason + ')');
    for (const win of this._findWindows()) {
      try {
        win.delete(global.get_current_time());
      } catch {
        try {
          win.kill();
        } catch {
          /* already gone */
        }
      }
    }
    this._notify('Sfondo AURA rimosso — tieni premuto Esc per ~2 s per rimetterlo (o riavvia il PC)');
  }

  _notify(text) {
    try {
      Main.notify('AURA Wallpaper', text);
    } catch (e) {
      this._debug('notify-error ' + e);
    }
  }

  // -------------------------------------------------------------------------
  // Config / helpers
  // -------------------------------------------------------------------------

  _readConfig() {
    try {
      const file = GLib.build_filenamev([this.path, 'config.json']);
      const [ok, bytes] = GLib.file_get_contents(file);
      if (ok) {
        const cfg = JSON.parse(new TextDecoder().decode(bytes));
        if (cfg && cfg.launchScript) return cfg;
      }
    } catch {
      /* use fallback below */
    }
    return { launchScript: GLib.build_filenamev([GLib.get_home_dir(), 'Desktop', 'opencode', 'aura', 'launch.sh']) };
  }

  _debug(msg) {
    if (!this._config || !this._config.debugLog) return;
    try {
      const line = `[${new Date().toISOString()}] ${msg}\n`;
      const out = Gio.File.new_for_path(this._config.debugLog).append_to(Gio.FileCreateFlags.NONE, null);
      out.write_all(new TextEncoder().encode(line), null);
      out.close(null);
    } catch {
      /* ignore */
    }
  }

  _findWindows() {
    const out = [];
    for (const actor of global.get_window_actors()) {
      const w = actor.meta_window;
      if (!w) continue;
      const cls = (w.get_wm_class() || '').toLowerCase();
      const inst = (w.get_wm_class_instance() || '').toLowerCase();
      const title = w.get_title() || '';
      const role = typeof w.get_role === 'function' ? w.get_role() || '' : '';
      if (cls === WM_CLASS || inst === WM_CLASS || role === WM_CLASS || title.startsWith(TITLE_PREFIX)) out.push(w);
    }
    return out;
  }

  _source() {
    return this;
  }

  _arrangeSoon() {
    if (this._arrangeId) return;
    this._arrangeId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
      this._arrangeId = 0;
      this._arrange();
      return GLib.SOURCE_REMOVE;
    });
  }

  _arrange() {
    if (this._arranging) return;
    this._arranging = true;
    try {
      const wins = this._findWindows();
      for (const w of wins) {
        try {
          if (!w.is_on_all_workspaces()) w.stick();

          // complement the browser's own --start-fullscreen with a bounded retry
          if (!w.is_fullscreen() && !w.fullscreen) {
            const tries = this._fullscreenTries.get(w) || 0;
            if (tries < MAX_FULLSCREEN_TRIES) {
              this._fullscreenTries.set(w, tries + 1);
              w.make_fullscreen();
            }
          }

          if (w.minimized) w.unminimize();
          w.lower();

          if (!this._windowSignals.has(w)) {
            const ids = [];
            ids.push(
              w.connect('notify::minimized', () => {
                if (w.minimized) {
                  w.unminimize();
                  w.lower();
                }
              }),
            );
            ids.push(
              w.connect('notify::fullscreen', () => {
                if (!w.fullscreen && !w.is_fullscreen()) this._arrangeSoon();
              }),
            );
            ids.push(
              w.connect('unmanaged', () => {
                this._windowSignals.delete(w);
                this._fullscreenTries.delete(w);
              }),
            );
            this._windowSignals.set(w, ids);
          }
        } catch (e) {
          this._debug('arrange-error ' + e);
        }
      }
      if (wins.length > 0) {
        this._launchingUntil = 0;
        if (!this._didInitialArrange) {
          this._didInitialArrange = true;
          this._debug(`arranged ${wins.length} window(s): ${wins.map((w) => `${w.get_wm_class()}/${w.get_title()}`).join(', ')}`);
        }
        this._debugStack(wins);
      }
    } finally {
      this._arranging = false;
    }
  }

  _debugStack(wins) {
    if (!this._config?.debugLog) return;
    const all = global
      .get_window_actors()
      .map((a) => a.meta_window)
      .filter(Boolean);
    const sorted = global.display.sort_windows_by_stacking(all);
    const w = wins[0];
    const dump = sorted
      .map((x) => `${wins.includes(x) ? '*' : ''}${(x.get_title() || x.get_wm_class() || '?').slice(0, 26)}`)
      .join(' < ');
    const state = `bottom=${sorted.indexOf(w)}/${sorted.length} fullscreen=${!!(w.is_fullscreen() || w.fullscreen)} sticky=${w.is_on_all_workspaces()} minimized=${w.minimized}`;
    const key = dump + '|' + state;
    if (key !== this._lastStack) {
      this._lastStack = key;
      this._debug(`stack: ${dump} — ${state}`);
    }
  }

  _tick() {
    const wins = this._findWindows();
    if (this._config?.debugLog) {
      const dump = global
        .get_window_actors()
        .map((a) => a.meta_window)
        .filter(Boolean)
        .map((w) => `${w.get_wm_class()}|${w.get_wm_class_instance()}|${(w.get_title() || '').slice(0, 32)}|${w.get_window_type()}`)
        .sort()
        .join(' ; ');
      if (dump !== this._lastDump) {
        this._lastDump = dump;
        this._debug(`windows=[${dump}] ours=${wins.length} dismissed=${this._dismissed}`);
      }
    }

    // the page asks for dismissal when Esc is held while the wallpaper window has focus
    if (!this._dismissed) {
      for (const w of wins) {
        const title = w.get_title() || '';
        if (title.startsWith(TITLE_PREFIX) && title.includes(DISMISS_TOKEN)) {
          this._toggleDismiss('page-title');
          return;
        }
      }
    }

    this._maybeTestEsc();

    if (this._dismissed) return;

    if (wins.length === 0) {
      if (Date.now() >= this._launchingUntil) this._launch();
      return;
    }
    this._arrange();
    this._maybeTestShots(wins.length);
  }

  // Test-only helpers (active only when config.json carries "testShots" / "testEsc")
  _maybeTestEsc() {
    const t = this._config?.testEsc;
    if (!t || !t.command || !GLib.file_test(t.command, GLib.FileTest.EXISTS)) return;
    let cmd = '';
    try {
      const [ok, bytes] = GLib.file_get_contents(t.command);
      if (ok) cmd = new TextDecoder().decode(bytes).trim();
    } catch {
      /* ignore */
    }
    try {
      Gio.File.new_for_path(t.command).delete(null);
    } catch {
      /* ignore */
    }
    this._debug('test-esc-cmd ' + cmd);
    const fake = (type) => ({ type: () => type, get_key_symbol: () => Clutter.KEY_Escape });
    if (cmd === 'short') {
      this._onCapturedEvent(fake(Clutter.EventType.KEY_PRESS));
      GLib.timeout_add(GLib.PRIORITY_DEFAULT, 250, () => {
        this._onCapturedEvent(fake(Clutter.EventType.KEY_RELEASE));
        return GLib.SOURCE_REMOVE;
      });
    } else if (cmd === 'hold') {
      this._onCapturedEvent(fake(Clutter.EventType.KEY_PRESS));
      GLib.timeout_add(GLib.PRIORITY_DEFAULT, 2400, () => {
        this._onCapturedEvent(fake(Clutter.EventType.KEY_RELEASE));
        return GLib.SOURCE_REMOVE;
      });
    }
  }

  _maybeTestShots(nWins) {
    const t = this._config?.testShots;
    if (!t) return;
    const now = Date.now();
    if (!this._shot1Done && nWins > 0) {
      if (!this._shot1At) this._shot1At = now + 4500;
      if (now >= this._shot1At) {
        this._shot1Done = true;
        this._shoot(t.first, 'shot1');
      }
    }
    if (this._shot1Done && !this._shot2Done && t.trigger2 && GLib.file_test(t.trigger2, GLib.FileTest.EXISTS)) {
      if (!this._shot2At) this._shot2At = now + 2000;
      if (now >= this._shot2At) {
        this._shot2Done = true;
        this._shoot(t.second, 'shot2');
      }
    }
    if (this._shot2Done && !this._shot3Done && t.trigger3 && GLib.file_test(t.trigger3, GLib.FileTest.EXISTS)) {
      if (!this._shot3At) this._shot3At = now + 2000;
      if (now >= this._shot3At) {
        this._shot3Done = true;
        this._shoot(t.third, 'shot3');
      }
    }
  }

  _shoot(path, tag) {
    try {
      const file = Gio.File.new_for_path(path);
      const stream = file.replace(null, false, Gio.FileCreateFlags.REPLACE_DESTINATION, null);
      const shooter = new Shell.Screenshot();
      shooter
        .screenshot(false, stream)
        .then(() => this._debug('shot-ok ' + tag))
        .catch((e) => this._debug('shot-err ' + tag + ' ' + e));
    } catch (e) {
      this._debug('shot-ex ' + tag + ' ' + e);
    }
  }

  _launch() {
    if (this._dismissed) return;
    const script = this._config?.launchScript;
    if (!script) return;
    this._launchingUntil = Date.now() + LAUNCH_RETRY_MS;
    this._debug('launch ' + script + ' --wallpaper');
    try {
      const sub = Gio.Subprocess.new(
        [script, '--wallpaper'],
        Gio.SubprocessFlags.STDOUT_SILENCE | Gio.SubprocessFlags.STDERR_SILENCE,
      );
      sub.wait_async(null, (s, res) => {
        try {
          s.wait_finish(res);
        } catch {
          /* launcher exited */
        }
      });
    } catch (e) {
      this._debug('launch-error ' + e);
      logError(e, 'AURA wallpaper: unable to run the launcher');
    }
  }
}
