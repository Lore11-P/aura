// Deterministic tests for the pure MPRIS parser and the unknown-action path.
// Run: gjs -m tools/aura-hub/tests/test-spotify.mjs
// Never touches the real Spotify instance: unknown actions are answered
// before any D-Bus call, and poll/real control calls are not exercised here.

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import System from 'system';

import { parseMprisProps, SpotifyMpris } from '../spotify.js';

let passed = 0;
let failed = 0;

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

function show(value) {
  if (typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'number' && !Number.isFinite(value)) return String(value);
  if (value === undefined) return 'undefined';
  try {
    const json = JSON.stringify(value);
    return json === undefined ? String(value) : json;
  } catch (e) {
    return String(value);
  }
}

function same(a, b) {
  if (Object.is(a, b)) return true;
  if (a === null || b === null) return false;
  if (typeof a !== typeof b) return false;
  if (typeof a !== 'object') return false;
  try {
    return JSON.stringify(a) === JSON.stringify(b);
  } catch (e) {
    return false;
  }
}

function check(actual, expected, label) {
  if (!same(actual, expected))
    throw new Error(`${label}: expected ${show(expected)}, got ${show(actual)}`);
}

// ---------------------------------------------------------------------------

test('parseMprisProps returns null for missing or non-object props', () => {
  for (const bad of [null, undefined, 'Playing', 42, true, false, 0]) {
    check(parseMprisProps('spotify', bad), null, `props=${show(bad)}`);
  }
  check(parseMprisProps('spotify'), null, 'props omitted');
});

test('parseMprisProps maps a full Playing payload with exact fields', () => {
  const result = parseMprisProps('org.mpris.MediaPlayer2.spotify', {
    PlaybackStatus: 'Playing',
    Metadata: {
      'xesam:title': '  Bohemian Rhapsody  ',
      'xesam:artist': ['Queen'],
      'xesam:album': '  A Night at the Opera\t',
      'mpris:artUrl': 'https://i.scdn.co/image/example',
      'mpris:trackid': '/org/mpris/MediaPlayer2/Track/42',
      'mpris:length': 354000000,
    },
    Position: 42000000,
    Rate: 1,
  });

  check(
    result,
    {
      player: 'org.mpris.MediaPlayer2.spotify',
      status: 'Playing',
      playing: true,
      title: 'Bohemian Rhapsody',
      artist: 'Queen',
      album: 'A Night at the Opera',
      artUrl: 'https://i.scdn.co/image/example',
      trackId: '/org/mpris/MediaPlayer2/Track/42',
      durationMs: 354000,
      positionMs: 42000,
      rate: 1,
    },
    'full payload'
  );
  check(
    Object.keys(result),
    [
      'player',
      'status',
      'playing',
      'title',
      'artist',
      'album',
      'artUrl',
      'trackId',
      'durationMs',
      'positionMs',
      'rate',
    ],
    'field list'
  );
});

test('parseMprisProps joins multiple artists and accepts a single artist string', () => {
  const multi = parseMprisProps('p', {
    PlaybackStatus: 'Playing',
    Metadata: {
      'xesam:artist': ['Daft Punk', 'Pharrell Williams', 'Nile Rodgers'],
      'mpris:length': 369000000,
    },
    Position: 1000000,
    Rate: 1,
  });
  check(multi.artist, 'Daft Punk, Pharrell Williams, Nile Rodgers', 'multiple artists');
  check(multi.durationMs, 369000, 'durationMs');
  check(multi.positionMs, 1000, 'positionMs');

  const single = parseMprisProps('p', {
    Metadata: { 'xesam:artist': '  Pink Floyd  ' },
  });
  check(single.artist, 'Pink Floyd', 'string artist trimmed');

  const empty = parseMprisProps('p', { Metadata: { 'xesam:artist': [] } });
  check(empty.artist, '', 'empty artist array');

  const mixed = parseMprisProps('p', {
    Metadata: { 'xesam:artist': ['A', 7, null, '  B  ', ''] },
  });
  check(mixed.artist, 'A, B', 'non-string artists ignored');
});

