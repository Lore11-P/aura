#!/usr/bin/env -S gjs -m
// AURA Hub — one native app for the Aura live-wallpaper engine, the AURA lyrics widget
// and Spotify (desktop app over MPRIS). GTK4 + libadwaita, GJS.
//
// Pages:
//   Sfondo   — Aura library, current wallpaper, apply / prev / next / pause / stop
//   Testi    — lyrics widget preview, position, size, clock, hot-swappable lyrics.txt
//   Spotify  — now playing, transport controls, seek, album art (MPRIS, no setup)
//
// CLI (used by tests and scripts):
//   aura-hub --set X Y     set widget position (fractions 0..1), preserving other keys
//   aura-hub --print       print the current widget config (sanitised)

import Gtk from 'gi://Gtk?version=4.0';
import Adw from 'gi://Adw?version=1';
import Gdk from 'gi://Gdk?version=4.0';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Pango from 'gi://Pango';
import PangoCairo from 'gi://PangoCairo';
import GdkPixbuf from 'gi://GdkPixbuf';
import Soup from 'gi://Soup';

import {
  DEFAULTS, clamp, configDir, configPath, lyricsOverridePath,
  readConfig, loadConfig, saveConfig,
  readLyricsOverride, writeLyricsOverride, clearLyricsOverride,
} from './config.js';
import {
  listWallpapers, getCurrentWallpaper, applyWallpaper, nextWallpaper, prevWallpaper,
  togglePause, stopWallpaper, launchAuraApp,
} from './aura.js';
import { SpotifyMpris, launchSpotify } from './spotify.js';

// ------------------------------------------------------------------ CLI
const argv = ARGV;
const usage = () => printerr('usage: aura-hub [--set X Y | --print]   (X Y fractions 0..1)');
const parseCoord = s => (typeof s === 'string' && s.trim() !== '' ? Number(s) : NaN);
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

// ------------------------------------------------------------------ widget preview drawing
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

function naturalWidth(cr, text, family, weight, px, markup = false) {
  const l = makeLayout(cr, text, family, weight, px, -1, markup, Pango.Alignment.LEFT, false);
  return l.get_pixel_size()[0];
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
  const cfg = hub.cfg;
  const geo = computeGeo(aw, ah, cfg);
  hub.geo = geo;
  const { ox, oy, W, H, panelPx, curPx, sidePx, maxW, sideW } = geo;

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
  const blockH = ph + gap + ch + gap + nh;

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

  const boxLeft = cx - maxW / 2;
  let y = cy - blockH / 2;
  drawText(cr, prevL, boxLeft + (maxW - sideW) / 2, y, 0.62);
  y += ph + gap;
  drawText(cr, curL, boxLeft, y, 1);
  y += ch + gap;
  drawText(cr, nextL, boxLeft + (maxW - sideW) / 2, y, 0.46);

  cr.restore(); // end screen clip

  // screen border
  cr.save();
  cr.setSourceRGBA(0.93, 0.94, 0.96, 0.16);
  cr.setLineWidth(1);
  roundRect(cr, ox + 0.5, oy + 0.5, W - 1, H - 1, 14);
  cr.stroke();
  cr.restore();

  // selection outline + corner handles around the text block
  const hovered = hub.hover || hub.dragging;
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

// ------------------------------------------------------------------ app state
const hub = {
  cfg: loadConfig(),
  geo: null,
  hover: false,
  dragging: false,
  saveId: 0,
  textSaveId: 0,
  textLoading: false,
  widgets: {},
  // Aura
  auraState: null,
  auraCurrentPath: undefined,
  thumbs: new Map(),
  libraryItems: [],
  auraTimerId: 0,
  // Spotify
  spotify: new SpotifyMpris({ log: msg => console.warn('aura-hub: spotify: ' + msg) }),
  spotifyState: null,
  spotifyAnchorUs: 0,
  spotifyTimerId: 0,
  spotifyBusy: false,
  artUrlShown: '',
  artCache: new Map(),
  soup: null,
  // lyrics.txt external monitor
  lyricsMonitor: null,
  lyricsMonitorId: 0,
  lyricsReloadId: 0,
};

function toast(msg) {
  if (!hub.toastOverlay) return;
  try {
    hub.toastOverlay.add_toast(new Adw.Toast({ title: msg, timeout: 2.5 }));
  } catch (e) {
    /* ignore */
  }
}

function scheduleSave(immediate = false) {
  if (hub.saveId) {
    GLib.source_remove(hub.saveId);
    hub.saveId = 0;
  }
  const doSave = () => {
    hub.saveId = 0;
    saveConfig(hub.cfg);
    return GLib.SOURCE_REMOVE;
  };
  if (immediate) doSave();
  else hub.saveId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 70, doSave);
}

function updateWidgetLabels() {
  const w = hub.widgets;
  if (w.pos) w.pos.set_label(`Posizione  ${Math.round(hub.cfg.position_x * 100)}%  ·  ${Math.round(hub.cfg.position_y * 100)}%`);
  if (w.sizeVal) w.sizeVal.set_label(`${Math.round(hub.cfg.size * 100)}%`);
  if (w.widthVal) w.widthVal.set_label(`${Math.round(hub.cfg.max_width * 100)}%`);
  if (w.clock && w.clock.get_active() !== !!hub.cfg.clock) w.clock.set_active(!!hub.cfg.clock);
  if (w.clock24 && w.clock24.get_active() !== (hub.cfg.clock_24h !== false)) w.clock24.set_active(hub.cfg.clock_24h !== false);
  if (w.sizeScale && Math.abs(w.sizeScale.get_value() - hub.cfg.size) > 0.001) w.sizeScale.set_value(hub.cfg.size);
  if (w.widthScale && Math.abs(w.widthScale.get_value() - hub.cfg.max_width) > 0.001) w.widthScale.set_value(hub.cfg.max_width);
  if (w.preview) w.preview.queue_draw();
}

