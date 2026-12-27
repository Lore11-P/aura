// Deterministic tests for tools/aura-hub/aura.js, driven by tests/test-aura.sh.
//
// Every path lives under TEST_ROOT (a throwaway mktemp dir); HOME and
// XDG_CONFIG_HOME point inside it and GSETTINGS_BACKEND=memory is exported, so
// the real ~/.config/aura, dconf and Aura session are never read or touched.
// The only `aura` executable used is a fake shell script under TEST_ROOT.

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import system from 'system';
import {
  auraConfigPath,
  gnomeWallpaperPath,
  readAuraConfig,
  readGnomeWallpaper,
  listWallpapers,
  getCurrentWallpaper,
  auraBinary,
  runAura,
  applyWallpaper,
  nextWallpaper,
  prevWallpaper,
  togglePause,
  stopWallpaper,
  launchAuraApp,
} from '../aura.js';

const START = Number(GLib.getenv('TEST_START') || '0') || 0;
const ROOT = GLib.getenv('TEST_ROOT') || '';
const PHASE = ARGV[0] || '';
const pathOf = (...parts) => GLib.build_filenamev([ROOT, ...parts]);

let count = 0;
let failed = 0;

function check(desc, cond, detail = '') {
  count++;
  if (cond) {
    print(`ok ${START + count} - ${desc}`);
  } else {
    failed++;
    print(`not ok ${START + count} - ${desc}`);
    if (detail) print(`#   ${detail}`);
  }
}

function jsonEq(desc, got, want) {
  const gotText = JSON.stringify(got);
  const wantText = JSON.stringify(want);
  check(desc, gotText === wantText, gotText === wantText ? '' : `expected ${wantText}, got ${gotText}`);
}

// ------------------------------------------------------------------ paths / config

function phasePaths() {
  const xdg = GLib.getenv('XDG_CONFIG_HOME');
  jsonEq('auraConfigPath() is $XDG_CONFIG_HOME/aura/config.json',
    auraConfigPath(), GLib.build_filenamev([xdg, 'aura', 'config.json']));
  jsonEq('gnomeWallpaperPath() is $XDG_CONFIG_HOME/aura/gnome-wallpaper.json',
    gnomeWallpaperPath(), GLib.build_filenamev([xdg, 'aura', 'gnome-wallpaper.json']));

  const cfg = readAuraConfig();
  check('readAuraConfig() parses config.json', cfg !== null && typeof cfg === 'object' && !Array.isArray(cfg),
    JSON.stringify(cfg));
  jsonEq('readAuraConfig() preserves dirs, favorites, hidden and custom_videos',
    [cfg.dirs, cfg.favorites, cfg.hidden, cfg.custom_videos],
    [
      [pathOf('lib1'), `${pathOf('lib1')}/`, pathOf('lib2'), pathOf('missing-dir')],
      [pathOf('lib2', 'favorite_pic.png')],
      [pathOf('lib1', 'hidden_listed.png')],
      [pathOf('custom', 'custom_clip.mp4'), pathOf('lib2', 'trailer_final.mov'), pathOf('custom', 'missing.mp4')],
    ]);
  jsonEq('readGnomeWallpaper() returns {} when the file is missing', readGnomeWallpaper(), {});
}

// ------------------------------------------------------------------ library scan

