// AURA Widget — native GNOME Shell view.
// A non-reactive actor tree added to Main.layoutManager's background group (the wallpaper
// layer): above the wallpaper, below every window, desktop icons and the top bar.

import Clutter from 'gi://Clutter';
import St from 'gi://St';
import Pango from 'gi://Pango';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';


export class AuraWidgetView {
  constructor({ log = () => {} } = {}) {
    this._log = log;
    this._entries = [];
    this._bgGroup = null;
    this._monitorsChangedId = 0;
    this._config = { clock: true, size: 1.0, max_width: 0.72 };
    this._lyrics = null; // { prev, curMarkup, next } | null
    this._clock = null; // { time, date } | null
  }

  mount(config) {
    this._config = { ...this._config, ...(config || {}) };
    this._bgGroup = Main.layoutManager._backgroundGroup || null;
    if (!this._bgGroup) {
      this._log('background group not available; widget not shown');
      return;
    }
    this._rebuild();
    this._monitorsChangedId = Main.layoutManager.connect('monitors-changed', () => {
      try {
        this._rebuild();
      } catch (e) {
        this._log('rebuild failed: ' + e);
      }
    });
  }

  unmount() {
    if (this._monitorsChangedId) {
      try {
        Main.layoutManager.disconnect(this._monitorsChangedId);
      } catch (e) {
        /* already disconnected */
      }
      this._monitorsChangedId = 0;
    }
    this._destroyEntries();
    this._bgGroup = null;
  }

  setConfig(config) {
    const old = this._config;
    this._config = { ...old, ...(config || {}) };
    if (old.size !== this._config.size || old.max_width !== this._config.max_width) {
      this._rebuild();
    }
    this._applyClock();
  }

  setLyrics(view) {
    this._lyrics = view && (view.curMarkup || view.next || view.prev) ? view : null;
    this._applyLyrics();
  }

  setClock(clock) {
    this._clock = clock;
    this._applyClock();
  }

  /** Keep the widget above the wallpaper actors (they get re-created when the wallpaper changes). */
  raise() {
    if (!this._bgGroup) return;
    for (const e of this._entries) {
      try {
        if (e.root.get_parent() === this._bgGroup && this._bgGroup.get_last_child() !== e.root)
          this._bgGroup.set_child_above_sibling(e.root, null);
      } catch (err) {
        /* ignore */
      }
    }
  }

  // ------------------------------------------------------------------ internals

  _destroyEntries() {
    for (const e of this._entries) {
      try {
        if (e.root.get_parent()) e.root.get_parent().remove_child(e.root);
        e.root.destroy();
      } catch (err) {
        /* already gone */
      }
    }
    this._entries = [];
  }

  _rebuild() {
    this._destroyEntries();
    if (!this._bgGroup) return;
    const monitors = Main.layoutManager.monitors || [];
    for (const mon of monitors) {
      try {
        const entry = this._buildMonitor(mon);
        if (entry) this._entries.push(entry);
      } catch (e) {
        this._log('monitor build failed: ' + e);
      }
    }
    this._applyClock();
    this._applyLyrics();
  }