function centerToFractions(px, py) {
  const g = hub.geo;
  if (!g) return { x: hub.cfg.position_x, y: hub.cfg.position_y };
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

function setWidgetPosition(x, y, immediate = false) {
  const f = centerToFractions(x, y);
  hub.cfg.position_x = Math.round(f.x * 1000) / 1000;
  hub.cfg.position_y = Math.round(f.y * 1000) / 1000;
  updateWidgetLabels();
  scheduleSave(immediate);
}

function moveWidgetBy(dx, dy) {
  const g = hub.geo;
  const x = g ? g.cx + dx : hub.cfg.position_x + dx;
  const y = g ? g.cy + dy : hub.cfg.position_y + dy;
  setWidgetPosition(x, y);
}

// ------------------------------------------------------------------ small UI helpers
function iconButton(label, iconName, onClick, extraClasses = []) {
  const btn = new Gtk.Button({ valign: Gtk.Align.CENTER });
  btn.add_css_class('flat');
  for (const c of extraClasses) btn.add_css_class(c);
  const box = new Gtk.Box({ orientation: Gtk.Orientation.HORIZONTAL, spacing: 6 });
  if (iconName) box.append(new Gtk.Image({ icon_name: iconName, pixel_size: 16 }));
  if (label) box.append(new Gtk.Label({ label }));
  btn.set_child(box);
  if (onClick) btn.connect('clicked', onClick);
  return btn;
}

function setButtonLabel(btn, label, iconName) {
  const box = btn.get_child();
  if (!box) return;
  let child = box.get_first_child();
  while (child) {
    if (child instanceof Gtk.Image && iconName) child.set_from_icon_name(iconName);
    else if (child instanceof Gtk.Label && label) child.set_label(label);
    child = child.get_next_sibling();
  }
}

function formatBytes(n) {
  const v = Number(n) || 0;
  if (v >= 1024 * 1024 * 1024) return `${(v / (1024 * 1024 * 1024)).toFixed(1)} GB`;
  if (v >= 1024 * 1024) return `${(v / (1024 * 1024)).toFixed(1)} MB`;
  if (v >= 1024) return `${Math.round(v / 1024)} KB`;
  return `${v} B`;
}

function formatMs(ms) {
  const total = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

// Thumbnails sized exactly to the widget target (GdkPixbuf cover crop -> texture):
// images load directly; videos get a cached 480x270 first-frame JPEG via ffmpeg.
function coverTextureFromFile(path, w, h) {
  try {
    const src = GdkPixbuf.Pixbuf.new_from_file(path);
    const sw = src.get_width();
    const sh = src.get_height();
    const scale = Math.max(w / sw, h / sh);
    const tw = Math.max(w, Math.ceil(sw * scale));
    const th = Math.max(h, Math.ceil(sh * scale));
    const scaled = src.scale_simple(tw, th, GdkPixbuf.InterpType.BILINEAR);
    const crop = scaled.new_subpixbuf(Math.floor((tw - w) / 2), Math.floor((th - h) / 2), w, h);
    return Gdk.Texture.new_for_pixbuf(crop);
  } catch (e) {
    return null;
  }
}

function videoFramePath(item) {
  const hash = GLib.compute_checksum_for_string(GLib.ChecksumType.SHA256, item.path, -1);
  const dir = GLib.build_filenamev([GLib.get_user_cache_dir(), 'aura-hub', 'thumbs']);
  return { dir, file: GLib.build_filenamev([dir, `${hash}.jpg`]) };
}

function loadThumb(item, w, h, cb) {
  const key = `${item.path}@${w}x${h}`;
  if (hub.thumbs.has(key)) {
    cb(hub.thumbs.get(key));
    return;
  }
  if (!item.isVideo) {
    const tex = coverTextureFromFile(item.path, w, h);
    hub.thumbs.set(key, tex);
    cb(tex);
    return;
  }
  const { dir, file: thumb } = videoFramePath(item);
  const finish = () => {
    let tex = null;
    if (GLib.file_test(thumb, GLib.FileTest.EXISTS)) tex = coverTextureFromFile(thumb, w, h);
    hub.thumbs.set(key, tex);
    cb(tex);
  };
  if (GLib.file_test(thumb, GLib.FileTest.EXISTS)) {
    finish();
    return;
  }
  let proc;
  try {
    GLib.mkdir_with_parents(dir, 0o755);
    proc = Gio.Subprocess.new(
      ['ffmpeg', '-v', 'error', '-ss', '0.5', '-i', item.path, '-frames:v', '1',
        '-vf', 'scale=480:270:force_original_aspect_ratio=increase,crop=480:270', '-y', thumb],
      Gio.SubprocessFlags.STDOUT_SILENCE | Gio.SubprocessFlags.STDERR_SILENCE);
  } catch (e) {
    hub.thumbs.set(key, null);
    cb(null);
    return;
  }
  proc.wait_async(null, p => {
    try { p.wait_finish(null); } catch (e) { /* ignore */ }
    finish();
  });
}

function artTextureFromBytes(bytes, w, h) {
  try {
    const loader = new GdkPixbuf.PixbufLoader();
    loader.write_bytes(bytes);
    loader.close();
    const src = loader.get_pixbuf();
    if (!src) return null;
    const sw = src.get_width();
    const sh = src.get_height();
    const scale = Math.max(w / sw, h / sh);
    const tw = Math.max(w, Math.ceil(sw * scale));
    const th = Math.max(h, Math.ceil(sh * scale));
    const scaled = src.scale_simple(tw, th, GdkPixbuf.InterpType.BILINEAR);
    const crop = scaled.new_subpixbuf(Math.floor((tw - w) / 2), Math.floor((th - h) / 2), w, h);
    return Gdk.Texture.new_for_pixbuf(crop);
  } catch (e) {
    return null;
  }
}

function fetchAlbumArt(url, cb) {
  if (!url) {
    cb(null);
    return;
  }
  if (hub.artCache.has(url)) {
    cb(hub.artCache.get(url));
    return;
  }
  try {
    if (!hub.soup) hub.soup = new Soup.Session({ user_agent: 'AURA-Hub/1.0', timeout: 10 });
    const msg = Soup.Message.new('GET', url);
    hub.soup.send_and_read_async(msg, GLib.PRIORITY_DEFAULT, null, (sess, res) => {
      let tex = null;
      try {
        const bytes = sess.send_and_read_finish(res);
        if (msg.get_status() === Soup.Status.OK && bytes && bytes.get_size() > 0)
          tex = artTextureFromBytes(bytes, 240, 240);
      } catch (e) {
        tex = null;
      }
      hub.artCache.set(url, tex);
      cb(tex);
    });
  } catch (e) {
    cb(null);
  }
}

// ================================================================== PAGE: SFONDO (Aura)
function buildAuraPage(win) {
  const page = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 14 });
  page.set_margin_top(18);
  page.set_margin_bottom(28);
  page.set_margin_start(26);
  page.set_margin_end(26);

  // ---- hero card: current wallpaper + controls
  const hero = new Gtk.Box({ orientation: Gtk.Orientation.HORIZONTAL, spacing: 18 });
  hero.add_css_class('card');
  hero.add_css_class('now-card');

  const heroPic = new Gtk.Picture({ content_fit: Gtk.ContentFit.COVER, can_shrink: true });
  heroPic.set_size_request(300, 170);
  heroPic.add_css_class('wall-pic');
  const heroArt = new Gtk.Overlay();
  heroArt.set_child(heroPic);
  const heroArtPlaceholder = new Gtk.Image({
    icon_name: 'preferences-desktop-wallpaper-symbolic', pixel_size: 48,
    halign: Gtk.Align.CENTER, valign: Gtk.Align.CENTER, css_classes: ['muted'],
  });
  heroArt.add_overlay(heroArtPlaceholder);
  hero.append(heroArt);

  const heroInfo = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 6, hexpand: true });
  const heroKicker = new Gtk.Label({ label: 'IN USO', xalign: 0, css_classes: ['caption', 'muted'] });
  const heroTitle = new Gtk.Label({ label: '—', xalign: 0, wrap: true, css_classes: ['title-3'] });
  const heroSub = new Gtk.Label({ label: '', xalign: 0, css_classes: ['muted'], ellipsize: Pango.EllipsizeMode.END });
  const heroStatus = new Gtk.Label({ label: '', xalign: 0, css_classes: ['caption'] });
  heroInfo.append(heroKicker);
  heroInfo.append(heroTitle);
  heroInfo.append(heroSub);
  heroInfo.append(heroStatus);

  const controls = new Gtk.Box({ orientation: Gtk.Orientation.HORIZONTAL, spacing: 8 });
  controls.set_margin_top(6);
  const pauseBtn = iconButton('Pausa', 'media-playback-pause-symbolic', () => {
    togglePause(res => {
      if (!res.ok) toast('Aura: ' + (res.stderr || 'comando non riuscito'));
      setTimeoutAuraRefresh(450);
    });
  });
  const prevBtn = iconButton('Precedente', 'media-skip-backward-symbolic', () => {
    prevWallpaper(res => {
      if (!res.ok) toast('Aura: ' + (res.stderr || 'comando non riuscito'));
      setTimeoutAuraRefresh(550);
    });
  });
  const nextBtn = iconButton('Successivo', 'media-skip-forward-symbolic', () => {
    nextWallpaper(res => {
      if (!res.ok) toast('Aura: ' + (res.stderr || 'comando non riuscito'));
      setTimeoutAuraRefresh(550);
    });
  });
  const stopBtn = iconButton('Stop', 'media-playback-stop-symbolic', () => {
    stopWallpaper(res => {
      if (!res.ok) toast('Aura: ' + (res.stderr || 'comando non riuscito'));
      setTimeoutAuraRefresh(450);
    });
  });
  const openAuraBtn = iconButton('Apri Aura', 'application-x-executable-symbolic', () => {
    if (!launchAuraApp()) toast('Aura non trovata');
  });
  controls.append(pauseBtn);
  controls.append(prevBtn);
  controls.append(nextBtn);
  controls.append(stopBtn);
  controls.append(openAuraBtn);
  heroInfo.append(controls);
  hero.append(heroInfo);
  page.append(hero);

  // ---- library header
  const libHeader = new Gtk.Box({ orientation: Gtk.Orientation.HORIZONTAL, spacing: 8 });
  libHeader.set_margin_top(6);
  const libTitleBox = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 2, hexpand: true });
  const libTitle = new Gtk.Label({ label: 'Libreria sfondi', xalign: 0, css_classes: ['section-title'] });
  const libCount = new Gtk.Label({ label: '', xalign: 0, css_classes: ['caption', 'muted'] });
  libTitleBox.append(libTitle);
  libTitleBox.append(libCount);
  libHeader.append(libTitleBox);
  const browseBtn = iconButton('Sfoglia…', 'list-add-symbolic', () => {
    const dialog = new Gtk.FileDialog({ title: 'Scegli un video o un\'immagine', modal: true });
    const filter = new Gtk.FileFilter();
    filter.set_name('Video e immagini');
    filter.add_mime_type('video/*');
    filter.add_mime_type('image/*');
    for (const ext of ['mp4', 'webm', 'mkv', 'avi', 'mov', 'jpg', 'jpeg', 'png', 'webp']) filter.add_suffix(ext);
    const store = new Gio.ListStore({ item_type: Gtk.FileFilter.$gtype });
    store.append(filter);
    dialog.set_filters(store);
    dialog.set_default_filter(filter);
    dialog.open(win, null, (d, res) => {
      try {
        const file = d.open_finish(res);
        const path = file ? file.get_path() : null;
        if (path) applyAuraPath(path);
      } catch (e) {
        /* cancelled */
      }
    });
  });
  const refreshBtn = iconButton(null, 'view-refresh-symbolic', () => {
    updateAuraHero(true);
    loadLibrary();
    toast('Libreria aggiornata');
  });
  refreshBtn.set_tooltip_text('Aggiorna libreria');
  libHeader.append(browseBtn);
  libHeader.append(refreshBtn);
  page.append(libHeader);

  // ---- library grid
  const flow = new Gtk.FlowBox({
    selection_mode: Gtk.SelectionMode.NONE,
    homogeneous: false,
    max_children_per_line: 4,
    min_children_per_line: 1,
    row_spacing: 12,
    column_spacing: 12,
    valign: Gtk.Align.START,
  });
  hub.widgets.libraryFlow = flow;
  hub.widgets.libraryEmpty = new Gtk.Label({
    label: 'Nessuno sfondo trovato. Aggiungi video o immagini nella cartella ~/Pictures/Wallpapers oppure usa «Sfoglia…».',
    wrap: true, css_classes: ['muted'], visible: false, margin_top: 12,
  });
  page.append(flow);
  page.append(hub.widgets.libraryEmpty);

  const scrolled = new Gtk.ScrolledWindow({ vexpand: true, hscrollbar_policy: Gtk.PolicyType.NEVER });
  scrolled.set_child(page);

  hub.widgets.heroPic = heroPic;
  hub.widgets.heroPlaceholder = heroArtPlaceholder;
  hub.widgets.heroTitle = heroTitle;
  hub.widgets.heroSub = heroSub;
  hub.widgets.heroStatus = heroStatus;
  hub.widgets.pauseBtn = pauseBtn;
  hub.widgets.libCount = libCount;
  hub.widgets.auraPage = scrolled;
  return scrolled;
}