test('parseMprisProps handles missing metadata, missing status and zeroed fields', () => {
  check(
    parseMprisProps('spotify', {}),
    {
      player: 'spotify',
      status: 'Stopped',
      playing: false,
      title: '',
      artist: '',
      album: '',
      artUrl: '',
      trackId: '',
      durationMs: 0,
      positionMs: 0,
      rate: 1,
    },
    'empty props'
  );

  const noStatus = parseMprisProps('spotify', {
    Metadata: { 'xesam:title': 'Song' },
  });
  check(noStatus.status, 'Stopped', 'missing status defaults to Stopped');
  check(noStatus.playing, false, 'missing status is not playing');
  check(noStatus.title, 'Song', 'title kept');

  const nonStringStatus = parseMprisProps('spotify', { PlaybackStatus: 42 });
  check(nonStringStatus.status, 'Stopped', 'non-string status defaults to Stopped');
  check(nonStringStatus.playing, false, 'non-string status is not playing');

  const paused = parseMprisProps('spotify', {
    PlaybackStatus: 'Paused',
    Metadata: {
      'xesam:title': '   ',
      'xesam:album': '  ',
      'mpris:artUrl': 123,
      'mpris:trackid': 42,
    },
  });
  check(paused.status, 'Paused', 'Paused status kept');
  check(paused.playing, false, 'Paused is not playing');
  check(paused.title, '', 'blank title trimmed to empty');
  check(paused.album, '', 'blank album trimmed to empty');
  check(paused.artist, '', 'missing artist empty');
  check(paused.artUrl, '', 'non-string artUrl empty');
  check(paused.trackId, '42', 'trackId stringified');
  check(paused.durationMs, 0, 'missing length zero');
  check(paused.positionMs, 0, 'missing position zero');
  check(paused.rate, 1, 'missing rate defaults to 1');
});

test('parseMprisProps ignores a GLib.Variant Metadata', () => {
  const variantMd = new GLib.Variant('a{sv}', {
    'xesam:title': new GLib.Variant('s', 'Hidden'),
    'xesam:artist': new GLib.Variant('as', ['Hidden Artist']),
    'xesam:album': new GLib.Variant('s', 'Hidden Album'),
    'mpris:artUrl': new GLib.Variant('s', 'https://example.invalid/art.jpg'),
    'mpris:trackid': new GLib.Variant('o', '/org/mpris/MediaPlayer2/Track/9'),
    'mpris:length': new GLib.Variant('x', 180000000),
  });

  const result = parseMprisProps('spotify', {
    PlaybackStatus: 'Playing',
    Metadata: variantMd,
    Position: 5000000,
    Rate: 1.5,
  });

  check(result.status, 'Playing', 'status still read');
  check(result.playing, true, 'playing still read');
  check(result.title, '', 'variant title ignored');
  check(result.artist, '', 'variant artist ignored');
  check(result.album, '', 'variant album ignored');
  check(result.artUrl, '', 'variant artUrl ignored');
  check(result.trackId, '', 'variant trackId ignored');
  check(result.durationMs, 0, 'variant length ignored');
  check(result.positionMs, 5000, 'position still read');
  check(result.rate, 1.5, 'rate still read');

  const arrayMd = parseMprisProps('spotify', {
    PlaybackStatus: 'Playing',
    Metadata: ['xesam:title', 'Nope'],
  });
  check(arrayMd.title, '', 'non-plain-object metadata ignored');

  const nullMd = parseMprisProps('spotify', { PlaybackStatus: 'Playing', Metadata: null });
  check(nullMd.title, '', 'null metadata ignored');
  check(nullMd.artist, '', 'null metadata artist empty');
});

