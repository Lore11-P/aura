// AURA Lyrics Widget — hot-swappable GNOME Shell extension entry point.
//
// GJS caches ES modules by URI for the whole GNOME Shell session, so a normal extension
// file can only be updated by logging out. This thin, stable loader avoids that:
// on every enable (and whenever a widget source file changes in the installed extension
// folder) it copies the app modules to ~/.cache/aura-widget/hot/<nonce>/ and imports them
// from that unique path. Edits to app.js, view.js, model.js, mpris.js, lrclib.js, lrc.js or
// stylesheet.css are therefore applied live, with no logout and no restart.
//
// Hot-swappable lyrics text: ~/.config/aura-widget/lyrics.txt (watched by app.js).
// Reload failures keep the previous working version running and are logged.

import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import St from 'gi://St';

const RUNTIME_FILES = ['app.js', 'view.js', 'model.js', 'mpris.js', 'lrclib.js', 'lrc.js'];
const WATCH_FILES = new Set([...RUNTIME_FILES, 'stylesheet.css']);
const RELOAD_DEBOUNCE_MS = 350;

function hotRoot() {
  return GLib.build_filenamev([GLib.get_user_cache_dir(), 'aura-widget', 'hot']);
}

function removeTree(file) {
  try {
    const e = file.enumerate_children('standard::name,standard::type',
      Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null);
    let info;
    while ((info = e.next_file(null))) {
      const child = e.get_child(info);
      if (info.get_file_type() === Gio.FileType.DIRECTORY) removeTree(child);
      else {
        try { child.delete(null); } catch (err) { /* ignore */ }
      }
    }
    e.close(null);
  } catch (err) {
    /* not a directory / already gone */
  }
  try { file.delete(null); } catch (err) { /* ignore */ }
}

export default class AuraWidgetHotLoader extends Extension {
  enable() {
    this._active = true;
    this._app = null;
    this._seq = 0;
    this._reloadId = 0;
    this._dirMonitor = null;
    this._dirMonitorId = 0;
    this._log = msg => {
      try {
        console.warn(`aura-widget: ${msg}`);
      } catch (e) {
        /* ignore */
      }
    };
    this._cssFile = Gio.File.new_for_path(GLib.build_filenamev([this.path, 'stylesheet.css']));

    // Watch the installed extension folder for live edits.
    try {
      this._dirMonitor = Gio.File.new_for_path(this.path)
        .monitor_directory(Gio.FileMonitorFlags.WATCH_MOVES, null);
      this._dirMonitorId = this._dirMonitor.connect('changed', (_mon, file, other) => {
        if (!this._active) return;
        const a = file ? file.get_basename() : '';
        const b = other ? other.get_basename() : '';
        if (!WATCH_FILES.has(a) && !WATCH_FILES.has(b)) return;
        if (this._reloadId) GLib.source_remove(this._reloadId);
        this._reloadId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, RELOAD_DEBOUNCE_MS, () => {
          this._reloadId = 0;
          this._reload().catch(e => this._log('reload failed: ' + (e?.message || e)));
          return GLib.SOURCE_REMOVE;
        });
      });
    } catch (e) {
      this._log('file monitor failed: ' + e);
    }