function applyAuraPath(path) {
  applyWallpaper(path, res => {
    if (res.ok) toast('Sfondo applicato');
    else toast('Aura: ' + (res.stderr || 'applicazione non riuscita'));
    setTimeoutAuraRefresh(550);
  });
}

function setTimeoutAuraRefresh(delayMs) {
  GLib.timeout_add(GLib.PRIORITY_DEFAULT, delayMs, () => {
    updateAuraHero(true);
    loadLibrary();
    return GLib.SOURCE_REMOVE;
  });
}

function updateAuraHero(force = false) {
  const st = getCurrentWallpaper();
  hub.auraState = st;
  const w = hub.widgets;
  if (!w.heroTitle) return;
  if (!st) {
    w.heroTitle.set_label('Nessuno sfondo configurato');
    w.heroSub.set_label('Scegli un wallpaper dalla libreria o usa Aura per aggiungerne.');
    w.heroStatus.set_label('');
    w.heroPic.set_paintable(null);
    w.heroPlaceholder.set_visible(true);
    setButtonLabel(w.pauseBtn, 'Pausa', 'media-playback-pause-symbolic');
    return;
  }
  w.heroTitle.set_label(st.name);
  w.heroSub.set_label(st.path);
  w.heroSub.set_tooltip_text(st.path);
  const reasonNames = { occluded: 'finestra sovrapposta', fullscreen: 'schermo intero', tiled: 'finestre affiancate', manual: 'manuale', battery: 'batteria' };
  const reasons = (st.reasons || []).map(r => reasonNames[r] || r).join(', ');
  const statusText = st.paused
    ? `In pausa${reasons ? ' · ' + reasons : ''}`
    : 'In riproduzione';
  w.heroStatus.set_label(`${st.isVideo ? 'Video' : 'Immagine'} · ${statusText}`);
  setButtonLabel(w.pauseBtn, st.paused ? 'Riprendi' : 'Pausa',
    st.paused ? 'media-playback-start-symbolic' : 'media-playback-pause-symbolic');
  if (force || !hub.auraHeroPath || hub.auraHeroPath !== st.path) {
    hub.auraHeroPath = st.path;
    loadThumb({ path: st.path, isVideo: st.isVideo }, 300, 170, tex => {
      if (hub.auraHeroPath !== st.path) return;
      w.heroPic.set_paintable(tex);
      w.heroPlaceholder.set_visible(!tex);
    });
  }
}

