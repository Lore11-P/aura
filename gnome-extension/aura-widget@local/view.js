// AURA Widget — native GNOME Shell view.
// A non-reactive actor tree added to Main.layoutManager's background group (the wallpaper
// layer): above the wallpaper (image or live video wallpaper), below every window, desktop
// icons and the top bar. The lyrics block is positioned freely: the centre of the visible
// text block is (position_x, position_y) as fractions of the monitor, clamped so the text
// stays on screen. Config changes (from ~/.config/aura-widget/config.json) apply live.

import Clutter from 'gi://Clutter';
import St from 'gi://St';
import Pango from 'gi://Pango';
import GLib from 'gi://GLib';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const DEFAULT_CFG = {
  clock: true,
  size: 1.0,
  max_width: 0.72,
  position_x: 0.5,
  position_y: 0.56,
};

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function clampCoord(v, fallback) {
  const n = Number(v);
  return Number.isFinite(n) ? clamp(n, 0, 1) : fallback;
}

export class AuraWidgetView {
  constructor({ log = () => {} } = {}) {
    this._log = log;
    this._entries = [];
    this._bgGroup = null;
    this._monitorsChangedId = 0;
    this._config = { ...DEFAULT_CFG };
    this._lyrics = null; // { prev, curMarkup, next } | null
    this._clock = null; // { time, date } | null
    this._logged = false;
  }