    return this._load().catch(e => {
      this._log('load failed: ' + (e?.message || e));
      throw e;
    });
  }

  disable() {
    this._active = false;
    this._seq++;
    if (this._reloadId) {
      GLib.source_remove(this._reloadId);
      this._reloadId = 0;
    }
    if (this._dirMonitor) {
      try {
        if (this._dirMonitorId) this._dirMonitor.disconnect(this._dirMonitorId);
        this._dirMonitor.cancel();
      } catch (e) {
        /* ignore */
      }
      this._dirMonitor = null;
      this._dirMonitorId = 0;
    }
    const app = this._app;
    this._app = null;
    if (app) {
      try {
        app.disable();
      } catch (e) {
        this._log('app disable failed: ' + e);
      }
    }
    this._pruneHot('');
  }

  async _importFresh() {
    const root = hotRoot();
    const nonce = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const dir = GLib.build_filenamev([root, nonce]);
    GLib.mkdir_with_parents(dir, 0o755);
    for (const name of RUNTIME_FILES) {
      const src = GLib.build_filenamev([this.path, name]);
      const dst = GLib.build_filenamev([dir, name]);
      let ok = false;
      let bytes = null;
      try {
        [ok, bytes] = GLib.file_get_contents(src);
      } catch (e) {
        ok = false;
      }
      if (!ok || !bytes) {
        removeTree(Gio.File.new_for_path(dir));
        throw new Error(`cannot read ${name}`);
      }
      if (!GLib.file_set_contents(dst, bytes)) {
        removeTree(Gio.File.new_for_path(dir));
        throw new Error(`cannot copy ${name}`);
      }
    }
    const entry = Gio.File.new_for_path(GLib.build_filenamev([dir, 'app.js']));
    try {
      const mod = await import(entry.get_uri());
      return { mod, name: nonce };
    } catch (e) {
      removeTree(Gio.File.new_for_path(dir));
      throw e;
    }
  }

  _pruneHot(keep = '') {
    const root = Gio.File.new_for_path(hotRoot());
    if (!root.query_exists(null)) return;
    try {
      const e = root.enumerate_children('standard::name,standard::type',
        Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null);
      let info;
      while ((info = e.next_file(null))) {
        if (info.get_name() !== keep) removeTree(e.get_child(info));
      }
      e.close(null);
    } catch (e) {
      /* ignore */
    }
  }

  _reloadStylesheet() {
    // GNOME Shell loaded stylesheet.css for the extension from this same path when the
    // extension was enabled; unload + load makes St re-read the edited file.
    try {
      const theme = St.ThemeContext.get_for_stage(global.stage).get_theme();
      theme.unload_stylesheet(this._cssFile);
      theme.load_stylesheet(this._cssFile);
    } catch (e) {
      this._log('stylesheet reload failed: ' + (e?.message || e));
    }
  }

  async _load() {
    const seq = ++this._seq;
    const { mod, name } = await this._importFresh();
    if (!this._active || seq !== this._seq) {
      this._pruneHot('');
      return;
    }
    const App = mod.default;
    const app = new App(this, this._log);
    await app.enable();
    if (!this._active || seq !== this._seq) {
      try { app.disable(); } catch (e) { /* ignore */ }
      this._pruneHot('');
      return;
    }
    this._app = app;
    this._pruneHot(name);
  }

  async _reload() {
    if (!this._active) return;
    const seq = ++this._seq;
    let fresh;
    try {
      fresh = await this._importFresh();
    } catch (e) {
      // Broken edit: keep the previous working version running.
      this._log('reload failed (old version kept): ' + (e?.message || e));
      return;
    }
    if (!this._active || seq !== this._seq) {
      this._pruneHot('');
      return;
    }
    this._reloadStylesheet();
    const oldApp = this._app;
    this._app = null;
    if (oldApp) {
      try {
        oldApp.disable();
      } catch (e) {
        this._log('old disable failed: ' + e);
      }
    }
    const app = new fresh.mod.default(this, this._log);
    try {
      await app.enable();
      if (!this._active || seq !== this._seq) {
        try { app.disable(); } catch (e) { /* ignore */ }
        this._pruneHot('');
        return;
      }
      this._app = app;
      this._pruneHot(fresh.name);
      this._log('hot reload ok');
    } catch (e) {
      this._log('reload enable failed: ' + (e?.message || e));
      if (oldApp && this._active) {
        try {
          await oldApp.enable();
          this._app = oldApp;
          this._log('rolled back to previous version');
        } catch (e2) {
          this._log('rollback failed: ' + (e2?.message || e2));
        }
      }
    }
  }
}