function makeWallCard(item, isCurrent) {
  const card = new Gtk.Button({ valign: Gtk.Align.START });
  card.add_css_class('flat');
  card.add_css_class('wall-card');
  card.set_size_request(210, -1);
  card.set_tooltip_text(item.path);
  const box = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 0 });

  const pic = new Gtk.Picture({ content_fit: Gtk.ContentFit.COVER, can_shrink: true });
  pic.set_size_request(210, 118);
  pic.set_hexpand(true);
  pic.add_css_class('wall-pic');
  const overlay = new Gtk.Overlay();
  overlay.set_child(pic);
  const badgeRow = new Gtk.Box({
    orientation: Gtk.Orientation.HORIZONTAL, spacing: 5,
    halign: Gtk.Align.START, valign: Gtk.Align.START,
    margin_top: 8, margin_start: 8,
  });
  badgeRow.append(new Gtk.Label({ label: item.isVideo ? 'VIDEO' : 'IMG', css_classes: ['badge'] }));
  if (isCurrent) badgeRow.append(new Gtk.Label({ label: 'IN USO', css_classes: ['badge', 'badge-on'] }));
  overlay.add_overlay(badgeRow);
  box.append(overlay);

  const name = new Gtk.Label({
    label: item.name, xalign: 0, css_classes: ['card-title'],
    ellipsize: Pango.EllipsizeMode.END, max_width_chars: 23, margin_top: 8, margin_start: 10, margin_end: 10,
  });
  const sub = new Gtk.Label({
    label: `${item.isVideo ? 'Video' : 'Immagine'}${item.sizeBytes ? ' · ' + formatBytes(item.sizeBytes) : ''}${item.favorite ? '  ★' : ''}`,
    xalign: 0, css_classes: ['card-sub'], margin_top: 1, margin_start: 10, margin_end: 10, margin_bottom: 9,
  });
  box.append(name);
  box.append(sub);
  card.set_child(box);
  card.connect('clicked', () => applyAuraPath(item.path));
  loadThumb(item, 210, 118, tex => {
    try {
      pic.set_paintable(tex);
    } catch (e) {
      /* card destroyed */
    }
  });
  return card;
}

function loadLibrary() {
  const flow = hub.widgets.libraryFlow;
  if (!flow) return;
  let child;
  while ((child = flow.get_first_child())) flow.remove(child);
  let items = [];
  try {
    items = listWallpapers();
  } catch (e) {
    console.warn('aura-hub: library scan failed: ' + (e?.message || e));
  }
  hub.libraryItems = items;
  const currentPath = hub.auraState ? hub.auraState.path : '';
  hub.widgets.libCount.set_label(`${items.length} sfondi nella libreria Aura · clicca per applicare`);
  hub.widgets.libraryEmpty.set_visible(items.length === 0);
  for (const item of items) {
    flow.append(makeWallCard(item, item.path === currentPath));
  }
}