function phaseList() {
  const items = listWallpapers();
  const expected = [
    { rel: ['lib2', 'favorite_pic.png'], name: 'favorite pic', isVideo: false, favorite: true },
    { rel: ['lib1', 'Alpha_One.JPG'], name: 'Alpha One', isVideo: false, favorite: false },
    { rel: ['lib2', 'Beach_Day.jpeg'], name: 'Beach Day', isVideo: false, favorite: false },
    { rel: ['custom', 'custom_clip.mp4'], name: 'custom clip', isVideo: true, favorite: false },
    { rel: ['lib1', 'sub', 'deep_video.mkv'], name: 'deep video', isVideo: true, favorite: false },
    { rel: ['lib1', 'dup.png'], name: 'dup', isVideo: false, favorite: false },
    { rel: ['lib2', 'Dup.jpg'], name: 'Dup', isVideo: false, favorite: false },
    { rel: ['lib1', 'my_clip.webm'], name: 'my clip', isVideo: true, favorite: false },
    { rel: ['lib1', 'sunset.webp'], name: 'sunset', isVideo: false, favorite: false },
    { rel: ['lib2', 'trailer_final.mov'], name: 'trailer final', isVideo: true, favorite: false },
    { rel: ['lib1', 'zebra.mp4'], name: 'zebra', isVideo: true, favorite: false },
  ];
  const expectedPaths = expected.map((entry) => pathOf(...entry.rel));

  jsonEq('listWallpapers() returns expected paths in order (favorites first, then name, then path)',
    items.map((item) => item.path), expectedPaths);
  jsonEq('listWallpapers() derives names, isVideo and favorite flags',
    items.map((item) => ({ name: item.name, isVideo: item.isVideo, favorite: item.favorite })),
    expected.map(({ name, isVideo, favorite }) => ({ name, isVideo, favorite })));
  jsonEq('listWallpapers() items expose exactly {path,name,isVideo,favorite,sizeBytes}',
    items.map((item) => Object.keys(item).sort()),
    expected.map(() => ['favorite', 'isVideo', 'name', 'path', 'sizeBytes']));
  check('listWallpapers() reports real file sizes (Alpha_One.JPG is 5 bytes)',
    items.length === 11 && items[1].sizeBytes === 5, JSON.stringify(items.map((item) => item.sizeBytes)));
  check('listWallpapers() reports numeric sizeBytes for every item',
    items.every((item) => typeof item.sizeBytes === 'number' && item.sizeBytes >= 0));

  const paths = items.map((item) => item.path);
  const excluded = [
    ['lib1', 'hidden_listed.png'],
    ['lib1', '.hidden_dot.mp4'],
    ['lib1', 'notes.txt'],
    ['lib1', 'fake_dir.mp4'],
    ['lib1', 'sub', '.secret', 'nope.mp4'],
    ['lib1', 'link_to_zebra.mp4'],
    ['lib1', 'sub', 'loop'],
    ['custom', 'missing.mp4'],
  ].map((rel) => pathOf(...rel));
  const leaked = paths.filter((path) => excluded.includes(path));
  check('listWallpapers() excludes dotfiles, hidden entries, unsupported files, non-regular files, symlinks and missing dirs',
    leaked.length === 0, `unexpected: ${leaked.join(', ')}`);
  check('listWallpapers() dedupes repeated dirs and custom_videos overlaps',
    new Set(paths).size === paths.length && paths.filter((path) => path === pathOf('lib2', 'trailer_final.mov')).length === 1,
    `count=${paths.length} unique=${new Set(paths).size}`);
  check('listWallpapers() tolerates a missing directory and returns 11 entries', items.length === 11, `got ${items.length}`);

  jsonEq('listWallpapers(3) caps to the first 3 entries (favorite then alphabetical)',
    listWallpapers(3).map((item) => item.name), ['favorite pic', 'Alpha One', 'Beach Day']);
  jsonEq('listWallpapers(1) returns only the favorite', listWallpapers(1).map((item) => item.name), ['favorite pic']);
  jsonEq('listWallpapers(0) returns []', listWallpapers(0), []);
  jsonEq('listWallpapers(-5) returns []', listWallpapers(-5), []);
  jsonEq('listWallpapers(999) returns all 11 entries', listWallpapers(999).length, 11);
  check('listWallpapers(undefined) applies the default cap', listWallpapers(undefined).length === 11);
}

function phaseEmpty() {
  jsonEq('readAuraConfig() returns {} when config.json is missing or invalid', readAuraConfig(), {});
  jsonEq('readGnomeWallpaper() returns {} when gnome-wallpaper.json is missing or invalid', readGnomeWallpaper(), {});
  jsonEq('listWallpapers() returns [] without a usable config', listWallpapers(), []);
  jsonEq('getCurrentWallpaper() returns null without a usable config', getCurrentWallpaper(), null);
}

