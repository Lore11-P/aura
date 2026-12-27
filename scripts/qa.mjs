#!/usr/bin/env node
/**
 * AURA automated QA sweep (Playwright + headless Chromium).
 *
 *   npm run build && npm run qa
 *
 * Boots a local preview server, drives the app through every scene, verifies
 * audio reactivity, lyric sync, LRCLIB lookup on a local file, Reel overlay,
 * Spotify PKCE redirect and mobile layouts — and saves screenshots to ./qa-shots
 */
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import crypto from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'qa-shots');
const PORT = 4174;
const BASE = process.env.AURA_URL || `http://localhost:${PORT}`;

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

// --- results ---------------------------------------------------------------
const results = [];
let failures = 0;
function check(name, cond, detail = '') {
  results.push({ name, ok: !!cond, detail });
  if (!cond) failures++;
  console.log(`${cond ? '  ✓' : '  ✗'} ${name}${detail ? ` — ${detail}` : ''}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// --- tiny WAV generator (for the local-file test) ---------------------------
function writeToneWav(file, seconds = 237, sampleRate = 8000) {
  const n = seconds * sampleRate;
  const buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + n * 2, 4);
  buf.write('WAVEfmt ', 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(n * 2, 40);
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sampleRate;
    // simple pulsed chord so the analyser has something to chew on
    const env = 0.5 + 0.5 * Math.sin(t * Math.PI * 2 * 2);
    const v = Math.sin(phase) * 0.28 * env + Math.sin(phase * 1.5) * 0.12;
    phase += (Math.PI * 2 * 220) / sampleRate;
    buf.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(v * 32767))), 44 + i * 2);
  }
  fs.writeFileSync(file, buf);
  return file;
}

// --- mock Navidrome / Subsonic server (verifies salted MD5 auth, CORS, Range) ---
function startMockSubsonic() {
  const rate = 8000;
  const seconds = 237;
  const n = seconds * rate;
  const wav = Buffer.alloc(44 + n * 2);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(36 + n * 2, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(n * 2, 40);
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    const env = 0.5 + 0.5 * Math.sin(t * Math.PI * 2 * 2);
    const v = Math.sin(phase) * 0.3 * env + Math.sin(phase * 1.5) * 0.12;
    phase += (Math.PI * 2 * 220) / rate;
    wav.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(v * 32767))), 44 + i * 2);
  }
  const songs = [
    { id: 'song1', title: 'Flashing Lights', artist: 'Kanye West', album: 'Graduation', duration: 237, coverArt: 'cover1', suffix: 'wav', contentType: 'audio/wav' },
    { id: 'song2', title: 'Golden Hour', artist: 'AURA Synth', album: 'Afterglow', duration: 237, coverArt: 'cover1', suffix: 'wav', contentType: 'audio/wav' },
  ];
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64',
  );
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const endpoint = url.pathname.replace('/rest/', '').replace('.view', '');
    const cors = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Expose-Headers': 'Content-Range, Accept-Ranges, Content-Length',
    };
    const sub = (obj, failed = false) => {
      res.writeHead(200, { ...cors, 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ 'subsonic-response': { status: failed ? 'failed' : 'ok', version: '1.16.1', type: 'navidrome', serverVersion: '0.65.0-mock', ...obj } }));
    };
    const u = url.searchParams.get('u');
    const t = url.searchParams.get('t');
    const s = url.searchParams.get('s');
    const expect = crypto.createHash('md5').update('qa-pass' + (s || '')).digest('hex');
    if (u !== 'qa' || !s || t !== expect) {
      sub({ error: { code: 40, message: 'Wrong username or password' } }, true);
      return;
    }
    if (endpoint === 'ping') return sub({});
    if (endpoint === 'getRandomSongs') return sub({ randomSongs: { song: songs } });
    if (endpoint === 'getCoverArt') {
      res.writeHead(200, { ...cors, 'Content-Type': 'image/png' });
      res.end(png);
      return;
    }
    if (endpoint === 'stream') {
      let start = 0;
      let end = wav.length - 1;
      let status = 200;
      const range = req.headers.range;
      if (range) {
        const m = /bytes=(\d+)-(\d*)/.exec(range);
        if (m) {
          start = parseInt(m[1], 10);
          end = m[2] ? Math.min(parseInt(m[2], 10), wav.length - 1) : wav.length - 1;
          status = 206;
        }
      }
      const headers = { ...cors, 'Content-Type': 'audio/wav', 'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1 };
      if (status === 206) headers['Content-Range'] = `bytes ${start}-${end}/${wav.length}`;
      res.writeHead(status, headers);
      res.end(wav.subarray(start, end + 1));
      return;
    }
    res.writeHead(404, cors);
    res.end();
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port })));
}

// --- preview server ----------------------------------------------------------
let server = null;
async function ensureServer() {
  if (process.env.AURA_URL) return;
  const viteBin = path.join(ROOT, 'node_modules', '.bin', process.platform === 'win32' ? 'vite.cmd' : 'vite');
  server = spawn(viteBin, ['preview', '--host', '--port', String(PORT), '--strictPort', '--bypass-lock'], {
    cwd: ROOT,
    stdio: 'ignore',
    detached: false,
  });
  for (let i = 0; i < 60; i++) {
    try {
      const res = await fetch(BASE);
      if (res.ok) return;
    } catch {
      /* not up yet */
    }
    await sleep(250);
  }
  throw new Error('Preview server did not start on ' + BASE);
}

await ensureServer();

const browser = await chromium.launch({
  args: ['--autoplay-policy=no-user-gesture-required', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl'],
});

const BAD_CONSOLE = [];
function attachLogs(page, tag) {
  // Network noise that is expected in the QA flow:
  //  - LRCLIB answering 404 for a track that has no lyrics (normal "not found")
  //  - aborted media range requests when switching tracks/sources (normal)
  //  - the deliberately aborted accounts.spotify.com navigation in the PKCE test
  const isExpectedNet = (url = '') =>
    /lrclib\.net\/api\/(get|search)/.test(url) || /accounts\.spotify\.com/.test(url);
  page.on('console', (m) => {
    const t = m.text();
    if (t.includes('GPU stall due to ReadPixels')) return;
    if (m.type() !== 'error') return;
    const loc = m.location()?.url || '';
    if (t.startsWith('Failed to load resource') && isExpectedNet(loc)) return;
    BAD_CONSOLE.push(`[${tag}] console.error: ${t} @ ${loc.slice(0, 140)}`);
  });
  page.on('pageerror', (e) => BAD_CONSOLE.push(`[${tag}] pageerror: ${e.message}`));
  page.on('response', (r) => {
    if (r.status() >= 400 && !isExpectedNet(r.url())) BAD_CONSOLE.push(`[${tag}] http ${r.status()} ${r.url().slice(0, 160)}`);
  });
  page.on('requestfailed', (r) => {
    const err = r.failure()?.errorText || '';
    if (err === 'net::ERR_ABORTED' || isExpectedNet(r.url())) return;
    BAD_CONSOLE.push(`[${tag}] requestfailed ${err} ${r.url().slice(0, 160)}`);
  });
}

// ============================================================================
// DESKTOP PASS
// ============================================================================
console.log('\n▶ Desktop 1600×900');
const ctx = await browser.newContext({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 });
const page = await ctx.newPage();
attachLogs(page, 'desktop');

await page.goto(`${BASE}/?debug=1`, { waitUntil: 'networkidle' });
await sleep(1200);
check('start overlay visible', await page.isVisible('.start-overlay'));
await page.screenshot({ path: path.join(OUT, '00-start.png') });

await page.click('.start-enter');
await sleep(1800);
check('app entered (overlay gone)', !(await page.isVisible('.start-overlay')));

const firstFrame = await page.evaluate(() => {
  const e = window.__AURA__.audioEngine;
  const f = e.getFrame();
  return { energy: f.energy, playing: e.isPlaying(), state: e.ctx?.state };
});
check('demo audio context running', firstFrame.state === 'running' && firstFrame.playing, `state=${firstFrame.state}`);
check('analyser receives real synth signal (intro pad + arp)', firstFrame.energy > 0.015, `energy=${firstFrame.energy.toFixed(3)}`);

// --- lyric sync (line 1 starts at ≈4.6 s, line 2 at ≈9.2 s) -------------------
await sleep(3400);
const lyr1 = (await page.textContent('.sol-line-active').catch(() => '')) || '';
await sleep(4400);
const lyr2 = (await page.textContent('.sol-line-active').catch(() => '')) || '';
check('kinetic lyrics advance with the music', lyr1 !== lyr2 && lyr2.trim().length > 0, `"${lyr1.trim()}" → "${lyr2.trim()}"`);

// --- audio reactivity during the full groove (t ≈ 9.6 s+) ---------------------
const samples = [];
for (let i = 0; i < 10; i++) {
  await sleep(160);
  samples.push(
    await page.evaluate(() => {
      const e = window.__AURA__.audioEngine;
      const f = e.getFrame();
      return { bass: f.bass, mid: f.mid, treble: f.treble, energy: f.energy, beat: f.beat, time: f.time, playing: e.isPlaying(), state: e.ctx?.state };
    }),
  );
}
const avgEnergy = samples.reduce((a, s) => a + s.energy, 0) / samples.length;
const bassSpread = Math.max(...samples.map((s) => s.bass)) - Math.min(...samples.map((s) => s.bass));
const timeAdvanced = samples[samples.length - 1].time > samples[0].time + 0.5;
check('full mix drives the analyser', avgEnergy > 0.15, `avg energy=${avgEnergy.toFixed(3)}`);
check('visual levels are reactive (bass varies)', bassSpread > 0.03, `bass spread=${bassSpread.toFixed(3)}`);
check('playback clock advances', timeAdvanced);
// sample every animation frame for 1.5 s so short hi-hat transients are not missed
const hf = await page.evaluate(
  () =>
    new Promise((resolve) => {
      const e = window.__AURA__.audioEngine;
      let treble = 0;
      let highMid = 0;
      const t0 = performance.now();
      const tick = () => {
        const f = e.getFrame();
        treble = Math.max(treble, f.treble);
        highMid = Math.max(highMid, f.highMid);
        if (performance.now() - t0 < 1500) requestAnimationFrame(tick);
        else resolve({ treble, highMid });
      };
      requestAnimationFrame(tick);
    }),
);
check('high-frequency bands carry signal', hf.treble > 0.04 || hf.highMid > 0.1, `peak treble=${hf.treble.toFixed(3)}, highMid=${hf.highMid.toFixed(3)}`);

// --- scenes -------------------------------------------------------------------
await page.screenshot({ path: path.join(OUT, '01-solaris.png') });
check('solaris WebGL canvas mounted', (await page.locator('.solaris-canvas').count()) === 1);

await page.keyboard.press('2');
await sleep(3200);
check('key 2 → duo scene', (await page.getAttribute('.app', 'data-theme')) === 'duo');
check('duo renders both embedded scenes', (await page.locator('.duo .nebula.embedded').count()) === 1 && (await page.locator('.duo .ember.embedded').count()) === 1);
await page.screenshot({ path: path.join(OUT, '02-duo.png') });

await page.keyboard.press('3');
await sleep(3200);
check('key 3 → nebula scene', (await page.getAttribute('.app', 'data-theme')) === 'nebula');
const nbWords = await page.locator('.nb-word').count();
check('nebula renders kinetic word boxes', nbWords >= 2, `${nbWords} words`);
await page.screenshot({ path: path.join(OUT, '03-nebula.png') });

await page.keyboard.press('4');
await sleep(3200);
check('key 4 → ember scene', (await page.getAttribute('.app', 'data-theme')) === 'ember');
await page.screenshot({ path: path.join(OUT, '04-ember.png') });

await page.keyboard.press('5');
await sleep(3200);
check('key 5 → pablo scene', (await page.getAttribute('.app', 'data-theme')) === 'pablo');
check('luma panel is inside the viewport', await page.evaluate(() => {
  const el = document.querySelector('.luma');
  if (!el) return false;
  const r = el.getBoundingClientRect();
  return r.top >= 0 && r.bottom <= window.innerHeight + 1;
}));
await page.screenshot({ path: path.join(OUT, '05-pablo.png') });

// Luma panel: minimal mode toggle
await page.click('.luma-section .luma-toggle');
await sleep(1100);
check('Luma panel toggles minimal ambient mode', await page.evaluate(() => document.querySelector('.theme.pablo')?.classList.contains('pb-minimal')));
await page.screenshot({ path: path.join(OUT, '05b-pablo-minimal.png') });
await page.click('.luma-section .luma-toggle');
await sleep(500);

// Luma slider drives wallpaper live
const beforeBlur = await page.evaluate(() => getComputedStyle(document.querySelector('.pb-wallpaper')).filter);
await page.evaluate(() => {
  const inputs = document.querySelectorAll('.luma input[type=range]');
  const blur = inputs[2];
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  setter.call(blur, '8');
  blur.dispatchEvent(new Event('input', { bubbles: true }));
  blur.dispatchEvent(new Event('change', { bubbles: true }));
});
await sleep(500);
const afterBlur = await page.evaluate(() => getComputedStyle(document.querySelector('.pb-wallpaper')).filter);
check('Luma blur slider controls wallpaper CSS filter', beforeBlur !== afterBlur, `${beforeBlur} → ${afterBlur}`);
await page.evaluate(() => {
  const inputs = document.querySelectorAll('.luma input[type=range]');
  const blur = inputs[2];
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  setter.call(blur, '0');
  blur.dispatchEvent(new Event('input', { bubbles: true }));
});

// --- demo playlist: next track auto-switches scene --------------------------------
await page.keyboard.press('1');
await sleep(600);
await page.keyboard.press('n');
await sleep(1400);
const afterNext = await page.evaluate(() => {
  const s = window.__AURA__.player.state();
  return { demoIndex: s.demoIndex, title: s.track?.title, theme: document.querySelector('.app')?.getAttribute('data-theme'), lyricsSource: s.lyrics?.source };
});
check('N skips to next demo track ("Lavender Skies")', afterNext.demoIndex === 1 && afterNext.title === 'Lavender Skies', `index=${afterNext.demoIndex}, title=${afterNext.title}`);
check('auto-theme follows the demo track (→ Duo)', afterNext.theme === 'duo', `theme=${afterNext.theme}`);
await page.keyboard.press('p');
await sleep(1200);
const afterPrev = await page.evaluate(() => ({ demoIndex: window.__AURA__.player.state().demoIndex, theme: document.querySelector('.app')?.getAttribute('data-theme') }));
check('P returns to previous track & scene', afterPrev.demoIndex === 0 && afterPrev.theme === 'solaris', `index=${afterPrev.demoIndex}, theme=${afterPrev.theme}`);

// --- transport ----------------------------------------------------------------
await page.keyboard.press(' ');
await sleep(400);
check('Space pauses playback', (await page.evaluate(() => window.__AURA__.audioEngine.isPlaying())) === false);
await page.keyboard.press(' ');
await sleep(500);
check('Space resumes playback', (await page.evaluate(() => window.__AURA__.audioEngine.isPlaying())) === true);

// --- settings drawer ------------------------------------------------------------
await page.keyboard.press('s');
await sleep(700);
check('settings drawer opens with S', await page.evaluate(() => document.querySelector('.drawer')?.classList.contains('open')));
await page.screenshot({ path: path.join(OUT, '06-settings.png') });
await page.keyboard.press('Escape');
await sleep(400);

// --- local file + LRCLIB lyrics -------------------------------------------------
console.log('\n▶ Local file + LRCLIB synced lyrics');
await page.goto(`${BASE}/?debug=1`, { waitUntil: 'networkidle' });
await sleep(600);
await page.click('.start-enter');
await sleep(900);
await page.keyboard.press('3'); // nebula
await sleep(600);
await page.mouse.move(700, 400);
await sleep(300);
await page.click('.topbar-source');
await sleep(400);
await page.click('.source-tab[data-tab="file"]'); // Local file
await sleep(300);
const wav = writeToneWav(path.join(os.tmpdir(), 'Kanye West - Flashing Lights.wav'), 237, 8000);
await page.setInputFiles('.source-pane input[type=file]', wav);
let lrcOk = false;
for (let i = 0; i < 40; i++) {
  await sleep(300);
  const st = await page.evaluate(() => window.__AURA__.player.state());
  if (st.source === 'file' && (st.lyricsStatus === 'ok' || st.lyricsStatus === 'none')) {
    lrcOk = st.lyricsStatus === 'ok';
    break;
  }
}
check('local file starts playing', (await page.evaluate(() => window.__AURA__.audioEngine.mode)) === 'file');
check('synced lyrics fetched from LRCLIB', lrcOk, `status=${await page.evaluate(() => window.__AURA__.player.state().lyricsStatus)}`);
if (lrcOk) {
  await page.evaluate(() => window.__AURA__.player.seek(43.2));
  await sleep(3500);
  const txt = (await page.textContent('.nb-stack').catch(() => '')) || '';
  check('lyrics sync to playback position (≈0:43 → "She don’t believe…")', /she/i.test(txt) && /believe/i.test(txt), `displayed: "${txt.replace(/\s+/g, ' ').trim().slice(0, 60)}"`);
  await page.screenshot({ path: path.join(OUT, '09-local-file-lyrics.png') });
}
fs.rmSync(wav, { force: true });

// --- Navidrome / Subsonic source ---------------------------------------------------
console.log('\n▶ Navidrome (Subsonic API)');
const mockNd = await startMockSubsonic();
await page.mouse.move(700, 400);
await sleep(300);
await page.click('.topbar-source');
await sleep(450);
await page.click('.source-tab[data-tab="navidrome"]');
await sleep(350);
await page.fill('.nd-form input.text-input >> nth=0', `http://127.0.0.1:${mockNd.port}`);
await page.fill('.nd-form input.text-input >> nth=1', 'qa');
await page.fill('.nd-form input[type=password]', 'wrong-pass');
await page.click('.nd-actions button');
await sleep(1200);
const ndErr = (await page.textContent('.navidrome-setup .callout').catch(() => '')) || '';
check('Navidrome rejects wrong credentials (salted MD5 auth)', /username or password/i.test(ndErr), ndErr.slice(0, 60));
await page.fill('.nd-form input[type=password]', 'qa-pass');
await page.click('.nd-actions button');
await sleep(1600);
const ndItems = await page.locator('.nd-item').allTextContents();
check('Navidrome connects and lists the library', ndItems.length === 2 && ndItems.some((t) => t.includes('Flashing Lights')), `${ndItems.length} items`);
check('Navidrome status shows server identity', ((await page.textContent('.nd-status .spotify-status-sub').catch(() => '')) || '').includes('Subsonic API 1.16.1'));
await page.screenshot({ path: path.join(OUT, '12-navidrome-modal.png') });
await page.locator('.nd-item', { hasText: 'Flashing Lights' }).first().click();
await sleep(2800);
const ndPlay = await page.evaluate(() => {
  const s = window.__AURA__.player.state();
  const f = window.__AURA__.audioEngine.getFrame();
  return { source: s.source, title: s.track?.title, artist: s.track?.artist, hasCover: !!s.track?.coverUrl, lyricsStatus: s.lyricsStatus, lines: s.lyrics?.lines?.length || 0, playing: s.isPlaying, energy: f.energy };
});
check('Navidrome stream plays with real analyser signal (CORS)', ndPlay.source === 'navidrome' && ndPlay.title === 'Flashing Lights' && ndPlay.playing && ndPlay.energy > 0.01, `energy=${ndPlay.energy.toFixed(3)}`);
check('Navidrome track gets artwork + LRCLIB synced lyrics', ndPlay.hasCover && ndPlay.lyricsStatus === 'ok' && ndPlay.lines > 20, `lines=${ndPlay.lines}`);
await page.evaluate(() => window.__AURA__.player.seek(43.2));
await sleep(3300);
const ndTxt = (await page.textContent('.nb-stack').catch(() => '')) || '';
check('Navidrome playback syncs lyrics at ≈0:43 (Range seek)', /she/i.test(ndTxt) && /believe/i.test(ndTxt), `"${ndTxt.replace(/\s+/g, ' ').trim().slice(0, 46)}"`);
await page.screenshot({ path: path.join(OUT, '13-navidrome-playing.png') });
await page.keyboard.press('n');
await sleep(1800);
const ndNext = await page.evaluate(() => {
  const s = window.__AURA__.player.state();
  return { title: s.track?.title, idx: s.navidromeIndex, playing: s.isPlaying };
});
check('Navidrome queue advances with N', ndNext.title === 'Golden Hour' && ndNext.idx === 1 && ndNext.playing, JSON.stringify(ndNext));

// --- Reel overlay + end card -----------------------------------------------------
console.log('\n▶ Reel overlay & end card');
await page.keyboard.press('s');
await sleep(500);
const reelToggle = page.locator('.drawer .set-section', { hasText: 'Reel overlay' }).locator('.sw');
await reelToggle.scrollIntoViewIfNeeded();
await reelToggle.click();
await sleep(300);
const hookInput = page.locator('.drawer .set-field', { hasText: 'Hook caption' }).locator('input');
await hookInput.fill('Ok but can AURA do this?');
const handleInput = page.locator('.drawer .set-field', { hasText: 'Creator handle' }).locator('input');
await handleInput.fill('@AURA.WALLPAPER');
await page.keyboard.press('Escape');
await sleep(500);
await page.keyboard.press('4'); // ember
await sleep(2500);
check('reel hook caption rendered', (await page.textContent('.reel-hook')) === 'Ok but can AURA do this?');
check('reel handle rendered', (await page.textContent('.reel-handle'))?.includes('@AURA.WALLPAPER'));
await page.screenshot({ path: path.join(OUT, '10-reel-overlay.png') });
await page.keyboard.press('e');
await sleep(900);
check('end card opens with E', (await page.locator('.reel-endcard').count()) === 1);
await page.screenshot({ path: path.join(OUT, '11-reel-endcard.png') });
await page.keyboard.press('e');
await sleep(300);

// --- Spotify PKCE redirect ------------------------------------------------------
console.log('\n▶ Spotify OAuth PKCE');
await page.evaluate(() => localStorage.removeItem('aura.settings.v1'));
let authUrl = '';
await ctx.route('https://accounts.spotify.com/**', async (route) => {
  authUrl = route.request().url();
  await route.abort();
});
await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
await sleep(500);
await page.click('.start-choose'); // Choose a source
await sleep(500);
await page.click('.source-tab[data-tab="spotify"]');
await sleep(400);
check('Spotify tab opens from start overlay', (await page.textContent('.source-pane .pane-title')) === 'Spotify');
const redirectShown = await page.textContent('.copyfield code');
check('redirect URI displayed for Spotify dashboard', redirectShown === `${BASE}/`);
await page.fill('.source-pane .text-input', 'qa-fake-client-id');
await page.click('.source-pane .btn-primary');
await sleep(1200);
let parsed = null;
try {
  parsed = new URL(authUrl);
} catch {
  /* noop */
}
check('Connect redirects to accounts.spotify.com/authorize', parsed?.hostname === 'accounts.spotify.com' && parsed?.pathname === '/authorize', authUrl.slice(0, 70));
check('PKCE params present (S256 + scopes + redirect)', parsed?.searchParams.get('code_challenge_method') === 'S256' && (parsed?.searchParams.get('scope') || '').includes('user-read-playback-state') && parsed?.searchParams.get('response_type') === 'code' && parsed?.searchParams.get('client_id') === 'qa-fake-client-id');
await ctx.unroute('https://accounts.spotify.com/**');

// --- transition screenshots ------------------------------------------------------
await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
await sleep(400);
mockNd.server.close();
await ctx.close();

// ============================================================================
// MOBILE PASS (390×844)
// ============================================================================
console.log('\n▶ Mobile 390×844');
const mctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const mp = await mctx.newPage();
attachLogs(mp, 'mobile');
await mp.goto(`${BASE}/?debug=1`, { waitUntil: 'networkidle' });
await sleep(1000);
await mp.screenshot({ path: path.join(OUT, '20-mobile-start.png') });
await mp.click('.start-enter');
await sleep(2200);
for (const [key, name] of [['1', '21-mobile-solaris'], ['2', '22-mobile-duo'], ['3', '23-mobile-nebula'], ['4', '24-mobile-ember'], ['5', '25-mobile-pablo']]) {
  await mp.keyboard.press(key);
  await sleep(2200);
  await mp.screenshot({ path: path.join(OUT, `${name}.png`) });
  const overflow = await mp.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check(`mobile ${name.slice(3)} has no horizontal overflow`, overflow <= 1, `overflow=${overflow}px`);
}
await mp.keyboard.press('s');
await sleep(600);
await mp.screenshot({ path: path.join(OUT, '26-mobile-settings.png') });
await mp.keyboard.press('Escape');
await mctx.close();

// ============================================================================
// WALLPAPER MODE (?wallpaper=1)
// ============================================================================
console.log('\n▶ Wallpaper mode (?wallpaper=1)');
const wctx = await browser.newContext({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 });
const wp = await wctx.newPage();
attachLogs(wp, 'wallpaper');
await wp.goto(`${BASE}/?wallpaper=1&debug=1`, { waitUntil: 'load' });
await sleep(2800);
const wInfo = await wp.evaluate(() => {
  const s = window.__AURA__.player.state();
  const e = window.__AURA__.audioEngine;
  const f = e.getFrame();
  return { ready: s.ready, source: s.source, muted: s.muted, title: document.title, overlay: !!document.querySelector('.start-overlay'), topbar: !!document.querySelector('.topbar'), dock: !!document.querySelector('.dock'), playing: e.isPlaying(), mode: e.mode, energy: f.energy, theme: document.querySelector('.app')?.getAttribute('data-theme') };
});
check('wallpaper mode auto-starts with no overlay and no app chrome', wInfo.ready && !wInfo.overlay && !wInfo.topbar && !wInfo.dock && wInfo.source === 'demo' && wInfo.title === 'AURA Wallpaper', JSON.stringify({ ready: wInfo.ready, source: wInfo.source, title: wInfo.title }));
check('wallpaper demo is muted by default', wInfo.muted === true);
const wSpec = await wp.evaluate(
  () =>
    new Promise((resolve) => {
      const e = window.__AURA__.audioEngine;
      let maxB = 0;
      let maxT = 0;
      const t0 = performance.now();
      const tick = () => {
        const f = e.getFrame();
        maxB = Math.max(maxB, f.bass);
        maxT = Math.max(maxT, f.treble);
        if (performance.now() - t0 < 9000) requestAnimationFrame(tick);
        else resolve({ maxB, maxT, energy: f.energy, playing: e.isPlaying() });
      };
      requestAnimationFrame(tick);
    }),
);
check('wallpaper stays audio-reactive with muted speakers (analyser tapped pre-volume)', wInfo.playing && wSpec.playing && wSpec.maxB > 0.35, `peak bass=${wSpec.maxB.toFixed(2)}, treble=${wSpec.maxT.toFixed(2)}`);
await wp.screenshot({ path: path.join(OUT, '14-wallpaper-mode.png') });

// Esc held ~2s while the wallpaper window has focus → DISMISS title marker for the GNOME extension
await wp.keyboard.press('Escape');
await sleep(500);
const titleShort = await wp.title();
check('wallpaper mode: a short Esc press keeps the wallpaper', titleShort === 'AURA Wallpaper', titleShort);
await wp.keyboard.down('Escape');
await sleep(2300);
const titleHold = await wp.title();
await wp.keyboard.up('Escape');
check('wallpaper mode: holding Esc ~2s sets the DISMISS marker (extension removes the wallpaper)', titleHold.includes('DISMISS') && titleHold.startsWith('AURA Wallpaper'), titleHold);
await wctx.close();

await browser.close();
if (server) {
  try {
    server.kill('SIGTERM');
  } catch {
    /* noop */
  }
}

console.log('\n── Console / page errors ──');
if (BAD_CONSOLE.length === 0) console.log('  ✓ none');
else BAD_CONSOLE.forEach((l) => console.log('  ✗ ' + l));
check('no console errors or page exceptions', BAD_CONSOLE.length === 0, `${BAD_CONSOLE.length} errors`);

const passed = results.filter((r) => r.ok).length;
console.log(`\n${failures === 0 ? '✅ ALL PASS' : '❌ FAILURES'} — ${passed}/${results.length} checks passed. Screenshots in ./qa-shots`);
process.exit(failures === 0 ? 0 : 1);