// ================================================================== PAGE: TESTI (widget)
function buildWidgetPage() {
  const page = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 12 });
  page.set_margin_top(16);
  page.set_margin_bottom(28);
  page.set_margin_start(26);
  page.set_margin_end(26);

  const title = new Gtk.Label({ label: 'Testi sul desktop', xalign: 0, css_classes: ['title-4'] });
  const sub = new Gtk.Label({
    label: 'Widget nativo sopra lo sfondo · trascina le righe nell\'anteprima per spostarlo in tempo reale',
    xalign: 0, wrap: true, css_classes: ['caption', 'muted'],
  });
  page.append(title);
  page.append(sub);

  // Two columns: preview + presets on the left, sliders + custom text on the right.
  const columns = new Gtk.Box({ orientation: Gtk.Orientation.HORIZONTAL, spacing: 18 });
  const leftCol = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 8 });
  leftCol.set_size_request(520, -1);
  const rightCol = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 10, hexpand: true });

  // ---- preview
  const area = new Gtk.DrawingArea();
  area.set_hexpand(false);
  area.set_vexpand(false);
  area.set_halign(Gtk.Align.CENTER);
  area.set_size_request(520, 292);
  area.set_focusable(true);
  area.set_cursor_from_name('default');
  area.set_draw_func(onDraw);
  hub.widgets.preview = area;
  leftCol.append(area);

  // ---- position readout + reset
  const posRow = new Gtk.Box({ orientation: Gtk.Orientation.HORIZONTAL, spacing: 8 });
  const posLabel = new Gtk.Label({ label: '' });
  posLabel.add_css_class('pos-label');
  posLabel.add_css_class('caption');
  posLabel.set_hexpand(true);
  posLabel.set_xalign(0);
  hub.widgets.pos = posLabel;
  const resetBtn = new Gtk.Button({ label: 'Reimposta' });
  resetBtn.add_css_class('flat');
  resetBtn.add_css_class('preset');
  resetBtn.connect('clicked', () => {
    hub.cfg.position_x = DEFAULTS.position_x;
    hub.cfg.position_y = DEFAULTS.position_y;
    updateWidgetLabels();
    scheduleSave(true);
  });
  posRow.append(posLabel);
  posRow.append(resetBtn);
  leftCol.append(posRow);

  // ---- 3x3 presets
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
      hub.cfg.position_x = fx;
      hub.cfg.position_y = fy;
      updateWidgetLabels();
      scheduleSave(true);
    });
    grid.attach(b, i % 3, Math.floor(i / 3), 1, 1);
  });
  leftCol.append(grid);

  // ---- controls card
  const controls = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 10 });
  controls.add_css_class('card');
  controls.add_css_class('controls');

  const row = (labelText, widget, valueWidget = null) => {
    const r = new Gtk.Box({ orientation: Gtk.Orientation.HORIZONTAL, spacing: 10 });
    const l = new Gtk.Label({ label: labelText });
    l.set_xalign(0);
    l.set_size_request(128, -1);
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

  const sizeScale = new Gtk.Scale({
    orientation: Gtk.Orientation.HORIZONTAL,
    adjustment: new Gtk.Adjustment({ lower: 0.5, upper: 1.8, step_increment: 0.05, page_increment: 0.1, value: hub.cfg.size }),
    draw_value: false,
  });
  const sizeVal = new Gtk.Label({ label: '' });
  sizeScale.connect('value-changed', () => {
    hub.cfg.size = Math.round(sizeScale.get_value() * 20) / 20;
    updateWidgetLabels();
    scheduleSave();
  });
  hub.widgets.sizeScale = sizeScale;
  hub.widgets.sizeVal = sizeVal;
  controls.append(row('Dimensione testo', sizeScale, sizeVal));

  const widthScale = new Gtk.Scale({
    orientation: Gtk.Orientation.HORIZONTAL,
    adjustment: new Gtk.Adjustment({ lower: 0.2, upper: 1.0, step_increment: 0.01, page_increment: 0.05, value: hub.cfg.max_width }),
    draw_value: false, digits: 2,
  });
  const widthVal = new Gtk.Label({ label: '' });
  widthScale.connect('value-changed', () => {
    hub.cfg.max_width = Math.round(widthScale.get_value() * 100) / 100;
    updateWidgetLabels();
    scheduleSave();
  });
  hub.widgets.widthScale = widthScale;
  hub.widgets.widthVal = widthVal;
  controls.append(row('Larghezza riga', widthScale, widthVal));

  const clockRow = new Gtk.Box({ orientation: Gtk.Orientation.HORIZONTAL, spacing: 10 });
  const clockLabel = new Gtk.Label({ label: 'Orologio' });
  clockLabel.set_xalign(0);
  clockLabel.set_hexpand(true);
  const clockSwitch = new Gtk.Switch({ active: !!hub.cfg.clock, valign: Gtk.Align.CENTER });
  clockSwitch.connect('notify::active', () => {
    hub.cfg.clock = clockSwitch.get_active();
    updateWidgetLabels();
    scheduleSave();
  });
  hub.widgets.clock = clockSwitch;
  clockRow.append(clockLabel);
  clockRow.append(clockSwitch);
  controls.append(clockRow);

  const clock24Row = new Gtk.Box({ orientation: Gtk.Orientation.HORIZONTAL, spacing: 10 });
  const clock24Label = new Gtk.Label({ label: 'Formato 24 ore' });
  clock24Label.set_xalign(0);
  clock24Label.set_hexpand(true);
  const clock24Switch = new Gtk.Switch({ active: hub.cfg.clock_24h !== false, valign: Gtk.Align.CENTER });
  clock24Switch.connect('notify::active', () => {
    hub.cfg.clock_24h = clock24Switch.get_active();
    updateWidgetLabels();
    scheduleSave();
  });
  hub.widgets.clock24 = clock24Switch;
  clock24Row.append(clock24Label);
  clock24Row.append(clock24Switch);
  controls.append(clock24Row);

  rightCol.append(controls);

  // ---- hot-swappable custom text
  const textCard = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 8 });
  textCard.add_css_class('card');
  textCard.add_css_class('controls');
  const textHead = new Gtk.Box({ orientation: Gtk.Orientation.HORIZONTAL, spacing: 8 });
  const textTitle = new Gtk.Label({ label: 'Testo personalizzato (hot-swap)', xalign: 0, css_classes: ['section-title'] });
  textTitle.set_hexpand(true);
  const clearTextBtn = new Gtk.Button({ label: 'Usa testi automatici', valign: Gtk.Align.CENTER });
  clearTextBtn.add_css_class('flat');
  clearTextBtn.add_css_class('preset');
  textHead.append(textTitle);
  textHead.append(clearTextBtn);
  textCard.append(textHead);
  const textHint = new Gtk.Label({
    label: `Scrivi qui (salvato in ${lyricsOverridePath().replace(GLib.get_home_dir(), '~')}): il widget si aggiorna in tempo reale, senza logout. Testo semplice = una riga ogni 4 s; LRC con [mm:ss.xx] = sincronizzato col player. Vuoto = testi automatici.`,
    xalign: 0, wrap: true, css_classes: ['caption', 'muted'],
  });
  textCard.append(textHint);
  const textView = new Gtk.TextView({
    wrap_mode: Gtk.WrapMode.WORD_CHAR,
    accepts_tab: false,
    left_margin: 10,
    right_margin: 10,
    top_margin: 8,
    bottom_margin: 8,
    css_classes: ['lyrics-editor'],
  });
  const textScroll = new Gtk.ScrolledWindow({
    hscrollbar_policy: Gtk.PolicyType.NEVER,
    vscrollbar_policy: Gtk.PolicyType.AUTOMATIC,
    min_content_height: 96,
    max_content_height: 130,
  });
  textScroll.set_child(textView);
  textCard.append(textScroll);
  const textStatus = new Gtk.Label({ label: '', xalign: 0, css_classes: ['caption', 'muted'] });
  textCard.append(textStatus);
  hub.widgets.textView = textView;
  hub.widgets.textStatus = textStatus;

  const buf = textView.get_buffer();
  const loadEditorFromDisk = () => {
    hub.textLoading = true;
    try {
      buf.setText(readLyricsOverride(), -1);
    } catch (e) {
      /* ignore */
    }
    hub.textLoading = false;
    textStatus.set_label(readLyricsOverride().trim() ? 'Testo personalizzato attivo sul widget' : 'Nessun testo personalizzato: il widget usa i testi automatici');
  };
  buf.connect('changed', () => {
    if (hub.textLoading) return;
    if (hub.textSaveId) GLib.source_remove(hub.textSaveId);
    hub.textSaveId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 350, () => {
      hub.textSaveId = 0;
      const text = buf.get_text(buf.get_start_iter(), buf.get_end_iter(), false);
      const ok = writeLyricsOverride(text);
      textStatus.set_label(ok
        ? (text.trim() ? 'Salvato · widget aggiornato in tempo reale' : 'File rimosso · tornano i testi automatici')
        : 'Errore nel salvataggio di lyrics.txt');
      return GLib.SOURCE_REMOVE;
    });
  });
  clearTextBtn.connect('clicked', () => {
    hub.textLoading = true;
    buf.setText('', -1);
    hub.textLoading = false;
    clearLyricsOverride();
    textStatus.set_label('File rimosso · tornano i testi automatici');
  });
  loadEditorFromDisk();
  hub.widgets.reloadEditor = () => {
    if (textView.has_focus()) return;
    const disk = readLyricsOverride();
    const cur = buf.get_text(buf.get_start_iter(), buf.get_end_iter(), false);
    if (disk === cur || disk + '\n' === cur) return;
    loadEditorFromDisk();
  };
  rightCol.append(textCard);
  columns.append(leftCol);
  columns.append(rightCol);
  page.append(columns);

  // ---- footer hint
  const hint = new Gtk.Label({
    label: "Trascina le righe in qualsiasi punto dell'anteprima  ·  frecce per spostare (Maiusc = più veloce)  ·  modifiche applicate in tempo reale",
    wrap: true, justify: Gtk.Justification.CENTER, css_classes: ['footer-hint'],
  });
  page.append(hint);

  // ---- interaction: drag the block
  let dragInfo = null;
  const drag = new Gtk.GestureDrag();
  drag.connect('drag-begin', (g, sx, sy) => {
    area.grab_focus();
    const geo = hub.geo;
    if (!geo) return;
    hub.dragging = true;
    const inside = Math.abs(sx - geo.cx) <= geo.blockW / 2 + 14 && Math.abs(sy - geo.cy) <= geo.blockH / 2 + 14;
    dragInfo = { sx, sy, offX: inside ? geo.cx - sx : 0, offY: inside ? geo.cy - sy : 0 };
    area.set_cursor_from_name('grabbing');
    if (!inside) setWidgetPosition(sx, sy);
  });
  drag.connect('drag-update', (g, dx, dy) => {
    if (!dragInfo) return;
    setWidgetPosition(dragInfo.sx + dx + dragInfo.offX, dragInfo.sy + dy + dragInfo.offY);
  });
  drag.connect('drag-end', () => {
    dragInfo = null;
    hub.dragging = false;
    area.set_cursor_from_name(hub.hover ? 'grab' : 'default');
    area.queue_draw();
    scheduleSave(true);
  });
  area.add_controller(drag);

  // ---- interaction: hover
  const motion = new Gtk.EventControllerMotion();
  motion.connect('motion', (ctl, x, y) => {
    const geo = hub.geo;
    if (!geo || hub.dragging) return;
    const over = Math.abs(x - geo.cx) <= geo.blockW / 2 + 14 && Math.abs(y - geo.cy) <= geo.blockH / 2 + 14;
    if (over !== hub.hover) {
      hub.hover = over;
      area.set_cursor_from_name(over ? 'grab' : 'default');
      area.queue_draw();
    }
  });
  motion.connect('leave', () => {
    if (hub.hover) {
      hub.hover = false;
      if (!hub.dragging) area.set_cursor_from_name('default');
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
    const g = hub.geo;
    if (g) moveWidgetBy(ax * g.W, ay * g.H);
    else {
      hub.cfg.position_x = clamp(hub.cfg.position_x + ax, 0, 1);
      hub.cfg.position_y = clamp(hub.cfg.position_y + ay, 0, 1);
      updateWidgetLabels();
      scheduleSave();
    }
    return true;
  });
  area.add_controller(keys);

  const scrolled = new Gtk.ScrolledWindow({ vexpand: true, hscrollbar_policy: Gtk.PolicyType.NEVER });
  scrolled.set_child(page);
  return scrolled;
}