function phaseWeird() {
  const cfg = readAuraConfig();
  check('readAuraConfig() still returns the object when fields have wrong types',
    cfg !== null && typeof cfg === 'object' && cfg.dirs === 'nope', JSON.stringify(cfg));
  jsonEq('listWallpapers() tolerates malformed dirs/custom_videos/hidden/favorites', listWallpapers(), []);
  jsonEq('getCurrentWallpaper() tolerates malformed current/wallpapers', getCurrentWallpaper(), null);
}

// ------------------------------------------------------------------ current wallpaper

function phaseCurrent() {
  const label = GLib.getenv('EXPECT_LABEL') || 'scenario';
  const expectedPath = GLib.getenv('EXPECT_PATH') || '';
  const expectedName = GLib.getenv('EXPECT_NAME') || '';
  const expectedVideo = GLib.getenv('EXPECT_VIDEO') === '1';
  const current = getCurrentWallpaper();

  if (!expectedPath) {
    check(`getCurrentWallpaper() returns null (${label})`, current === null, JSON.stringify(current));
    return;
  }

  check(`getCurrentWallpaper() picks the right path (${label})`,
    current !== null && current.path === expectedPath,
    current ? `expected ${expectedPath}, got ${current.path}` : 'got null');
  if (!current) return;
  check(`getCurrentWallpaper() derives the name (${label})`, current.name === expectedName,
    `expected ${JSON.stringify(expectedName)}, got ${JSON.stringify(current.name)}`);
  check(`getCurrentWallpaper() derives isVideo (${label})`, current.isVideo === expectedVideo,
    `expected ${expectedVideo}, got ${current.isVideo}`);
  jsonEq(`getCurrentWallpaper() defaults to playing=true, paused=false, reasons=[] (${label})`,
    [current.playing, current.paused, current.reasons], [true, false, []]);
  jsonEq(`getCurrentWallpaper() exposes exactly {path,name,isVideo,playing,paused,reasons} (${label})`,
    Object.keys(current).sort(), ['isVideo', 'name', 'path', 'paused', 'playing', 'reasons']);
}

// ------------------------------------------------------------------ extension settings (schema)

function homePath(...parts) {
  return GLib.build_filenamev([GLib.get_home_dir(), ...parts]);
}

function schemaSettings() {
  const dir = homePath('.local', 'share', 'gnome-shell', 'extensions',
    'aura-wallpaper@antwny.github.io', 'schemas');
  const source = Gio.SettingsSchemaSource.new_from_directory(
    dir, Gio.SettingsSchemaSource.get_default(), false);
  const schema = source.lookup('io.github.antwny.aura.wallpaper', true);
  return new Gio.Settings({ settings_schema: schema });
}

function setCurrentViaGnomeWallpaper(path) {
  const file = GLib.build_filenamev([GLib.getenv('XDG_CONFIG_HOME'), 'aura', 'gnome-wallpaper.json']);
  GLib.mkdir_with_parents(GLib.path_get_dirname(file), 0o755);
  GLib.file_set_contents(file, JSON.stringify({ outputs: { '*': { path } } }));
}

function setPlayback(settings, runtime, reasons) {
  const encode = (value) => (typeof value === 'string' ? value : JSON.stringify(value));
  settings.set_string('runtime', encode(runtime));
  settings.set_string('pause-reasons', encode(reasons));
}

