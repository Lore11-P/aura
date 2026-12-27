import type { TrackInfo } from '../types';
import { SYNTH_SONGS, type SynthSongSpec } from './synth';

export interface DemoTrack extends TrackInfo {
  bpm: number;
  song: SynthSongSpec;
  lyricsLrc: string;
  glyph: string;
  recommendedTheme: 'solaris' | 'duo' | 'pablo';
  mood: string;
}

/** bar length in seconds */
const bar = (bpm: number) => (60 / bpm) * 4;
const tc = (sec: number) => {
  const m = Math.floor(sec / 60);
  const s = sec - m * 60;
  return `${String(m).padStart(2, '0')}:${s.toFixed(2).padStart(5, '0')}`;
};
const lrc = (bpm: number, entries: [bar: number, text: string][]) =>
  entries.map(([b, text]) => `[${tc(b * bar(bpm))}] ${text}`).join('\n');

const MIDNIGHT_LRC = lrc(104, [
  [2, 'Neon bleeding on the windshield'],
  [4, 'City lights are calling out my name'],
  [6, 'Every red light is a heartbeat'],
  [8, 'Burning through the midnight rain'],
  [10, 'Take the long way, never look back now'],
  [12, 'We were never meant to slow down'],
  [14, 'Chasing sunrise through the skyline'],
  [16, 'Silver streaks across the clouds'],
  [18, 'Hold your breath, the night is ours'],
  [22, 'And all the stars are on our side'],
  [24, 'We are running on a dream tonight'],
  [26, 'Do not wake me up, do not let it fade'],
  [28, 'Midnight drive, we will never fade away'],
  [30, 'Midnight drive'],
]);

const LAVENDER_LRC = lrc(84, [
  [2, 'Lavender skies, paint the evening slow'],
  [4, 'Paper moons are drifting past my window'],
  [6, 'Every little worry starts to let go'],
  [8, 'Let the quiet music take control'],
  [10, 'We can stay a while inside this moment'],
  [12, 'Let the colours bleed into the blue'],
  [14, 'Nothing here to prove, nowhere to go'],
  [16, 'Just the stars and you and me'],
  [18, 'Floating like a feather on the breeze'],
  [20, 'Lavender skies'],
  [22, 'Lavender skies, keep me dreaming slow'],
]);

const GOLDEN_LRC = lrc(92, [
  [2, 'Good morning, golden morning'],
  [4, 'Sunlight spilling on the avenue'],
  [6, 'Coffee warm and records spinning'],
  [8, 'Nothing in my world that I do not need'],
  [10, 'Take it slow, we got time to waste'],
  [12, 'Every little thing is in its place'],
  [14, 'Feel the bassline move like honey'],
  [16, 'Warm and easy, simple and free'],
  [18, 'And all I really want is right here'],
  [20, 'Golden hour, settling in my soul'],
  [22, 'Nothing but warmth in the air I breathe'],
  [24, 'Golden hour, stay a little more'],
  [26, 'Golden hour'],
]);

export const DEMO_TRACKS: DemoTrack[] = [
  {
    id: 'midnight-drive',
    title: 'Midnight Drive',
    artist: 'AURA Synth',
    album: 'Afterglow',
    duration: 32 * bar(104),
    bpm: 104,
    palette: ['#0b1834', '#5d8fe8', '#f6e7c9'],
    glyph: '✦',
    recommendedTheme: 'solaris',
    mood: 'Synthwave · 104 BPM',
    song: SYNTH_SONGS['midnight-drive'],
    lyricsLrc: MIDNIGHT_LRC,
  },
  {
    id: 'lavender-skies',
    title: 'Lavender Skies',
    artist: 'AURA Synth',
    album: 'Soft Focus',
    duration: 24 * bar(84),
    bpm: 84,
    palette: ['#1b0f4f', '#8b5cf6', '#ff8fd8'],
    glyph: '✺',
    recommendedTheme: 'duo',
    mood: 'Lo-fi dream pop · 84 BPM',
    song: SYNTH_SONGS['lavender-skies'],
    lyricsLrc: LAVENDER_LRC,
  },
  {
    id: 'golden-hour',
    title: 'Golden Hour',
    artist: 'AURA Synth',
    album: 'Golden Hour',
    duration: 28 * bar(92),
    bpm: 92,
    palette: ['#3d1a05', '#ff7a1a', '#ffd58a'],
    glyph: '☀',
    recommendedTheme: 'pablo',
    mood: 'Warm soul · 92 BPM',
    song: SYNTH_SONGS['golden-hour'],
    lyricsLrc: GOLDEN_LRC,
  },
];

export const demoDuration = (t: DemoTrack) => t.song.bars * 4 * (60 / t.song.bpm);