// ================================================================== PAGE: SPOTIFY
function buildSpotifyPage() {
  const page = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 14 });
  page.set_margin_top(18);
  page.set_margin_bottom(28);
  page.set_margin_start(26);
  page.set_margin_end(26);

  const head = new Gtk.Box({ orientation: Gtk.Orientation.HORIZONTAL, spacing: 10 });
  const headText = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 2, hexpand: true });
  headText.append(new Gtk.Label({ label: 'Spotify', xalign: 0, css_classes: ['title-3'] }));
  headText.append(new Gtk.Label({
    label: 'Collegato all\'app Spotify desktop (MPRIS) · nessuna configurazione o Client ID',
    xalign: 0, wrap: true, css_classes: ['caption', 'muted'],
  }));
  const launchBtn = iconButton('Avvia Spotify', 'media-playback-start-symbolic', () => {
    if (launchSpotify()) {
      toast('Avvio Spotify…');
      GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1800, () => {
        pollSpotify();
        return GLib.SOURCE_REMOVE;
      });
    } else {
      toast('Spotify non trovato');
    }
  });
  head.append(headText);
  head.append(launchBtn);
  page.append(head);

  // ---- now playing card
  const card = new Gtk.Box({ orientation: Gtk.Orientation.HORIZONTAL, spacing: 22 });
  card.add_css_class('card');
  card.add_css_class('now-card');

  const artStack = new Gtk.Stack({ transition_type: Gtk.StackTransitionType.CROSSFADE, width_request: 240, height_request: 240 });
  const artPlaceholder = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 8 });
  artPlaceholder.add_css_class('art-placeholder');
  artPlaceholder.set_halign(Gtk.Align.FILL);
  artPlaceholder.set_valign(Gtk.Align.FILL);
  artPlaceholder.append(new Gtk.Image({
    icon_name: 'audio-x-generic-symbolic', pixel_size: 64,
    halign: Gtk.Align.CENTER, valign: Gtk.Align.CENTER,
    hexpand: true, vexpand: true,
  }));
  const artPic = new Gtk.Picture({ content_fit: Gtk.ContentFit.COVER, can_shrink: true });
  artPic.add_css_class('wall-pic');
  artStack.add_named(artPlaceholder, 'placeholder');
  artStack.add_named(artPic, 'art');
  artStack.set_visible_child_name('placeholder');
  card.append(artStack);

  const info = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 6, hexpand: true });
  const statusLbl = new Gtk.Label({ label: 'Spotify non in esecuzione', xalign: 0, css_classes: ['caption', 'muted'] });
  const titleLbl = new Gtk.Label({ label: 'Nessun brano', xalign: 0, wrap: true, css_classes: ['spotify-title'] });
  const artistLbl = new Gtk.Label({ label: '', xalign: 0, wrap: true, css_classes: ['spotify-artist'] });
  const albumLbl = new Gtk.Label({ label: '', xalign: 0, css_classes: ['muted'] });
  info.append(statusLbl);
  info.append(titleLbl);
  info.append(artistLbl);
  info.append(albumLbl);

  const progress = new Gtk.ProgressBar({ show_text: false, margin_top: 10 });
  info.append(progress);
  const timeRow = new Gtk.Box({ orientation: Gtk.Orientation.HORIZONTAL, spacing: 8 });
  const curTime = new Gtk.Label({ label: '0:00', xalign: 0, css_classes: ['caption', 'pos-label', 'muted'] });
  const durTime = new Gtk.Label({ label: '0:00', xalign: 1, hexpand: true, css_classes: ['caption', 'pos-label', 'muted'] });
  timeRow.append(curTime);
  timeRow.append(durTime);
  info.append(timeRow);

  const transport = new Gtk.Box({ orientation: Gtk.Orientation.HORIZONTAL, spacing: 10, margin_top: 6 });
  const prevBtn = iconButton(null, 'media-skip-backward-symbolic', () => doSpotify('previous'));
  const playBtn = iconButton(null, 'media-playback-start-symbolic', () => doSpotify('playpause'));
  playBtn.add_css_class('circular');
  playBtn.add_css_class('suggested-action');
  playBtn.set_size_request(56, 56);
  playBtn.set_tooltip_text('Play / Pausa (Spotify)');
  const nextBtn = iconButton(null, 'media-skip-forward-symbolic', () => doSpotify('next'));
  const backBtn = iconButton('−10 s', null, () => doSpotify('seek', -10_000_000));
  const fwdBtn = iconButton('+10 s', null, () => doSpotify('seek', 10_000_000));
  prevBtn.set_tooltip_text('Brano precedente');
  nextBtn.set_tooltip_text('Brano successivo');
  backBtn.set_tooltip_text('Indietro di 10 secondi');
  fwdBtn.set_tooltip_text('Avanti di 10 secondi');
  transport.append(prevBtn);
  transport.append(playBtn);
  transport.append(nextBtn);
  transport.append(backBtn);
  transport.append(fwdBtn);
  info.append(transport);
  card.append(info);
  page.append(card);

  // ---- integration hint
  const hintCard = new Gtk.Box({ orientation: Gtk.Orientation.HORIZONTAL, spacing: 12 });
  hintCard.add_css_class('card');
  hintCard.add_css_class('controls');
  const hintLbl = new Gtk.Label({
    label: 'Il widget dei testi segue automaticamente Spotify (MPRIS): canzone e testo sincronizzato compaiono sopra lo sfondo. Per un testo personalizzato hot-swap apri la scheda Testi.',
    xalign: 0, wrap: true, hexpand: true, css_classes: ['caption', 'muted'],
  });
  const goTestiBtn = iconButton('Apri Testi', 'format-justify-center-symbolic', () => {
    if (hub.widgets.viewStack) hub.widgets.viewStack.set_visible_child_name('testi');
  });
  hintCard.append(hintLbl);
  hintCard.append(goTestiBtn);
  page.append(hintCard);

  const scrolled = new Gtk.ScrolledWindow({ vexpand: true, hscrollbar_policy: Gtk.PolicyType.NEVER });
  scrolled.set_child(page);

  hub.widgets.spArtStack = artStack;
  hub.widgets.spArtPic = artPic;
  hub.widgets.spStatus = statusLbl;
  hub.widgets.spTitle = titleLbl;
  hub.widgets.spArtist = artistLbl;
  hub.widgets.spAlbum = albumLbl;
  hub.widgets.spProgress = progress;
  hub.widgets.spCurTime = curTime;
  hub.widgets.spDurTime = durTime;
  hub.widgets.spPlayBtn = playBtn;
  hub.widgets.spPrevBtn = prevBtn;
  hub.widgets.spNextBtn = nextBtn;
  hub.widgets.spBackBtn = backBtn;
  hub.widgets.spFwdBtn = fwdBtn;
  hub.widgets.spLaunchBtn = launchBtn;
  return scrolled;
}