  _buildMonitor(mon) {
    const cfg = this._config;
    const scale = Number(cfg.size) > 0 ? Number(cfg.size) : 1;
    const w = mon.width;
    const h = mon.height;

    const root = new St.BoxLayout({
      name: 'aura-widget',
      orientation: Clutter.Orientation.VERTICAL,
      reactive: false,
      can_focus: false,
      style_class: 'aura-widget-root',
    });
    root.set_position(mon.x, mon.y);
    root.set_size(w, h);

    // ---- clock (top-right, below the GNOME top bar)
    const clockBox = new St.BoxLayout({
      orientation: Clutter.Orientation.VERTICAL,
      reactive: false,
      x_align: Clutter.ActorAlign.END,
      style_class: 'aura-widget-clock',
    });
    const timeLabel = new St.Label({ text: '', style_class: 'aura-widget-time', reactive: false });
    const dateLabel = new St.Label({ text: '', style_class: 'aura-widget-date', reactive: false });
    timeLabel.set_x_align(Clutter.ActorAlign.END);
    dateLabel.set_x_align(Clutter.ActorAlign.END);
    clockBox.add_child(timeLabel);
    clockBox.add_child(dateLabel);
    const panelH = Main.layoutManager.panelBox ? Main.layoutManager.panelBox.height : 32;
    clockBox.set_margin_top(Math.round(panelH + Math.max(16, h * 0.02)));
    clockBox.set_margin_right(Math.round(Math.max(24, w * 0.03)));
    timeLabel.set_style(`font-size: ${Math.round(Math.max(22, Math.min(h * 0.03, 40)) * scale)}px;`);
    dateLabel.set_style(`font-size: ${Math.round(Math.max(11, Math.min(h * 0.012, 15)) * scale)}px;`);

    // ---- lyrics block (horizontal center, vertically centered in the space below the clock)
    const lyricsBox = new St.BoxLayout({
      orientation: Clutter.Orientation.VERTICAL,
      reactive: false,
      x_align: Clutter.ActorAlign.CENTER,
      style_class: 'aura-widget-lyrics',
    });
    const prevLabel = new St.Label({ text: '', style_class: 'aura-widget-prev', reactive: false });
    const curLabel = new St.Label({ text: '', style_class: 'aura-widget-cur', reactive: false });
    const nextLabel = new St.Label({ text: '', style_class: 'aura-widget-next', reactive: false });

    const curText = curLabel.get_clutter_text();
    curText.set_line_wrap(true);
    curText.set_line_wrap_mode(Pango.WrapMode.WORD_CHAR);
    curText.set_line_alignment(Pango.Alignment.CENTER);
    curText.set_ellipsize(Pango.EllipsizeMode.NONE);
    for (const lbl of [prevLabel, nextLabel]) {
      const t = lbl.get_clutter_text();
      t.set_line_wrap(false);
      t.set_line_alignment(Pango.Alignment.CENTER);
      t.set_ellipsize(Pango.EllipsizeMode.END);
    }

    for (const lbl of [prevLabel, curLabel, nextLabel]) lbl.set_x_align(Clutter.ActorAlign.CENTER);
    const maxW = Math.round(Math.min(w * (Number(cfg.max_width) > 0 ? Number(cfg.max_width) : 0.72), 1560));
    const sideW = Math.round(maxW * 0.86);
    curLabel.set_width(maxW);
    prevLabel.set_width(sideW);
    nextLabel.set_width(sideW);

    const curPx = Math.round(Math.max(26, Math.min(h * 0.056, 96)) * scale);
    const sidePx = Math.round(Math.max(13, curPx * 0.42));
    curLabel.set_style(`font-size: ${curPx}px;`);
    prevLabel.set_style(`font-size: ${sidePx}px;`);
    nextLabel.set_style(`font-size: ${sidePx}px;`);
    prevLabel.set_margin_bottom(Math.round(sidePx * 0.3));
    curLabel.set_margin_bottom(Math.round(sidePx * 0.35));
    nextLabel.set_margin_top(Math.round(sidePx * 0.2));

    lyricsBox.add_child(prevLabel);
    lyricsBox.add_child(curLabel);
    lyricsBox.add_child(nextLabel);

    const topSpacer = new St.Widget({ y_expand: true, reactive: false });
    const bottomSpacer = new St.Widget({ y_expand: true, reactive: false });

    root.add_child(clockBox);
    root.add_child(topSpacer);
    root.add_child(lyricsBox);
    root.add_child(bottomSpacer);

    this._bgGroup.add_child(root);
    this._bgGroup.set_child_above_sibling(root, null);

    return { root, clockBox, timeLabel, dateLabel, lyricsBox, prevLabel, curLabel, nextLabel };
  }

  _applyClock() {
    const clock = this._clock;
    const show = !!clock && this._config.clock !== false;
    for (const e of this._entries) {
      e.clockBox.visible = show;
      if (show) {
        e.timeLabel.set_text(clock.time);
        e.dateLabel.set_text(clock.date);
      }
    }
  }

  _applyLyrics() {
    const v = this._lyrics;
    for (const e of this._entries) {
      if (!v) {
        e.lyricsBox.visible = false;
        e.prevLabel.visible = false;
        e.curLabel.visible = false;
        e.nextLabel.visible = false;
        continue;
      }
      e.lyricsBox.visible = true;
      if (v.prev) {
        e.prevLabel.set_text(v.prev);
        e.prevLabel.visible = true;
      } else {
        e.prevLabel.visible = false;
      }
      if (v.curMarkup) {
        e.curLabel.get_clutter_text().set_markup(v.curMarkup);
        e.curLabel.visible = true;
      } else {
        e.curLabel.visible = false;
      }
      if (v.next) {
        e.nextLabel.set_text(v.next);
        e.nextLabel.visible = true;
      } else {
        e.nextLabel.visible = false;
      }
    }
  }
}
