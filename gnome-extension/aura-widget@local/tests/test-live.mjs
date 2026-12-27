// Integration checks run with gjs against the live session bus + LRCLIB.
//   GI_TYPELIB_PATH=/usr/lib/gnome-shell:/usr/lib/x86_64-linux-gnu/gnome-shell:/usr/lib/x86_64-linux-gnu/mutter-51:/usr/lib/x86_64-linux-gnu/girepository-1.0 \
//   LD_LIBRARY_PATH=/usr/lib/gnome-shell:/usr/lib/x86_64-linux-gnu/mutter-51 \
//   XDG_RUNTIME_DIR=/run/user/1000 DBUS_SESSION_BUS_ADDRESS=unix:path=/run/user/1000/bus \
//   gjs -m tests/test-live.mjs
import GLib from 'gi://GLib';

import { MprisWatcher } from '../mpris.js';
import { LyricsService, pickBestCandidate } from '../lrclib.js';
import { parseLrc } from '../lrc.js';
import { lyricFrame, buildLineMarkup, escapeMarkup } from '../model.js';

const mode = ARGV[0] || 'all';
const loop = new GLib.MainLoop(null, false);
let failed = 0;
function check(name, cond, detail = '') {
  print(`${cond ? '  ok  ' : '  FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
  if (!cond) failed++;
}

// ------------------------------------------------------------------ pure markup helpers
if (mode === 'all' || mode === 'markup') {
  const doc = parseLrc('[00:00.00]Rock & <roll> "tonight"\n[00:04.00]Next line', 12000);
  check('markup escapes special chars', buildLineMarkup(doc.lines[0], 2).includes('&amp;') && buildLineMarkup(doc.lines[0], 2).includes('&lt;roll&gt;'));
  check('markup has dim upcoming words', buildLineMarkup(doc.lines[0], 2).includes('alpha="42%"'));
  check('escapeMarkup', escapeMarkup('a<b>&"c"') === 'a&lt;b&gt;&amp;&quot;c&quot;');
  const f0 = lyricFrame(doc, -5);
  check('frame before first shows next only', f0 && f0.curMarkup === '' && f0.next === 'Rock & <roll> "tonight"', JSON.stringify(f0));
  const f1 = lyricFrame(doc, 100);
  check('frame at start lights one word', f1 && f1.curMarkup.split('alpha="42%"').length - 1 === 3 && f1.curMarkup.split('<span').length - 1 === 4, f1 ? f1.key : 'null');
  const f2 = lyricFrame(doc, 3999);
  check('frame near line end lights all words', f2 && !f2.curMarkup.includes('alpha='), f2 ? f2.key : 'null');
  const f3 = lyricFrame(doc, 4000);
  check('frame at next line', f3 && f3.prev === 'Rock & <roll> "tonight"' && f3.next === '', JSON.stringify(f3 && f3.key));
  check('frame of empty doc is null', lyricFrame({ lines: [] }, 0) === null);
}

// ------------------------------------------------------------------ candidate scoring
if (mode === 'all' || mode === 'score') {
  const list = [
    { trackName: 'Creep', artistName: 'Radiohead', albumName: 'Pablo Honey', duration: 238, syncedLyrics: '[00:01.00]x' },
    { trackName: 'Creep (Acoustic)', artistName: 'Radiohead', albumName: 'Pablo Honey', duration: 220, syncedLyrics: '[00:01.00]y' },
    { trackName: 'Creepin', artistName: 'Metro Boomin', albumName: 'Heroes', duration: 238, syncedLyrics: '[00:01.00]z' },
    { trackName: 'Creep', artistName: 'Radiohead', albumName: 'Pablo Honey', duration: 238, syncedLyrics: null },
  ];
  const pick = pickBestCandidate(list, { artist: 'Radiohead', title: 'Creep', album: 'Pablo Honey', durationSec: 238 });
  check('pickBestCandidate picks the exact synced match', pick && pick.syncedLyrics === '[00:01.00]x');
  const pickNone = pickBestCandidate([list[2]], { artist: 'Radiohead', title: 'Creep', album: 'Pablo Honey', durationSec: 238 });
  check('pickBestCandidate rejects unrelated title', pickNone === null);
}

// ------------------------------------------------------------------ MPRIS (live)
if (mode === 'all' || mode === 'mpris') {
  const watcher = new MprisWatcher({ log: m => print('    mpris log: ' + m) });
  let state = null;
  let done = false;
  watcher.poll(s => {
    state = s;
    done = true;
    loop.quit();
  });
  GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 6, () => {
    loop.quit();
    return false;
  });
  loop.run();
  check('MPRIS poll answered', done);
  if (state) {
    print(`    player=${state.player} status=${state.status} title="${state.title}" artist="${state.artist}" album="${state.album}" dur=${Math.round(state.durationMs)}ms pos=${Math.round(state.positionMs)}ms`);
    check('MPRIS state has title + artist', state.title.length > 0 && state.artist.length > 0);
    check('MPRIS state has duration and position', state.durationMs > 0 && state.positionMs >= 0);
  } else {
    print('    (no MPRIS player answered — Spotify desktop might not be running)');
  }
}

// ------------------------------------------------------------------ LRCLIB (live)
if (mode === 'all' || mode === 'lrclib') {
  const svc = new LyricsService({ log: m => print('    lrclib log: ' + m) });
  let doc = null;
  let err = null;
  let done = false;
  svc.lookup({ artist: 'Radiohead', title: 'Creep', album: 'Pablo Honey', durationSec: 238 }, (d, e) => {
    doc = d;
    err = e;
    done = true;
    loop.quit();
  });
  GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 15, () => {
    loop.quit();
    return false;
  });
  loop.run();
  check('LRCLIB lookup Creep answered', done, err ? String(err) : '');
  check('Creep has synced lines', !!doc && doc.lines.length > 20, doc ? `${doc.lines.length} lines` : 'null');
  if (doc) {
    print(`    first line @${doc.lines[0].start}ms: "${doc.lines[0].text}" (${doc.lines[0].words.length} words)`);
    const mid = doc.lines[24];
    if (mid) print(`    line #24 @${mid.start}ms: "${mid.text}"`);
    const fr = lyricFrame(doc, doc.lines[0].start + 300);
    check('lyricFrame works on real lyrics', !!fr && fr.curMarkup.includes('span'), fr ? fr.key : 'null');
  }
  // disk cache round-trip: a fresh service must answer synchronously from the cache
  const svc2 = new LyricsService();
  let cached = null;
  let sync = false;
  svc2.lookup({ artist: 'Radiohead', title: 'Creep', album: 'Pablo Honey', durationSec: 238 }, d => {
    cached = d;
    sync = true;
    loop.quit();
  });
  check('second lookup served synchronously from disk cache', sync && !!cached && cached.lines.length === (doc ? doc.lines.length : -1));
  svc.destroy();
  svc2.destroy();
}

print(failed === 0 ? 'OK' : `FAILED (${failed})`);
if (failed > 0) imports.system.exit(1);