function doSpotify(action, value) {
  hub.spotify.control(action, value, (ok, err) => {
    if (!ok) toast(`Spotify: ${err || 'comando non riuscito'}`);
    GLib.timeout_add(GLib.PRIORITY_DEFAULT, 300, () => {
      pollSpotify();
      return GLib.SOURCE_REMOVE;
    });
  });
}

function setPlayIcon(playing) {
  const btn = hub.widgets.spPlayBtn;
  if (!btn) return;
  const box = btn.get_child();
  const img = box ? box.get_first_child() : null;
  if (img instanceof Gtk.Image) img.set_from_icon_name(playing ? 'media-playback-pause-symbolic' : 'media-playback-start-symbolic');
}

function setSpotifyControlsEnabled(enabled) {
  const w = hub.widgets;
  for (const b of [w.spPlayBtn, w.spPrevBtn, w.spNextBtn, w.spBackBtn, w.spFwdBtn]) {
    if (b) b.set_sensitive(enabled);
  }
}

function updateSpotifyProgress() {
  const st = hub.spotifyState;
  const w = hub.widgets;
  if (!st || !w.spProgress) {
    if (w.spProgress) w.spProgress.set_fraction(0);
    if (w.spCurTime) w.spCurTime.set_label('0:00');
    if (w.spDurTime) w.spDurTime.set_label('0:00');
    return;
  }
  let pos = st.positionMs;
  if (st.playing && hub.spotifyAnchorUs > 0) {
    const elapsed = (GLib.get_monotonic_time() - hub.spotifyAnchorUs) / 1000;
    if (elapsed > 0 && elapsed < 5000) pos += elapsed * (st.rate || 1);
  }
  if (st.durationMs > 0) pos = Math.max(0, Math.min(pos, st.durationMs));
  const frac = st.durationMs > 0 ? pos / st.durationMs : 0;
  w.spProgress.set_fraction(Math.max(0, Math.min(1, frac)));
  w.spCurTime.set_label(formatMs(pos));
  w.spDurTime.set_label(formatMs(st.durationMs));
}

function updateSpotifyUI() {
  const st = hub.spotifyState;
  const w = hub.widgets;
  if (!w.spTitle) return;
  if (!st) {
    w.spStatus.set_label('Spotify non in esecuzione');
    w.spTitle.set_label('Avvia Spotify per iniziare');
    w.spArtist.set_label('');
    w.spAlbum.set_label('');
    w.spArtStack.set_visible_child_name('placeholder');
    hub.artUrlShown = '';
    setPlayIcon(false);
    setSpotifyControlsEnabled(false);
    updateSpotifyProgress();
    return;
  }
  setSpotifyControlsEnabled(true);
  const hasTrack = !!st.title;
  if (hasTrack) {
    w.spStatus.set_label(st.playing ? 'In riproduzione' : (st.status === 'Paused' ? 'In pausa' : 'Fermo'));
    w.spTitle.set_label(st.title);
    w.spArtist.set_label(st.artist || '—');
    w.spAlbum.set_label(st.album || '');
  } else {
    w.spStatus.set_label(st.playing ? 'In riproduzione' : 'Nessun brano in riproduzione');
    w.spTitle.set_label('Nessun brano in riproduzione');
    w.spArtist.set_label('');
    w.spAlbum.set_label('');
  }
  setPlayIcon(!!st.playing);
  if (hasTrack && st.artUrl) {
    if (hub.artUrlShown !== st.artUrl) {
      hub.artUrlShown = st.artUrl;
      w.spArtStack.set_visible_child_name('placeholder');
      fetchAlbumArt(st.artUrl, tex => {
        if (hub.artUrlShown !== st.artUrl) return;
        if (tex) {
          w.spArtPic.set_paintable(tex);
          w.spArtStack.set_visible_child_name('art');
        } else {
          w.spArtStack.set_visible_child_name('placeholder');
        }
      });
    }
  } else if (hub.artUrlShown !== '') {
    hub.artUrlShown = '';
    w.spArtStack.set_visible_child_name('placeholder');
  }
  updateSpotifyProgress();
}