function phaseSchema() {
  const settings = schemaSettings();
  const p1 = pathOf('lib1', 'zebra.mp4');
  const p2 = pathOf('lib2', 'Beach_Day.jpeg');
  const p3 = pathOf('custom', 'custom_clip.mp4');

  // Matching output is found by path, not by object order; reasons use its connector.
  setPlayback(settings,
    { outputs: { 'HDMI-1': { path: p1, playing: false }, '*': { path: p2, playing: true } } },
    { 'HDMI-1': ['manual', 'game'], '*': ['battery'] });
  setCurrentViaGnomeWallpaper(p1);
  let cur = getCurrentWallpaper();
  check('schema: output matched by path supplies playing=false -> paused=true',
    cur !== null && cur.playing === false && cur.paused === true, JSON.stringify(cur));
  jsonEq('schema: reasons come from the matching connector', cur ? cur.reasons : null, ['manual', 'game']);

  setCurrentViaGnomeWallpaper(p2);
  cur = getCurrentWallpaper();
  check('schema: wildcard output supplies playing=true -> paused=false',
    cur !== null && cur.playing === true && cur.paused === false, JSON.stringify(cur));
  jsonEq('schema: reasons come from the wildcard connector', cur ? cur.reasons : null, ['battery']);

  // Current path not present in runtime: fall back to the first object output.
  setCurrentViaGnomeWallpaper(p3);
  cur = getCurrentWallpaper();
  check('schema: unmatched path falls back to the first object output',
    cur !== null && cur.playing === false && cur.paused === true, JSON.stringify(cur));
  jsonEq('schema: unmatched path uses the fallback output connector reasons',
    cur ? cur.reasons : null, ['manual', 'game']);

  // No boolean `playing` -> defaults to true; missing connector in reasons -> '*'.
  setPlayback(settings,
    { outputs: { 'DP-1': { path: p1 } } },
    { '*': ['battery'] });
  setCurrentViaGnomeWallpaper(p1);
  cur = getCurrentWallpaper();
  check('schema: entry without boolean playing defaults to playing=true',
    cur !== null && cur.playing === true && cur.paused === false, JSON.stringify(cur));
  jsonEq('schema: reasons fall back to the wildcard connector', cur ? cur.reasons : null, ['battery']);

  setPlayback(settings,
    { outputs: { 'DP-1': { path: p1, playing: 'yes' } } },
    {});
  cur = getCurrentWallpaper();
  check('schema: non-boolean playing defaults to playing=true',
    cur !== null && cur.playing === true && cur.paused === false, JSON.stringify(cur));
  jsonEq('schema: reasons fall back to [] when no connector matches', cur ? cur.reasons : null, []);

  setPlayback(settings,
    { outputs: { 'DP-1': { path: p1, playing: false } } },
    { 'DP-1': ['manual'] });
  cur = getCurrentWallpaper();
  check('schema: explicit playing=false with its own connector pauses',
    cur !== null && cur.playing === false && cur.paused === true, JSON.stringify(cur));
  jsonEq('schema: single connector reasons are returned as-is', cur ? cur.reasons : null, ['manual']);

  // Invalid JSON in GSettings never throws: defaults apply.
  setPlayback(settings, 'not-json', '{broken');
  cur = getCurrentWallpaper();
  check('schema: invalid runtime/pause-reasons JSON falls back to playing defaults',
    cur !== null && cur.playing === true && cur.paused === false, JSON.stringify(cur));
  jsonEq('schema: invalid pause-reasons JSON falls back to []', cur ? cur.reasons : null, []);
}

// ------------------------------------------------------------------ aura binary / subprocess

const logPath = () => GLib.getenv('FAKE_AURA_LOG');

function resetLog() {
  GLib.file_set_contents(logPath(), '');
}

function readLog() {
  try {
    const [ok, bytes] = GLib.file_get_contents(logPath());
    return ok && bytes ? new TextDecoder('utf-8').decode(bytes) : '';
  } catch (e) {
    return '';
  }
}

function logBlock(...args) {
  let text = 'CALL\n';
  for (const arg of args) text += `ARG:${arg}\n`;
  return text;
}

/** Runs startFn(cb) inside a main loop and reports how many times cb was called. */
function callAsync(startFn, timeoutMs = 5000) {
  const loop = GLib.MainLoop.new(null, false);
  const result = { calls: 0, value: null, timedOut: false, threw: '' };
  let guardId = 0;
  let settleId = 0;

  guardId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, timeoutMs, () => {
    guardId = 0;
    result.timedOut = true;
    loop.quit();
    return false;
  });

  try {
    startFn((value) => {
      result.calls++;
      result.value = value;
      if (result.calls === 1) {
        // Wait briefly so a wrongly duplicated callback would be observed.
        settleId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 60, () => {
          settleId = 0;
          loop.quit();
          return false;
        });
      }
    });
  } catch (e) {
    result.threw = String(e && e.message ? e.message : e);
    loop.quit();
  }

  loop.run();
  if (guardId) GLib.source_remove(guardId);
  if (settleId) GLib.source_remove(settleId);
  return result;
}

