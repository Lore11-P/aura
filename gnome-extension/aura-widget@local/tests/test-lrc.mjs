// Unit tests for lrc.js — run with: gjs -m tests/test-lrc.mjs
import { parseLrc, parseOverride, stampToMs, splitWordsProportional, findActiveLine, spokenWordCount } from '../lrc.js';
import { lyricFrame } from '../model.js';

let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) {
    passed++;
  } else {
    failed++;
    print(`FAIL ${name} ${detail}`);
  }
}
function eq(name, a, b) {
  check(name, JSON.stringify(a) === JSON.stringify(b), `got ${JSON.stringify(a)} want ${JSON.stringify(b)}`);
}

// --- timestamps
eq('stamp mm:ss', stampToMs('01:02'), 62000);
eq('stamp centiseconds', stampToMs('00:01.50'), 1500);
eq('stamp milliseconds', stampToMs('00:01.234'), 1234);
eq('stamp colon centiseconds', stampToMs('02:03:50'), 123500);
eq('stamp over 59 minutes', stampToMs('61:00.00'), 3660000);
eq('stamp invalid', stampToMs('ti:title'), null);
eq('stamp invalid 2', stampToMs('abc'), null);

// --- proportional split
const w = splitWordsProportional('one two three', 1000, 4000);
eq('proportional count', w.length, 3);
eq('proportional start', w[0].start, 1000);
check('proportional monotonic', w[0].start <= w[1].start && w[1].start <= w[2].start);
eq('proportional last end', w[2].end, 4000);
check('proportional longer word gets more time', w[2].end - w[2].start > w[0].end - w[0].start);

// --- basic LRC
{
  const doc = parseLrc('[ar:Artist]\n[ti:Title]\n[00:01.00]First line here\n[00:05.50]Second line\n[00:09.00]Third', 12000);
  check('synced true', doc.synced);
  eq('line count', doc.lines.length, 3);
  eq('first start', doc.lines[0].start, 1000);
  eq('first end = next start', doc.lines[0].end, 5500);
  eq('second start', doc.lines[1].start, 5500);
  eq('last end = duration', doc.lines[2].end, 12000);
  eq('text words joined', doc.lines[0].text, 'First line here');
  eq('words count', doc.lines[0].words.length, 3);
  check('words within line', doc.lines[0].words.every(x => x.start >= 1000 && x.end <= 5500));
  check('metadata lines skipped', doc.lines.every(l => !l.text.includes('Artist')));
}

// --- multiple timestamps per line
{
  const doc = parseLrc('[00:10.00][00:30.00]Chorus line\n[00:20.00]Verse', 40000);
  eq('multi stamp count', doc.lines.length, 3);
  eq('sorted starts', doc.lines.map(l => l.start), [10000, 20000, 30000]);
  eq('multi text repeated', doc.lines[2].text, 'Chorus line');
}

// --- enhanced word timings
{
  const doc = parseLrc('[00:10.00]<00:10.00>Hello <00:10.80>big <00:11.60>world<00:12.50>\n[00:14.00]Next', 20000);
  const l = doc.lines[0];
  eq('enhanced text', l.text, 'Hello big world');
  eq('enhanced starts', l.words.map(x => x.start), [10000, 10800, 11600]);
  check('enhanced first end = next word start', l.words[0].end === 10800 && l.words[1].end === 11600);
  check('enhanced last end = line end', l.words[2].end === 14000, `end=${l.words[2].end}`);
}

// --- offset (positive shifts earlier)
{
  const doc = parseLrc('[offset:500]\n[00:02.00]Line', 10000);
  eq('offset applied', doc.lines[0].start, 1500);
  const doc2 = parseLrc('[offset:-500]\n[00:02.00]Line', 10000);
  eq('negative offset delays', doc2.lines[0].start, 2500);
}

// --- instrumental / empty lines close the previous line but are not rendered
{
  const doc = parseLrc('[00:01.00]Hello\n[00:04.00]\n[00:08.00]World', 12000);
  eq('instrumental dropped', doc.lines.map(l => l.text), ['Hello', 'World']);
  eq('previous line ends at instrumental stamp', doc.lines[0].end, 4000);
  eq('world start', doc.lines[1].start, 8000);
}

// --- CRLF + BOM
{
  const doc = parseLrc('\uFEFF[00:01.50]Ciao\r\n[00:03.00]Mondo\r\n', 6000);
  eq('crlf bom lines', doc.lines.map(l => l.text), ['Ciao', 'Mondo']);
  eq('crlf start', doc.lines[0].start, 1500);
}

// --- plain fallback
{
  const doc = parseLrc('Just some plain\nlyrics without time', 10000);
  check('plain not synced', !doc.synced);
  eq('plain lines', doc.lines.map(l => l.text), ['Just some plain', 'lyrics without time']);
}

// --- active line + spoken words
{
  const doc = parseLrc('[00:00.00]One two three four\n[00:04.00]Five six\n[00:08.00]Seven', 12000);
  eq('active before first', findActiveLine(doc.lines, -1), -1);
  eq('active at 0', findActiveLine(doc.lines, 0), 0);
  eq('active at 3999', findActiveLine(doc.lines, 3999), 0);
  eq('active at 4000', findActiveLine(doc.lines, 4000), 1);
  eq('active at 99999', findActiveLine(doc.lines, 99999), 2);
  const l = doc.lines[0];
  eq('spoken at start', spokenWordCount(l, 0), 1);
  const midPos = Math.floor((l.start + l.end) / 2);
  eq('spoken mid matches word starts', spokenWordCount(l, midPos), l.words.filter(x => x.start <= midPos).length);
  check('spoken mid is between 2 and 3', spokenWordCount(l, midPos) >= 2 && spokenWordCount(l, midPos) <= 3);
  eq('spoken at end', spokenWordCount(l, l.end), 4);
}

// --- empty / garbage input
check('empty input', parseLrc('', 0).lines.length === 0);
{
  const g = parseLrc('[not a time] nothing', 0);
  check('garbage input falls back to plain', !g.synced && g.lines.length === 1 && g.lines[0].text === '[not a time] nothing');
}

// --- hot-swappable custom text (lyrics.txt override)
{
  check('override empty -> null', parseOverride('   \n\t ') === null);
  check('override non-string -> null', parseOverride(null) === null);
  const p = parseOverride('Hello hot world\nSecond line');
  check('override plain not synced', p && !p.synced && p.plain);
  eq('override plain lines', p.lines.map(l => l.text), ['Hello hot world', 'Second line']);
  eq('override plain totalMs', p.totalMs, 8000);
  eq('override plain line start', [p.lines[0].start, p.lines[1].start], [0, 4000]);
  check('override plain words timed', p.lines[0].words.length === 3 && p.lines[0].words[0].start === 0 && p.lines[0].words[2].start > 0);
  eq('override plain frame at 0', lyricFrame({ lines: p.lines }, 0).curMarkup.includes('Hello'), true);
  eq('override plain frame at 4100 next', lyricFrame({ lines: p.lines }, 4100).prev, 'Hello hot world');
  const l = parseOverride('[00:02.00]One two\n[00:05.00]Three');
  check('override lrc synced', l && l.synced && !l.plain && l.lines.length === 2);
  eq('override lrc starts', l.lines.map(x => x.start), [2000, 5000]);
  eq('override lrc totalMs', l.totalMs, l.lines[1].end);
}

print(`${failed === 0 ? 'OK' : 'FAILED'}: ${passed} passed, ${failed} failed`);
if (failed > 0) imports.system.exit(1);