  mount(config) {
    this._config = { ...DEFAULT_CFG, ...(config || {}) };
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
    this._config = { ...DEFAULT_CFG, ...(config || {}) };
    const geometryChanged = old.size !== this._config.size || old.max_width !== this._config.max_width;
    if (geometryChanged) {
      this._logged = false;
      this._rebuild();
    } else {
      this._applyClock();
      this._applyLyrics();
    }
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
    this._logged = false;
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

    // Plain St.Widget container; its two children are positioned explicitly (no box layout
    // involved in placing them), so the lyrics block can be moved anywhere on the monitor.
    const root = new St.Widget({
      name: 'aura-widget',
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
      style_class: 'aura-widget-clock',
    });
    const timeLabel = new St.Label({ text: '', style_class: 'aura-widget-time', reactive: false });
    const dateLabel = new St.Label({ text: '', style_class: 'aura-widget-date', reactive: false });
    timeLabel.set_x_align(Clutter.ActorAlign.END);
    dateLabel.set_x_align(Clutter.ActorAlign.END);
    clockBox.add_child(timeLabel);
    clockBox.add_child(dateLabel);
    const clockPx = Math.round(Math.max(22, Math.min(h * 0.034, 44)) * scale);
    const datePx = Math.round(Math.max(11, Math.min(h * 0.0125, 15)) * scale);
    timeLabel.set_style(`font-size: ${clockPx}px; padding-bottom: 2px;`);
    dateLabel.set_style(`font-size: ${datePx}px;`);

    // ---- lyrics block
    const lyricsBox = new St.BoxLayout({
      orientation: Clutter.Orientation.VERTICAL,
      reactive: false,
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

    const maxW = Math.round(Math.min(w * clamp(Number(cfg.max_width) || 0.72, 0.2, 1), 1800));
    const sideW = Math.round(maxW * 0.86);
    lyricsBox.set_width(maxW);
    curLabel.set_width(maxW);
    prevLabel.set_width(sideW);
    nextLabel.set_width(sideW);

    const curPx = Math.round(Math.max(24, Math.min(h * 0.056, 96)) * scale);
    const sidePx = Math.round(Math.max(13, curPx * 0.42));
    // Padding (not margins) so St includes the spacing in the preferred height.
    const gap = Math.round(sidePx * 0.3);
    curLabel.set_style(`font-size: ${curPx}px; padding-top: ${gap}px; padding-bottom: ${gap}px;`);
    prevLabel.set_style(`font-size: ${sidePx}px;`);
    nextLabel.set_style(`font-size: ${sidePx}px;`);

    lyricsBox.add_child(prevLabel);
    lyricsBox.add_child(curLabel);
    lyricsBox.add_child(nextLabel);

    clockBox.visible = false;
    lyricsBox.visible = false;

    root.add_child(clockBox);
    root.add_child(lyricsBox);

    this._bgGroup.add_child(root);
    this._bgGroup.set_child_above_sibling(root, null);

    return {
      root, clockBox, timeLabel, dateLabel, lyricsBox, prevLabel, curLabel, nextLabel,
      w, h, maxW, sideW,
    };
  }

  /** Compute and apply positions of the clock and lyrics block for one monitor.
   *  Child sizes are never pinned with set_size(): the fixed layout allocates each box at
   *  its current preferred size, so the block grows/shrinks with wrapped lines and the
   *  clock resizes when its text changes (e.g. 24h -> 12h). */
  _layoutEntry(e) {
    const cfg = this._config;
    const { w, h, maxW, sideW } = e;
    const panelH = Main.layoutManager.panelBox ? Main.layoutManager.panelBox.height : 32;
    const padTop = Math.round(panelH + Math.max(14, h * 0.018));
    const padRight = Math.round(Math.max(28, w * 0.026));
    const margin = 16;

    try {
      if (e.clockBox.visible) {
        const [, cw] = e.clockBox.get_preferred_width(-1);
        const boxW = Math.max(1, Math.round(cw));
        const x = Math.max(8, Math.round(w - boxW - padRight));
        e.clockBox.set_position(x, padTop);
        e.clockBox.set_fixed_position_set(true);
      }
    } catch (err) {
      this._log('clock layout failed: ' + err);
    }

    try {
      if (e.lyricsBox.visible) {
        const [, bw] = e.lyricsBox.get_preferred_width(-1);
        const [, bh] = e.lyricsBox.get_preferred_height(bw);
        const boxH = Math.max(1, Math.round(bh));

        // Effective visible width: the text of each label (natural width, capped at its
        // line limit) — NOT the full wrapping box maxW, otherwise the block could only be
        // centred in the middle of the monitor even though the text itself is narrower.
        const visibleW = (label, limit) => {
          if (!label || !label.visible) return 0;
          try {
            const [, nat] = label.get_clutter_text().get_preferred_width(-1);
            return Number.isFinite(nat) && nat > 0 ? Math.min(nat, limit) : 0;
          } catch (err) {
            return 0;
          }
        };
        const effW = Math.max(1, visibleW(e.prevLabel, sideW), visibleW(e.curLabel, maxW), visibleW(e.nextLabel, sideW));

        const posX = clampCoord(cfg.position_x, 0.5);
        const posY = clampCoord(cfg.position_y, 0.56);
        const half = effW / 2;
        const loX = margin + half;
        const hiX = w - margin - half;
        const cx = loX <= hiX ? clamp(w * posX, loX, hiX) : w / 2;
        // Labels are centred inside the maxW-wide box, so the visible text is centred at cx.
        const x = Math.round(cx - maxW / 2);
        const minY = panelH + 8;
        const y = clamp(Math.round(h * posY - boxH / 2), minY, Math.max(minY, h - boxH - margin));
        e.lyricsBox.set_position(x, y);
        e.lyricsBox.set_fixed_position_set(true);
      }
    } catch (err) {
      this._log('lyrics layout failed: ' + err);
    }
  }

  _logLayout() {
    if (this._logged) return;
    this._logged = true;
    try {
      const fmt = actor => {
        const [x, y] = actor.get_transformed_position();
        const [aw, ah] = actor.get_transformed_size();
        if (![x, y, aw, ah].every(Number.isFinite)) return null;
        return `(${Math.round(x)},${Math.round(y)} ${Math.round(aw)}x${Math.round(ah)})`;
      };
      for (const e of this._entries) {
        const rootS = fmt(e.root);
        if (!rootS) continue; // stage not mapped yet (e.g. during startup/overview)
        const lyricsS = e.lyricsBox.visible ? (fmt(e.lyricsBox) || '(pending)') : '(off)';
        const clockS = e.clockBox.visible ? (fmt(e.clockBox) || '(pending)') : '(off)';
        this._log(`layout root=${rootS} lyricsBox=${lyricsS} clockBox=${clockS}`);
      }
    } catch (err) {
      this._log('layout log failed: ' + err);
    }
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
      this._layoutEntry(e);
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
      } else {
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
      this._layoutEntry(e);
    }
    if (v && v.curMarkup && !this._logged) {
      // Let the stage allocate once, then dump the geometry to the journal (one-shot).
      GLib.idle_add(GLib.PRIORITY_LOW, () => {
        this._logLayout();
        return GLib.SOURCE_REMOVE;
      });
    }
  }
}