function checkRun(label, res, wantOk) {
  check(`${label}: callback invoked exactly once`,
    res.calls === 1 && !res.timedOut && !res.threw,
    `calls=${res.calls} timedOut=${res.timedOut}${res.threw ? ` threw=${res.threw}` : ''}`);
  const value = res.value || {};
  check(`${label}: ok === ${wantOk}`, value.ok === wantOk, JSON.stringify(res.value));
  return value;
}

function waitForLog(predicate, timeoutMs) {
  const loop = GLib.MainLoop.new(null, false);
  const deadline = GLib.get_monotonic_time() + timeoutMs * 1000;
  let pollId = 0;
  pollId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 20, () => {
    if (predicate(readLog()) || GLib.get_monotonic_time() >= deadline) {
      pollId = 0;
      loop.quit();
      return false;
    }
    return true;
  });
  loop.run();
  if (pollId) GLib.source_remove(pollId);
  return readLog();
}

function phaseMissingBin() {
  const configured = GLib.getenv('AURA_BIN');
  check('auraBinary() returns the AURA_BIN override as-is', auraBinary() === configured && configured !== '',
    `got ${JSON.stringify(auraBinary())}`);

  const res = callAsync((cb) => runAura(['next'], cb));
  const value = checkRun('runAura with nonexistent AURA_BIN', res, false);
  check('runAura with nonexistent AURA_BIN: stdout is empty', value.stdout === '', JSON.stringify(value.stdout));
  check('runAura with nonexistent AURA_BIN: stderr is non-empty',
    typeof value.stderr === 'string' && value.stderr.length > 0, JSON.stringify(value.stderr));

  check('launchAuraApp() returns false when the spawn fails', launchAuraApp() === false);
}

function phaseNoBin() {
  check('auraBinary() returns null when AURA_BIN, PATH and ~/.local/bin have no aura',
    auraBinary() === null, `got ${JSON.stringify(auraBinary())}`);

  const res = callAsync((cb) => runAura(['next'], cb));
  const value = checkRun('runAura without an aura binary', res, false);
  jsonEq('runAura without an aura binary reports "aura non trovato"',
    [value.stdout, value.stderr], ['', 'aura non trovato']);

  const resNext = callAsync((cb) => nextWallpaper(cb));
  const valueNext = checkRun('nextWallpaper without an aura binary', resNext, false);
  jsonEq('nextWallpaper without an aura binary reports the same error',
    [valueNext.stdout, valueNext.stderr], ['', 'aura non trovato']);

  check('launchAuraApp() returns false without an aura binary', launchAuraApp() === false);
}

function phaseBinary() {
  const expected = GLib.getenv('EXPECT_BIN') || '';
  check(`auraBinary() resolves ${expected}`, expected !== '' && auraBinary() === expected,
    `got ${JSON.stringify(auraBinary())}`);
}