function pollSpotify() {
  if (hub.spotifyBusy) return;
  hub.spotifyBusy = true;
  try {
    hub.spotify.poll(state => {
      hub.spotifyBusy = false;
      hub.spotifyState = state;
      hub.spotifyAnchorUs = GLib.get_monotonic_time();
      try { updateSpotifyUI(); } catch (e) { console.warn('aura-hub: spotify UI: ' + (e?.message || e)); }
    });
  } catch (e) {
    hub.spotifyBusy = false;
    console.warn('aura-hub: spotify poll: ' + (e?.message || e));
  }
}

// ================================================================== GTK APP
const CSS = `
.now-card { border-radius: 18px; padding: 18px; }
.controls { padding: 12px 14px; border-radius: 12px; }
.preset { padding: 5px 8px; font-size: 12.5px; border-radius: 8px; }
.pos-label { font-feature-settings: "tnum"; }
.footer-hint { font-size: 12px; opacity: 0.55; }
.wall-card { padding: 0; border-radius: 14px; background: alpha(currentColor, 0.06); }
.wall-pic { border-radius: 10px; background: alpha(currentColor, 0.08); }
.wall-card picture { border-radius: 14px 14px 10px 10px; }
.badge { font-size: 10px; font-weight: 700; padding: 2px 7px; border-radius: 999px; background: rgba(0, 0, 0, 0.6); color: #fff7ec; }
.badge-on { background: #f0a35e; color: #1a1208; }
.card-title { font-weight: 600; font-size: 14px; }
.card-sub { font-size: 12px; opacity: 0.6; }
.section-title { font-weight: 700; font-size: 15px; }
.muted { opacity: 0.62; }
.art-placeholder { border-radius: 14px; background: alpha(currentColor, 0.08); }
.spotify-title { font-size: 26px; font-weight: 700; }
.spotify-artist { font-size: 17px; opacity: 0.78; }
.lyrics-editor { font-family: monospace; font-size: 13px; background-color: alpha(currentColor, 0.06); border-radius: 8px; }
.transport { padding: 4px; }
`;

const app = new Adw.Application({
  application_id: 'io.github.aura.Hub',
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
  hub.cfg = loadConfig();
  hub.hover = false;
  hub.dragging = false;
  hub.geo = null;
  hub.widgets = {};
  hub.auraState = null;
  hub.auraHeroPath = '';
  hub.spotifyState = null;
  hub.artUrlShown = '';
  hub.toastOverlay = null;

  const win = new Adw.ApplicationWindow({
    application: app,
    title: 'AURA',
    default_width: 1040,
    default_height: 820,
  });

  const header = new Adw.HeaderBar();
  const stack = new Adw.ViewStack();
  hub.widgets.viewStack = stack;
  const switcher = new Adw.ViewSwitcher({ stack, policy: Adw.ViewSwitcherPolicy.WIDE });
  header.set_title_widget(switcher);

  const toolbar = new Adw.ToolbarView();
  toolbar.add_top_bar(header);

  const pageAura = buildAuraPage(win);
  const pageTesti = buildWidgetPage();
  const pageSpotify = buildSpotifyPage();
  stack.add_titled_with_icon(pageAura, 'sfondo', 'Sfondo', 'preferences-desktop-wallpaper-symbolic');
  stack.add_titled_with_icon(pageTesti, 'testi', 'Testi', 'format-justify-center-symbolic');
  stack.add_titled_with_icon(pageSpotify, 'spotify', 'Spotify', 'audio-x-generic-symbolic');
  const initialPage = GLib.getenv('AURA_HUB_PAGE');
  if (initialPage && ['sfondo', 'testi', 'spotify'].includes(initialPage)) stack.set_visible_child_name(initialPage);

  const toastOverlay = new Adw.ToastOverlay();
  toastOverlay.set_child(stack);
  hub.toastOverlay = toastOverlay;
  toolbar.set_content(toastOverlay);
  win.set_content(toolbar);

  // External edits to lyrics.txt update the editor when it is not focused.
  try {
    const dir = configDir();
    GLib.mkdir_with_parents(dir, 0o755);
    hub.lyricsMonitor = Gio.File.new_for_path(dir).monitor_directory(Gio.FileMonitorFlags.WATCH_MOVES, null);
    hub.lyricsMonitorId = hub.lyricsMonitor.connect('changed', (_m, file, other) => {
      const a = file ? file.get_basename() : '';
      const b = other ? other.get_basename() : '';
      if (a !== 'lyrics.txt' && b !== 'lyrics.txt') return;
      if (hub.lyricsReloadId) GLib.source_remove(hub.lyricsReloadId);
      hub.lyricsReloadId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 150, () => {
        hub.lyricsReloadId = 0;
        if (hub.widgets.reloadEditor) hub.widgets.reloadEditor();
        return GLib.SOURCE_REMOVE;
      });
    });
  } catch (e) {
    hub.lyricsMonitor = null;
  }

  // Aura state refresh (cheap file reads); rebuilds cards when the current wallpaper changes.
  updateAuraHero(true);
  loadLibrary();
  hub.auraTimerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1500, () => {
    const prevPath = hub.auraState ? hub.auraState.path : '';
    updateAuraHero(false);
    const nowPath = hub.auraState ? hub.auraState.path : '';
    if (prevPath !== nowPath) loadLibrary();
    return GLib.SOURCE_CONTINUE;
  });

  // Spotify polling (MPRIS)
  pollSpotify();
  hub.spotifyTimerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 450, () => {
    pollSpotify();
    updateSpotifyProgress();
    return GLib.SOURCE_CONTINUE;
  });

  mainWin = win;
  win.connect('close-request', () => {
    if (hub.saveId) { GLib.source_remove(hub.saveId); hub.saveId = 0; saveConfig(hub.cfg); }
    if (hub.textSaveId) {
      GLib.source_remove(hub.textSaveId);
      hub.textSaveId = 0;
      const buf = hub.widgets.textView ? hub.widgets.textView.get_buffer() : null;
      if (buf) writeLyricsOverride(buf.get_text(buf.get_start_iter(), buf.get_end_iter(), false));
    }
    for (const id of [hub.auraTimerId, hub.spotifyTimerId, hub.lyricsReloadId]) {
      if (id) GLib.source_remove(id);
    }
    hub.auraTimerId = hub.spotifyTimerId = hub.lyricsReloadId = 0;
    if (hub.lyricsMonitor) {
      try {
        if (hub.lyricsMonitorId) hub.lyricsMonitor.disconnect(hub.lyricsMonitorId);
        hub.lyricsMonitor.cancel();
      } catch (e) { /* ignore */ }
      hub.lyricsMonitor = null;
      hub.lyricsMonitorId = 0;
    }
    mainWin = null;
    return false;
  });

  updateWidgetLabels();
  win.present();
});

app.run([]);
