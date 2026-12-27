#!/usr/bin/env -S gjs -m
// AURA Widget Mover — mini app to place the native lyrics widget anywhere on the screen.
//
// It edits ~/.config/aura-widget/config.json (position_x / position_y = centre of the lyrics
// block as fractions of the monitor, plus size, max line width and clock). The GNOME Shell
// extension watches that file and moves the widget live.
//
// Usage:
//   aura-widget-mover              open the mini app (drag the lines in the preview)
//   aura-widget-mover --set X Y    set the position non-interactively (fractions 0..1)
//   aura-widget-mover --print      print the current config

import Gtk from 'gi://Gtk?version=4.0';
import Adw from 'gi://Adw?version=1';
import Gdk from 'gi://Gdk?version=4.0';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Pango from 'gi://Pango';
import PangoCairo from 'gi://PangoCairo';

const DEFAULTS = {
  clock: true,
  clock_24h: true,
  offset_ms: 0,
  size: 1.0,
  max_width: 0.72,
  position_x: 0.5,
  position_y: 0.56,
};

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

function configPath() {
  return GLib.build_filenamev([GLib.get_user_config_dir(), 'aura-widget', 'config.json']);
}

/** Raw config merged over defaults (used by --set so unrelated keys are preserved verbatim). */
function readConfig() {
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

/** Sanitised config for the mini app (ranges match the sliders and the extension). */
function sanitizeConfig(raw) {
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

function loadConfig() {
  return sanitizeConfig(readConfig());
}

function saveConfig(cfg) {
  try {
    const path = configPath();
    GLib.mkdir_with_parents(GLib.path_get_dirname(path), 0o755);
    GLib.file_set_contents(path, JSON.stringify(cfg, null, 2) + '\n');
  } catch (e) {
    printerr(`aura-widget-mover: could not save config: ${e.message}`);
  }
}

// ------------------------------------------------------------------ CLI
const argv = ARGV;
const usage = () => printerr('usage: aura-widget-mover [--set X Y | --print]   (X Y fractions 0..1)');
const parseCoord = (s) => (typeof s === 'string' && s.trim() !== '' ? Number(s) : NaN);
if (argv[0] === '--set') {
  const x = parseCoord(argv[1]);
  const y = parseCoord(argv[2]);
  if (argv.length !== 3 || !Number.isFinite(x) || !Number.isFinite(y)) {
    usage();
    imports.system.exit(2);
  }
  const cfg = readConfig();
  cfg.position_x = clamp(x, 0, 1);
  cfg.position_y = clamp(y, 0, 1);
  saveConfig(cfg);
  print(`position_x=${cfg.position_x} position_y=${cfg.position_y}`);
  imports.system.exit(0);
}
if (argv[0] === '--print') {
  if (argv.length !== 1) {
    usage();
    imports.system.exit(2);
  }
  print(JSON.stringify(loadConfig(), null, 2));
  imports.system.exit(0);
}
if (argv.length > 0) {
  usage();
  imports.system.exit(2);
}

// ------------------------------------------------------------------ preview drawing
const SAMPLE = {
  prev: 'So give me Novacaine',
  curMarkup: '<span foreground="#fff7ec">Out of body</span> <span foreground="#fff7ec" alpha="42%">and out of mind</span>',
  next: 'Kiss the demons out of my dreams',
};

function makeLayout(cr, text, family, weight, px, widthPx = -1, markup = false, align = Pango.Alignment.CENTER, wrap = false) {
  const layout = PangoCairo.create_layout(cr);
  const desc = new Pango.FontDescription();
  desc.set_family(family);
  desc.set_weight(weight);
  desc.set_absolute_size(px * Pango.SCALE);
  layout.set_font_description(desc);
  if (markup) layout.set_markup(text, -1);
  else layout.set_text(text, -1);
  if (widthPx > 0) layout.set_width(Math.round(widthPx * Pango.SCALE));
  layout.set_alignment(align);
  layout.set_wrap(wrap ? Pango.WrapMode.WORD_CHAR : Pango.WrapMode.WORD);
  return layout;
}

function roundRect(cr, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  cr.newSubPath();
  cr.arc(x + w - rr, y + rr, rr, -Math.PI / 2, 0);
  cr.arc(x + w - rr, y + h - rr, rr, 0, Math.PI / 2);
  cr.arc(x + rr, y + h - rr, rr, Math.PI / 2, Math.PI);
  cr.arc(x + rr, y + rr, rr, Math.PI, Math.PI * 1.5);
  cr.closePath();
}

function drawText(cr, layout, x, y, alpha = 1) {
  // soft shadow for legibility + text on top
  cr.save();
  cr.setSourceRGBA(0, 0, 0, 0.5 * alpha);
  cr.moveTo(x, y + 1.5);
  PangoCairo.show_layout(cr, layout);
  cr.restore();
  cr.save();
  cr.setSourceRGBA(1, 1, 1, alpha);
  cr.moveTo(x, y);
  PangoCairo.show_layout(cr, layout);
  cr.restore();
}

let lastGeo = null; // geometry of the last drawn preview (screen rect, block rect, panel)

/** Natural (unwrapped) pixel width of a single line of text. */
function naturalWidth(cr, text, family, weight, px, markup = false) {
  const l = makeLayout(cr, text, family, weight, px, -1, markup, Pango.Alignment.LEFT, false);
  return l.get_pixel_size()[0];
}

function computeGeo(aw, ah, cfg) {
  const margin = 6;
  let W = Math.min(aw - margin * 2, ((ah - margin * 2) * 16) / 9);
  W = Math.max(120, W);
  let H = (W * 9) / 16;
  if (H > ah - margin * 2) {
    H = ah - margin * 2;
    W = (H * 16) / 9;
  }
  const ox = (aw - W) / 2;
  const oy = (ah - H) / 2;
  const panelPx = H * 0.045;
  const sizeK = clamp(cfg.size, 0.4, 2.0);
  const curPx = Math.max(13, Math.min(H * 0.056, 96) * sizeK);
  const sidePx = Math.max(8, curPx * 0.42);
  const maxW = Math.max(60, W * clamp(cfg.max_width, 0.2, 1) * 0.98);
  const sideW = maxW * 0.86;
  return { aw, ah, ox, oy, W, H, panelPx, curPx, sidePx, maxW, sideW };
}

function onDraw(area, cr, aw, ah) {
  const cfg = appState.cfg;
  const geo = computeGeo(aw, ah, cfg);
  lastGeo = geo;
  const { ox, oy, W, H, panelPx, curPx, sidePx, maxW, sideW } = geo;

  // ---- screen (rounded, clipped)
  cr.save();
  roundRect(cr, ox, oy, W, H, 14);
  cr.clip();

  // wallpaper-like backdrop: deep ink + two soft colour glows
  cr.setSourceRGB(0.055, 0.07, 0.11);
  cr.paint();
  for (const [gx, gy, gr, col] of [
    [0.18, 0.2, 0.65, [0.94, 0.64, 0.37, 0.16]],
    [0.82, 0.72, 0.7, [0.49, 0.36, 1.0, 0.18]],
    [0.55, 0.1, 0.45, [0.9, 0.3, 0.45, 0.08]],
  ]) {
    const cx = ox + W * gx;
    const cy = oy + H * gy;
    const rad = H * gr;
    for (let i = 6; i >= 1; i--) {
      cr.setSourceRGBA(col[0], col[1], col[2], col[3] * (0.22 * (1 - (i - 1) / 6)));
      cr.arc(cx, cy, rad * (i / 6), 0, Math.PI * 2);
      cr.fill();
    }
  }

  // top bar strip
  cr.setSourceRGBA(0.03, 0.035, 0.055, 0.86);
  cr.rectangle(ox, oy, W, panelPx);
  cr.fill();
  {
    const l = makeLayout(cr, '18:37', 'Inter', Pango.Weight.MEDIUM, Math.max(8, panelPx * 0.52));
    const [tw, th] = l.get_pixel_size();
    drawText(cr, l, ox + W / 2 - tw / 2, oy + (panelPx - th) / 2, 0.85);
  }

  // dock strip (left)
  {
    const dw = W * 0.032;
    const dgap = dw * 0.35;
    const total = 6 * dw + 5 * dgap;
    const dx = ox + W * 0.012;
    const dy = oy + (H - total) / 2;
    cr.setSourceRGBA(0.03, 0.035, 0.055, 0.78);
    roundRect(cr, dx, dy - dgap, dw + 2 * dgap, total + 2 * dgap, dw * 0.45);
    cr.fill();
    for (let i = 0; i < 6; i++) {
      cr.setSourceRGBA(0.93, 0.64, 0.37, i === 2 ? 0.95 : 0.35);
      roundRect(cr, dx + dgap, dy + i * (dw + dgap), dw, dw, dw * 0.3);
      cr.fill();
    }
  }

  // clock preview (top-right, below the top bar)
  if (cfg.clock !== false) {
    const padTop = panelPx + Math.max(4, H * 0.018);
    const padRight = Math.max(8, W * 0.026);
    const cPx = Math.max(9, Math.min(H * 0.034, 44) * (cfg.size || 1));
    const dPx = Math.max(6, Math.min(H * 0.0125, 15) * (cfg.size || 1));
    const tl = makeLayout(cr, '18:37', 'Outfit', Pango.Weight.SEMIBOLD, cPx, -1, false, Pango.Alignment.RIGHT);
    const dl = makeLayout(cr, 'SUN, DEC 27', 'Inter', Pango.Weight.MEDIUM, dPx, -1, false, Pango.Alignment.RIGHT);
    const [tw, th] = tl.get_pixel_size();
    const [dw2, dh2] = dl.get_pixel_size();
    drawText(cr, tl, ox + W - padRight - tw, oy + padTop, 0.96);
    drawText(cr, dl, ox + W - padRight - dw2, oy + padTop + th + 1, 0.82);
  }

  // lyrics block (same three lines, spacing and clamping rule as the extension)
  const prevL = makeLayout(cr, SAMPLE.prev, 'Outfit', Pango.Weight.MEDIUM, sidePx, sideW);
  const curL = makeLayout(cr, SAMPLE.curMarkup, 'Outfit', Pango.Weight.SEMIBOLD, curPx, maxW, true, Pango.Alignment.CENTER, true);
  const nextL = makeLayout(cr, SAMPLE.next, 'Outfit', Pango.Weight.MEDIUM, sidePx, sideW);
  const [, ph] = prevL.get_pixel_size();
  const [, ch] = curL.get_pixel_size();
  const [, nh] = nextL.get_pixel_size();
  const gap = Math.round(sidePx * 0.3);
  const gap1 = gap;
  const gap2 = gap;
  const blockH = ph + gap1 + ch + gap2 + nh;

  // Effective visible width (mirrors view.js): natural text width capped at its line limit.
  const prevNat = naturalWidth(cr, SAMPLE.prev, 'Outfit', Pango.Weight.MEDIUM, sidePx);
  const curNat = naturalWidth(cr, SAMPLE.curMarkup, 'Outfit', Pango.Weight.SEMIBOLD, curPx, true);
  const nextNat = naturalWidth(cr, SAMPLE.next, 'Outfit', Pango.Weight.MEDIUM, sidePx);
  const effW = Math.max(1, Math.min(prevNat, sideW), Math.min(curNat, maxW), Math.min(nextNat, sideW));
  const blockW = effW;

  geo.blockW = blockW;
  geo.blockH = blockH;
  geo.effW = effW;

  const posX = clamp(Number.isFinite(Number(cfg.position_x)) ? Number(cfg.position_x) : 0.5, 0, 1);
  const posY = clamp(Number.isFinite(Number(cfg.position_y)) ? Number(cfg.position_y) : 0.56, 0, 1);
  // Clamp inside the screen (same rule as the extension: 16 px margin, below the top bar).
  // Positions are the centre of the visible text block, not of the full wrapping box.
  const k = H / 1080;
  const marginPx = Math.max(8, 16 * k);
  const half = effW / 2;
  const loX = ox + marginPx + half;
  const hiX = ox + W - marginPx - half;
  const cx = loX <= hiX ? clamp(ox + W * posX, loX, hiX) : ox + W / 2;
  const mTop = panelPx + Math.max(4, 8 * k) + blockH / 2;
  const mBot = Math.max(8, 16 * k) + blockH / 2;
  const cy = clamp(oy + H * posY, oy + mTop, oy + H - mBot);
  geo.cx = cx;
  geo.cy = cy;

  // text is centred in the maxW-wide box (as in the extension), whose centre is (cx, cy)
  const boxLeft = cx - maxW / 2;
  let y = cy - blockH / 2;
  drawText(cr, prevL, boxLeft + (maxW - sideW) / 2, y, 0.62);
  y += ph + gap1;
  drawText(cr, curL, boxLeft, y, 1);
  y += ch + gap2;
  drawText(cr, nextL, boxLeft + (maxW - sideW) / 2, y, 0.46);

  cr.restore(); // end screen clip

  // screen border
  cr.save();
  cr.setSourceRGBA(0.93, 0.94, 0.96, 0.16);
  cr.setLineWidth(1);
  roundRect(cr, ox + 0.5, oy + 0.5, W - 1, H - 1, 14);
  cr.stroke();
  cr.restore();

  // selection outline + corner handles around the lyrics block
  const hovered = appState.hover || appState.dragging;
  const pad = 6;
  cr.save();
  cr.setSourceRGBA(0.94, 0.64, 0.37, hovered ? 0.95 : 0.55);
  cr.setLineWidth(hovered ? 1.5 : 1);
  cr.setDash([4, 3], 0);
  roundRect(cr, cx - blockW / 2 - pad, cy - blockH / 2 - pad, blockW + pad * 2, blockH + pad * 2, 8);
  cr.stroke();
  cr.setDash([], 0);
  for (const [hx, hy] of [
    [cx - blockW / 2 - pad, cy - blockH / 2 - pad],
    [cx + blockW / 2 + pad, cy - blockH / 2 - pad],
    [cx - blockW / 2 - pad, cy + blockH / 2 + pad],
    [cx + blockW / 2 + pad, cy + blockH / 2 + pad],
  ]) {
    cr.setSourceRGBA(0.94, 0.64, 0.37, hovered ? 1 : 0.8);
    cr.arc(hx, hy, 2.6, 0, Math.PI * 2);
    cr.fill();
  }
  cr.restore();
}

// ------------------------------------------------------------------ app state + config writes
const appState = {
  cfg: loadConfig(),
  hover: false,
  dragging: false,
  saveId: 0,
  widgets: {},
};

function scheduleSave(immediate = false) {
  if (appState.saveId) {
    GLib.source_remove(appState.saveId);
    appState.saveId = 0;
  }
  const doSave = () => {
    appState.saveId = 0;
    saveConfig(appState.cfg);
    return GLib.SOURCE_REMOVE;
  };
  if (immediate) doSave();
  else appState.saveId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 70, doSave);
}

function updateLabels() {
  const w = appState.widgets;
  if (w.pos) w.pos.set_label(`Posizione  ${Math.round(appState.cfg.position_x * 100)}%  ·  ${Math.round(appState.cfg.position_y * 100)}%`);
  if (w.sizeVal) w.sizeVal.set_label(`${Math.round(appState.cfg.size * 100)}%`);
  if (w.widthVal) w.widthVal.set_label(`${Math.round(appState.cfg.max_width * 100)}%`);
  if (w.clock && w.clock.get_active() !== !!appState.cfg.clock) w.clock.set_active(!!appState.cfg.clock);
  if (w.sizeScale && Math.abs(w.sizeScale.get_value() - appState.cfg.size) > 0.001) w.sizeScale.set_value(appState.cfg.size);
  if (w.widthScale && Math.abs(w.widthScale.get_value() - appState.cfg.max_width) > 0.001) w.widthScale.set_value(appState.cfg.max_width);
  if (w.preview) w.preview.queue_draw();
}

/** Clamp a block-centre position (preview px) inside the preview screen; returns fractions. */
function centerToFractions(px, py) {
  const g = lastGeo;
  if (!g) return { x: appState.cfg.position_x, y: appState.cfg.position_y };
  const k = g.H / 1080;
  const marginPx = Math.max(8, 16 * k);
  const effW = g.effW || g.blockW || 60;
  const half = effW / 2;
  const loX = g.ox + marginPx + half;
  const hiX = g.ox + g.W - marginPx - half;
  const x = loX <= hiX ? clamp(px, loX, hiX) : g.ox + g.W / 2;
  const mTop = g.panelPx + Math.max(4, 8 * k) + g.blockH / 2;
  const mBot = Math.max(8, 16 * k) + g.blockH / 2;
  const loY = g.oy + mTop;
  const hiY = g.oy + g.H - mBot;
  const y = loY <= hiY ? clamp(py, loY, hiY) : g.oy + g.H / 2;
  return {
    x: clamp((x - g.ox) / g.W, 0, 1),
    y: clamp((y - g.oy) / g.H, 0, 1),
  };
}

function setPosition(x, y, immediate = false) {
  const f = centerToFractions(x, y);
  appState.cfg.position_x = Math.round(f.x * 1000) / 1000;
  appState.cfg.position_y = Math.round(f.y * 1000) / 1000;
  updateLabels();
  scheduleSave(immediate);
}

function moveBy(dx, dy) {
  const g = lastGeo;
  const x = g ? g.cx + dx : appState.cfg.position_x + dx;
  const y = g ? g.cy + dy : appState.cfg.position_y + dy;
  setPosition(x, y);
}

// ------------------------------------------------------------------ GTK app
const CSS = `
.popup-title { font-weight: 600; }
.controls { padding: 12px 14px; border-radius: 12px; }
.preset { padding: 5px 8px; font-size: 12.5px; border-radius: 8px; }
.pos-label { font-feature-settings: "tnum"; }
.footer-hint { font-size: 12px; opacity: 0.55; }
`;

// Single-instance app: launching it again presents the existing window instead of
// opening a second one that could overwrite the config with a stale copy.
const app = new Adw.Application({
  application_id: 'io.github.aura.WidgetMover',
});

let mainWin = null;

app.connect('startup', () => {
  Adw.StyleManager.get_default().set_color_scheme(Adw.ColorScheme.PREFER_DARK);
  const provider = new Gtk.CssProvider();
  provider.load_from_string(CSS);
  Gtk.StyleContext.add_provider_for_display(Gdk.Display.get_default(), provider, Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION);
});

app.connect('activate', () => {
  if (mainWin) {
    mainWin.present();
    return;
  }
  appState.cfg = loadConfig();
  appState.hover = false;
  appState.dragging = false;
  appState.widgets = {};

  const win = new Adw.ApplicationWindow({
    application: app,
    title: 'Sposta il widget dei testi',
    default_width: 560,
    default_height: 680,
  });

  const header = new Adw.HeaderBar();
  header.set_title_widget(new Adw.WindowTitle({ title: 'Sposta il widget dei testi', subtitle: 'AURA · testi nativi sul desktop' }));

  const toolbar = new Adw.ToolbarView();
  toolbar.add_top_bar(header);

  const content = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 12 });
  content.set_margin_top(14);
  content.set_margin_bottom(16);
  content.set_margin_start(18);
  content.set_margin_end(18);

  // ---- preview
  const area = new Gtk.DrawingArea();
  area.set_hexpand(true);
  area.set_vexpand(true);
  area.set_size_request(480, 290);
  area.set_focusable(true);
  area.set_cursor_from_name('default');
  area.set_draw_func(onDraw);
  appState.widgets.preview = area;
  content.append(area);

  // ---- position readout + reset
  const posRow = new Gtk.Box({ orientation: Gtk.Orientation.HORIZONTAL, spacing: 8 });
  const posLabel = new Gtk.Label({ label: '' });
  posLabel.add_css_class('pos-label');
  posLabel.add_css_class('caption');
  posLabel.set_hexpand(true);
  posLabel.set_xalign(0);
  appState.widgets.pos = posLabel;
  const resetBtn = new Gtk.Button({ label: 'Reimposta' });
  resetBtn.add_css_class('flat');
  resetBtn.add_css_class('preset');
  resetBtn.connect('clicked', () => {
    appState.cfg.position_x = DEFAULTS.position_x;
    appState.cfg.position_y = DEFAULTS.position_y;
    updateLabels();
    scheduleSave(true);
  });
  posRow.append(posLabel);
  posRow.append(resetBtn);
  content.append(posRow);

  // ---- 3x3 preset grid
  const grid = new Gtk.Grid({ column_homogeneous: true, row_homogeneous: true, column_spacing: 6, row_spacing: 6 });
  const presets = [
    ['In alto a sinistra', 0.18, 0.2], ['In alto al centro', 0.5, 0.2], ['In alto a destra', 0.82, 0.2],
    ['Al centro a sinistra', 0.18, 0.5], ['Al centro', 0.5, 0.5], ['Al centro a destra', 0.82, 0.5],
    ['In basso a sinistra', 0.18, 0.8], ['In basso al centro', 0.5, 0.8], ['In basso a destra', 0.82, 0.8],
  ];
  presets.forEach(([label, fx, fy], i) => {
    const b = new Gtk.Button({ label });
    b.add_css_class('flat');
    b.add_css_class('preset');
    b.set_hexpand(true);
    b.connect('clicked', () => {
      appState.cfg.position_x = fx;
      appState.cfg.position_y = fy;
      updateLabels();
      scheduleSave(true);
    });
    grid.attach(b, i % 3, Math.floor(i / 3), 1, 1);
  });
  content.append(grid);

  // ---- controls card
  const controls = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 10 });
  controls.add_css_class('card');
  controls.add_css_class('controls');

  const row = (labelText, widget, valueWidget = null) => {
    const r = new Gtk.Box({ orientation: Gtk.Orientation.HORIZONTAL, spacing: 10 });
    const l = new Gtk.Label({ label: labelText });
    l.set_xalign(0);
    l.set_size_request(118, -1);
    r.append(l);
    widget.set_hexpand(true);
    r.append(widget);
    if (valueWidget) {
      valueWidget.set_size_request(46, -1);
      valueWidget.set_xalign(1);
      valueWidget.add_css_class('caption');
      r.append(valueWidget);
    }
    return r;
  };

  // text size
  const sizeScale = new Gtk.Scale({
    orientation: Gtk.Orientation.HORIZONTAL,
    adjustment: new Gtk.Adjustment({ lower: 0.5, upper: 1.8, step_increment: 0.05, page_increment: 0.1, value: appState.cfg.size }),
    draw_value: false,
  });
  const sizeVal = new Gtk.Label({ label: '' });
  sizeScale.connect('value-changed', () => {
    appState.cfg.size = Math.round(sizeScale.get_value() * 20) / 20;
    updateLabels();
    scheduleSave();
  });
  appState.widgets.sizeScale = sizeScale;
  appState.widgets.sizeVal = sizeVal;
  controls.append(row('Dimensione testo', sizeScale, sizeVal));

  // max line width
  const widthScale = new Gtk.Scale({
    orientation: Gtk.Orientation.HORIZONTAL,
    adjustment: new Gtk.Adjustment({ lower: 0.2, upper: 1.0, step_increment: 0.01, page_increment: 0.05, value: appState.cfg.max_width }),
    draw_value: false,
    digits: 2,
  });
  const widthVal = new Gtk.Label({ label: '' });
  widthScale.connect('value-changed', () => {
    appState.cfg.max_width = Math.round(widthScale.get_value() * 100) / 100;
    updateLabels();
    scheduleSave();
  });
  appState.widgets.widthScale = widthScale;
  appState.widgets.widthVal = widthVal;
  controls.append(row('Larghezza riga', widthScale, widthVal));

  // clock
  const clockRow = new Gtk.Box({ orientation: Gtk.Orientation.HORIZONTAL, spacing: 10 });
  const clockLabel = new Gtk.Label({ label: 'Orologio' });
  clockLabel.set_xalign(0);
  clockLabel.set_hexpand(true);
  const clockSwitch = new Gtk.Switch({ active: !!appState.cfg.clock, valign: Gtk.Align.CENTER });
  clockSwitch.connect('notify::active', () => {
    appState.cfg.clock = clockSwitch.get_active();
    updateLabels();
    scheduleSave();
  });
  appState.widgets.clock = clockSwitch;
  clockRow.append(clockLabel);
  clockRow.append(clockSwitch);
  controls.append(clockRow);

  content.append(controls);

  // ---- footer hint
  const hint = new Gtk.Label({ label: "Trascina le righe in qualsiasi punto dell'anteprima  ·  frecce per spostare (Maiusc = più veloce)  ·  modifiche applicate in tempo reale" });
  hint.add_css_class('footer-hint');
  hint.set_wrap(true);
  hint.set_justify(Gtk.Justification.CENTER);
  content.append(hint);

  toolbar.set_content(content);
  win.set_content(toolbar);

  // ---- interaction: drag the block
  let dragInfo = null;
  const drag = new Gtk.GestureDrag();
  drag.connect('drag-begin', (g, sx, sy) => {
    area.grab_focus();
    const geo = lastGeo;
    if (!geo) return;
    appState.dragging = true;
    const inside = Math.abs(sx - geo.cx) <= geo.blockW / 2 + 14 && Math.abs(sy - geo.cy) <= geo.blockH / 2 + 14;
    dragInfo = { sx, sy, offX: inside ? geo.cx - sx : 0, offY: inside ? geo.cy - sy : 0 };
    area.set_cursor_from_name('grabbing');
    if (!inside) setPosition(sx, sy);
  });
  drag.connect('drag-update', (g, dx, dy) => {
    if (!dragInfo) return;
    setPosition(dragInfo.sx + dx + dragInfo.offX, dragInfo.sy + dy + dragInfo.offY);
  });
  drag.connect('drag-end', () => {
    dragInfo = null;
    appState.dragging = false;
    area.set_cursor_from_name(appState.hover ? 'grab' : 'default');
    area.queue_draw();
    scheduleSave(true);
  });
  area.add_controller(drag);

  // ---- interaction: hover
  const motion = new Gtk.EventControllerMotion();
  motion.connect('motion', (ctl, x, y) => {
    const geo = lastGeo;
    if (!geo || appState.dragging) return;
    const over = Math.abs(x - geo.cx) <= geo.blockW / 2 + 14 && Math.abs(y - geo.cy) <= geo.blockH / 2 + 14;
    if (over !== appState.hover) {
      appState.hover = over;
      area.set_cursor_from_name(over ? 'grab' : 'default');
      area.queue_draw();
    }
  });
  motion.connect('leave', () => {
    if (appState.hover) {
      appState.hover = false;
      if (!appState.dragging) area.set_cursor_from_name('default');
      area.queue_draw();
    }
  });
  area.add_controller(motion);

  // ---- interaction: arrow keys nudge (1% steps, Shift = 4%)
  const keys = new Gtk.EventControllerKey();
  keys.connect('key-pressed', (ctl, keyval, keycode, state) => {
    const step = state & Gdk.ModifierType.SHIFT_MASK ? 0.04 : 0.01;
    let ax = 0;
    let ay = 0;
    if (keyval === Gdk.KEY_Left) ax = -step;
    else if (keyval === Gdk.KEY_Right) ax = step;
    else if (keyval === Gdk.KEY_Up) ay = -step;
    else if (keyval === Gdk.KEY_Down) ay = step;
    else return false;
    const g = lastGeo;
    if (g) moveBy(ax * g.W, ay * g.H);
    else {
      appState.cfg.position_x = clamp(appState.cfg.position_x + ax, 0, 1);
      appState.cfg.position_y = clamp(appState.cfg.position_y + ay, 0, 1);
      updateLabels();
      scheduleSave();
    }
    return true;
  });
  area.add_controller(keys);

  mainWin = win;
  win.connect('close-request', () => {
    // Flush a pending debounced save so the last change is never lost on close.
    if (appState.saveId) {
      GLib.source_remove(appState.saveId);
      appState.saveId = 0;
      saveConfig(appState.cfg);
    }
    mainWin = null;
    return false;
  });

  updateLabels();
  win.present();
});

app.run([]);