function phaseCli() {
  const fakeBin = GLib.getenv('EXPECT_BIN') || '';
  check('auraBinary() prefers AURA_BIN', auraBinary() === fakeBin, String(auraBinary()));

  const wp = pathOf('lib 1', 'clip one.mp4');
  const calls = [
    { label: 'applyWallpaper(path)', start: (cb) => applyWallpaper(wp, cb), args: ['apply', wp] },
    { label: 'nextWallpaper()', start: (cb) => nextWallpaper(cb), args: ['next'] },
    { label: 'prevWallpaper()', start: (cb) => prevWallpaper(cb), args: ['prev'] },
    { label: 'togglePause()', start: (cb) => togglePause(cb), args: ['toggle-pause'] },
    { label: 'stopWallpaper()', start: (cb) => stopWallpaper(cb), args: ['stop'] },
  ];

  for (const { label, start, args } of calls) {
    resetLog();
    const res = callAsync(start);
    const value = checkRun(label, res, true);
    check(`${label}: stdout is passed through`, value.stdout === 'fake-aura stdout\n', JSON.stringify(value.stdout));
    check(`${label}: stderr is empty on success`, value.stderr === '', JSON.stringify(value.stderr));
    jsonEq(`${label}: aura receives ${JSON.stringify(args)}`, readLog(), logBlock(...args));
  }

  // Extra arguments must be forwarded verbatim, without shell splitting.
  resetLog();
  const resArgs = callAsync((cb) => runAura(['apply', '/tmp/with space/a b.mp4', '--dry-run'], cb));
  checkRun('runAura with multiple arguments', resArgs, true);
  jsonEq('runAura forwards arguments verbatim', readLog(),
    logBlock('apply', '/tmp/with space/a b.mp4', '--dry-run'));

  // launchAuraApp: detached spawn, no arguments, no waiting.
  resetLog();
  const launched = launchAuraApp();
  check('launchAuraApp() returns true when the binary spawns', launched === true);
  const launchedLog = waitForLog((text) => text === logBlock(), 3000);
  jsonEq('launchAuraApp() runs aura with no arguments', launchedLog, logBlock());

  // Failing exit code: ok=false, stderr passed through, arguments still logged.
  const failBin = pathOf('bin', 'fake-aura-fail');
  GLib.setenv('AURA_BIN', failBin, true);
  check('auraBinary() follows AURA_BIN changes', auraBinary() === failBin, String(auraBinary()));
  resetLog();
  const resFail = callAsync((cb) => runAura(['next'], cb));
  const valueFail = checkRun('runAura with exit code 7', resFail, false);
  check('runAura with exit code 7: stdout is empty', valueFail.stdout === '', JSON.stringify(valueFail.stdout));
  check('runAura with exit code 7: stderr is passed through',
    valueFail.stderr === 'fake-aura failed\n', JSON.stringify(valueFail.stderr));
  jsonEq('runAura with exit code 7: aura still received the arguments', readLog(), logBlock('next'));

  // Spawn failure: ok=false, empty stdout, non-empty stderr, callback once.
  GLib.setenv('AURA_BIN', '/nonexistent/aura', true);
  const resSpawn = callAsync((cb) => runAura(['next'], cb));
  const valueSpawn = checkRun('runAura with spawn failure', resSpawn, false);
  check('runAura with spawn failure: stdout is empty', valueSpawn.stdout === '', JSON.stringify(valueSpawn.stdout));
  check('runAura with spawn failure: stderr explains the failure',
    typeof valueSpawn.stderr === 'string' && valueSpawn.stderr.length > 0, JSON.stringify(valueSpawn.stderr));

  let threwWithoutCallback = false;
  try {
    runAura(['next']);
  } catch (e) {
    threwWithoutCallback = true;
  }
  check('runAura without a callback does not throw', !threwWithoutCallback);
}

// ------------------------------------------------------------------ dispatch

const PHASES = {
  'paths': phasePaths,
  'list': phaseList,
  'empty': phaseEmpty,
  'weird': phaseWeird,
  'current': phaseCurrent,
  'schema': phaseSchema,
  'run-missing-bin': phaseMissingBin,
  'run-no-bin': phaseNoBin,
  'binary': phaseBinary,
  'cli': phaseCli,
};

const phaseFn = PHASES[PHASE];
if (!phaseFn) {
  printerr(`unknown test phase: ${PHASE}`);
  system.exit(2);
}

try {
  phaseFn();
} catch (e) {
  count++;
  failed++;
  print(`not ok ${START + count} - [${PHASE}] threw: ${e && e.message ? e.message : e}`);
  if (e && e.stack) print(`#   ${String(e.stack).split('\n').join('\n#   ')}`);
}

if (count === 0) {
  count++;
  failed++;
  print(`not ok ${START + count} - [${PHASE}] no checks ran`);
}

print(`# phase ${PHASE}: ${count - failed} passed, ${failed} failed`);
system.exit(failed > 0 ? 1 : 0);