test('parseMprisProps sanitizes invalid Position, Rate and length values', () => {
  for (const [props, label] of [
    [{ Position: -1, Rate: 1 }, 'negative position'],
    [{ Position: 'nope', Rate: 'nope' }, 'non-numeric position and rate'],
    [{ Position: Infinity, Rate: 0 }, 'infinite position, zero rate'],
    [{ Position: NaN, Rate: -2 }, 'NaN position, negative rate'],
    [{ Position: null, Rate: NaN }, 'null position, NaN rate'],
    [{ Position: undefined, Rate: undefined }, 'undefined position and rate'],
    [{ Position: 0, Rate: 0 }, 'zero position, zero rate'],
  ]) {
    const result = parseMprisProps('p', props);
    check(result.positionMs, 0, `${label}: positionMs`);
    check(result.rate, 1, `${label}: rate`);
  }

  for (const badLength of [-180000000, 'abc', Infinity, -Infinity, NaN, null, 0, undefined, {}]) {
    const result = parseMprisProps('p', { Metadata: { 'mpris:length': badLength } });
    check(result.durationMs, 0, `invalid length ${show(badLength)}`);
  }

  const stringy = parseMprisProps('p', {
    Metadata: { 'mpris:length': '90000000' },
    Position: '1500000',
    Rate: '1.25',
  });
  check(stringy.durationMs, 90000, 'numeric string length converted');
  check(stringy.positionMs, 1500, 'numeric string position converted');
  check(stringy.rate, 1.25, 'numeric string rate converted');

  const fractionalRate = parseMprisProps('p', { Rate: 0.5 });
  check(fractionalRate.rate, 0.5, 'fractional positive rate kept');

  const lengthStringWithJunk = parseMprisProps('p', {
    Metadata: { 'mpris:length': 'not-a-number' },
    Position: 'also-not-a-number',
  });
  check(lengthStringWithJunk.durationMs, 0, 'junk length zero');
  check(lengthStringWithJunk.positionMs, 0, 'junk position zero');
});

test('SpotifyMpris starts idle with the session bus and default bus name', () => {
  const sp = new SpotifyMpris();
  check(sp._busy, false, '_busy starts false');
  check(sp._bus === Gio.DBus.session, true, '_bus is the session bus');
  check(sp._busName, 'org.mpris.MediaPlayer2.spotify', 'default bus name');

  const custom = new SpotifyMpris({ busName: 'org.example.SpotifyTest' });
  check(custom._busName, 'org.example.SpotifyTest', 'custom bus name');
  check(custom._busy, false, 'custom instance idle');
});

test('SpotifyMpris.control rejects unknown actions without calling D-Bus', () => {
  const sp = new SpotifyMpris();
  let busCalls = 0;
  sp._bus = {
    call() {
      busCalls++;
      throw new Error('D-Bus must not be called for unknown actions');
    },
  };

  for (const action of [
    'shuffle',
    '',
    'Play',
    'seekk',
    'toString',
    'constructor',
    '__proto__',
    undefined,
    null,
    42,
  ]) {
    const calls = [];
    let returned = 'unset';
    returned = sp.control(action, 0, (ok, err) => calls.push([ok, err]));
    check(calls, [[false, 'azione sconosciuta']], `action=${show(action)}`);
    check(returned, undefined, `action=${show(action)} returns undefined`);
  }

  check(busCalls, 0, 'no D-Bus calls were made');

  // Optional callback: omitting it (or passing a non-function) must not throw.
  sp.control('unknown-action', 0);
  sp.control('unknown-action', 0, 'not-a-function');
  sp.control('unknown-action');

  // A throwing callback must not escape control().
  sp.control('unknown-action', 0, () => {
    throw new Error('callback boom');
  });

  check(busCalls, 0, 'still no D-Bus calls');
});

// ---------------------------------------------------------------------------

for (const { name, fn } of tests) {
  try {
    fn();
    passed++;
    print(`ok - ${name}`);
  } catch (e) {
    failed++;
    print(`FAIL - ${name}: ${(e && e.message) || e}`);
  }
}

print(`${passed} passed, ${failed} failed`);
System.exit(failed > 0 ? 1 : 0);
