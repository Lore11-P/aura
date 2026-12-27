/**
 * AURA procedural demo synth.
 * A tiny step-sequencer + synthesizer combo that turns original, generated
 * tracks into real audio (pads, drums, bass, plucks, leads) routed through
 * the engine's analyser, so every visualiser reacts to genuine sound.
 */

export type SynthStyle = 'synthwave' | 'lofi' | 'soul';

export interface SynthSection {
  startBar: number;
  drums: boolean;
  bass: boolean;
  pad: boolean;
  arp: boolean;
  lead: boolean;
  /** 0..1 – scales velocities / brightness */
  energy?: number;
}

export interface SynthSongSpec {
  id: string;
  bpm: number;
  bars: number;
  style: SynthStyle;
  /** MIDI note of the tonic */
  root: number;
  /** one chord per bar, semitone offsets from root */
  progression: number[][];
  swing: number;
  sections: SynthSection[];
}

interface Voice {
  stopAt: number;
  kill: (when: number) => void;
}

const STEP = 16; // 16th notes per bar

/** Deterministic pseudo-random in [0,1) */
function rand(seed: number): number {
  const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453123;
  return x - Math.floor(x);
}

const midiToHz = (m: number) => 440 * Math.pow(2, (m - 69) / 12);

// ---------------------------------------------------------------------------
// Song definitions (original compositions)
// ---------------------------------------------------------------------------

export const SYNTH_SONGS: Record<string, SynthSongSpec> = {
  'midnight-drive': {
    id: 'midnight-drive',
    bpm: 104,
    bars: 32,
    style: 'synthwave',
    root: 42, // F#2
    // F#m7 · Dmaj7 · Amaj9 · E
    progression: [
      [0, 3, 7, 10],
      [8, 12, 15, 19],
      [3, 7, 10, 14],
      [10, 14, 17, 22],
    ],
    swing: 0,
    sections: [
      { startBar: 0, drums: false, bass: false, pad: true, arp: true, lead: false, energy: 0.55 },
      { startBar: 2, drums: true, bass: false, pad: true, arp: true, lead: false, energy: 0.7 },
      { startBar: 4, drums: true, bass: true, pad: true, arp: true, lead: false, energy: 0.9 },
      { startBar: 12, drums: true, bass: true, pad: true, arp: true, lead: true, energy: 1 },
      { startBar: 20, drums: false, bass: true, pad: true, arp: true, lead: true, energy: 0.65 },
      { startBar: 22, drums: true, bass: true, pad: true, arp: true, lead: true, energy: 1 },
      { startBar: 30, drums: false, bass: false, pad: true, arp: true, lead: false, energy: 0.5 },
    ],
  },
  'lavender-skies': {
    id: 'lavender-skies',
    bpm: 84,
    bars: 24,
    style: 'lofi',
    root: 48, // C3
    // Cmaj7 · Am7 · Fmaj7 · G7
    progression: [
      [0, 4, 7, 11],
      [9, 12, 16, 19],
      [5, 9, 12, 16],
      [7, 11, 14, 17],
    ],
    swing: 0.16,
    sections: [
      { startBar: 0, drums: false, bass: false, pad: true, arp: true, lead: false, energy: 0.55 },
      { startBar: 2, drums: true, bass: false, pad: true, arp: true, lead: false, energy: 0.7 },
      { startBar: 4, drums: true, bass: true, pad: true, arp: true, lead: false, energy: 0.9 },
      { startBar: 12, drums: true, bass: true, pad: true, arp: true, lead: true, energy: 1 },
      { startBar: 20, drums: false, bass: true, pad: true, arp: true, lead: true, energy: 0.6 },
      { startBar: 22, drums: false, bass: false, pad: true, arp: true, lead: false, energy: 0.45 },
    ],
  },
  'golden-hour': {
    id: 'golden-hour',
    bpm: 92,
    bars: 28,
    style: 'soul',
    root: 50, // D3
    // Dm9 · Bbmaj7 · Fmaj7 · C7
    progression: [
      [0, 3, 7, 10, 14],
      [8, 12, 15, 19],
      [3, 7, 10, 14],
      [10, 14, 17, 20],
    ],
    swing: 0.12,
    sections: [
      { startBar: 0, drums: false, bass: false, pad: true, arp: false, lead: false, energy: 0.55 },
      { startBar: 2, drums: true, bass: false, pad: true, arp: false, lead: false, energy: 0.7 },
      { startBar: 4, drums: true, bass: true, pad: true, arp: true, lead: false, energy: 0.92 },
      { startBar: 12, drums: true, bass: true, pad: true, arp: true, lead: true, energy: 1 },
      { startBar: 20, drums: false, bass: true, pad: true, arp: true, lead: true, energy: 0.65 },
      { startBar: 22, drums: true, bass: true, pad: true, arp: true, lead: true, energy: 1 },
      { startBar: 26, drums: false, bass: false, pad: true, arp: true, lead: false, energy: 0.45 },
    ],
  },
};

function sectionAt(spec: SynthSongSpec, bar: number): SynthSection {
  let cur = spec.sections[0];
  for (const s of spec.sections) if (bar >= s.startBar) cur = s;
  return cur;
}

// ---------------------------------------------------------------------------
// Audio buffers
// ---------------------------------------------------------------------------

function makeNoiseBuffer(ctx: BaseAudioContext, seconds = 2): AudioBuffer {
  const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * seconds), ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return buf;
}

function makeImpulse(ctx: BaseAudioContext, seconds = 2.4, decay = 2.6): AudioBuffer {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    for (let i = 0; i < len; i++) {
      const t = i / len;
      d[i] = (Math.random() * 2 - 1) * Math.pow(1 - t, decay) * (i < 200 ? i / 200 : 1);
    }
  }
  return buf;
}

// ---------------------------------------------------------------------------
// DemoSequencer
// ---------------------------------------------------------------------------

export class DemoSequencer {
  private ctx: AudioContext;
  private out: GainNode;

  private dry: GainNode;
  private revSend: GainNode;
  private dlySend: GainNode;
  private noise: AudioBuffer;

  private spec: SynthSongSpec | null = null;
  private stepDur = 0.144;
  private loopDur = 60;

  private playing = false;
  private startCtxTime = 0; // ctx.currentTime at (virtual) song time 0
  private nextStep = 0; // monotonic step counter
  private timer: number | null = null;
  private voices: Voice[] = [];

  constructor(ctx: AudioContext, out: GainNode) {
    this.ctx = ctx;
    this.out = out;
    this.noise = makeNoiseBuffer(ctx);

    this.dry = ctx.createGain();
    this.dry.gain.value = 0.85;
    this.dry.connect(out);

    // Reverb
    const conv = ctx.createConvolver();
    conv.buffer = makeImpulse(ctx);
    this.revSend = ctx.createGain();
    this.revSend.gain.value = 1;
    const revOut = ctx.createGain();
    revOut.gain.value = 0.55;
    this.revSend.connect(conv).connect(revOut).connect(out);

    // Tempo-synced feedback delay
    const delay = ctx.createDelay(1.5);
    delay.delayTime.value = 0.36;
    const fb = ctx.createGain();
    fb.gain.value = 0.32;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 2800;
    this.dlySend = ctx.createGain();
    this.dlySend.gain.value = 1;
    this.dlySend.connect(delay);
    delay.connect(lp).connect(fb).connect(delay);
    const dlyOut = ctx.createGain();
    dlyOut.gain.value = 0.42;
    lp.connect(dlyOut).connect(out);
    (this as unknown as { _delay: DelayNode })._delay = delay;
  }

  private get delay(): DelayNode {
    return (this as unknown as { _delay: DelayNode })._delay;
  }

  load(spec: SynthSongSpec, keepPosition = false) {
    const wasPlaying = this.playing;
    const pos = keepPosition && this.spec ? this.time() : 0;
    this.stopAllVoices();
    this.spec = spec;
    this.stepDur = 60 / spec.bpm / 4;
    this.loopDur = spec.bars * STEP * this.stepDur;
    this.delay.delayTime.value = Math.min(1.4, this.stepDur * 3);
    this.startCtxTime = this.ctx.currentTime - pos;
    if (wasPlaying) {
      this.playing = false;
      this.play(pos);
    } else {
      this.pausedAt = pos;
    }
  }

  get isPlaying(): boolean {
    return this.playing;
  }

  get duration(): number {
    return this.loopDur;
  }

  time(): number {
    if (!this.spec || !this.playing) return this.pausedAt ?? 0;
    const raw = this.ctx.currentTime - this.startCtxTime;
    const d = this.loopDur;
    return ((raw % d) + d) % d;
  }

  private pausedAt: number | null = null;

  play(offset?: number) {
    if (!this.spec || this.playing) return;
    const pos = offset ?? this.pausedAt ?? 0;
    this.pausedAt = null;
    this.playing = true;
    this.startCtxTime = this.ctx.currentTime - pos;
    this.nextStep = Math.ceil(pos / this.stepDur - 1e-6);
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = window.setInterval(() => this.tick(), 25);
    this.tick();
  }

  pause() {
    if (!this.playing) return;
    this.pausedAt = this.time();
    this.playing = false;
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.stopAllVoices();
  }

  seek(t: number) {
    if (!this.spec) return;
    const target = ((t % this.loopDur) + this.loopDur) % this.loopDur;
    if (this.playing) {
      this.stopAllVoices();
      this.startCtxTime = this.ctx.currentTime - target;
      this.nextStep = Math.ceil(target / this.stepDur - 1e-6);
      this.tick();
    } else {
      this.pausedAt = target;
    }
  }

  dispose() {
    if (this.timer !== null) clearInterval(this.timer);
    this.stopAllVoices();
  }

  private trackVoice(v: Voice) {
    this.voices.push(v);
  }

  private stopAllVoices() {
    const now = this.ctx.currentTime;
    for (const v of this.voices) {
      try {
        v.kill(now);
      } catch {
        /* already stopped */
      }
    }
    this.voices = [];
  }

  private tick() {
    const spec = this.spec;
    if (!spec || !this.playing) return;
    const now = this.ctx.currentTime;
    const horizon = now + 0.14;
    // prune finished voices
    if (this.voices.length > 160) {
      this.voices = this.voices.filter((v) => v.stopAt > now - 0.2);
    }
    let guard = 0;
    while (guard++ < 64) {
      const rawTime = this.startCtxTime + this.nextStep * this.stepDur;
      // If we jumped far (e.g. resumed after sleep), skip ahead
      if (rawTime < now - 0.25) {
        this.nextStep = Math.ceil((now - this.startCtxTime) / this.stepDur);
        continue;
      }
      if (rawTime > horizon) break;
      const step = this.nextStep;
      const swingOffset = step % 2 === 1 ? spec.swing * this.stepDur : 0;
      this.scheduleStep(step, rawTime + swingOffset);
      this.nextStep++;
    }
  }

  // -------------------------------------------------------------------------
  // Pattern helpers
  // -------------------------------------------------------------------------

  private stepInBar(step: number): number {
    return ((step % STEP) + STEP) % STEP;
  }

  private barOf(step: number): number {
    return Math.floor(step / STEP) % (this.spec?.bars ?? 1);
  }

  private scheduleStep(step: number, t: number) {
    const spec = this.spec!;
    const s = this.stepInBar(step);
    const bar = this.barOf(step);
    const chord = spec.progression[bar % spec.progression.length];
    const sec = sectionAt(spec, bar);
    const energy = sec.energy ?? 1;
    const root = spec.root;
    const jitter = (rand(step * 3.1) - 0.5) * 0.008 * (spec.style === 'synthwave' ? 0.3 : 1);
    const vel = (base: number) => base * (0.88 + rand(step * 7.7 + 1.3) * 0.24) * (0.65 + energy * 0.35);
    const tt = t + Math.max(0, jitter);

    switch (spec.style) {
      case 'synthwave':
        this.schedSynthwave(step, s, bar, t, tt, chord, root, sec, vel, spec);
        break;
      case 'lofi':
        this.schedLofi(step, s, bar, t, tt, chord, root, sec, vel, spec, energy);
        break;
      case 'soul':
        this.schedSoul(step, s, bar, t, tt, chord, root, sec, vel, spec, energy);
        break;
    }
    // step-based counters unused
    void step;
  }

  // ---- SYNTHWAVE ----------------------------------------------------------

  private schedSynthwave(
    step: number, s: number, bar: number, t: number, tt: number,
    chord: number[], root: number, sec: SynthSection,
    vel: (b: number) => number, spec: SynthSongSpec,
  ) {
    const sd = this.stepDur;
    const e = sec.energy ?? 1;

    if (sec.drums) {
      if (s % 4 === 0) this.kick(tt, vel(0.95));
      if (s === 4 || s === 12) {
        this.snare(tt, vel(0.5));
        this.clap(tt, vel(0.22));
      }
      if (s % 2 === 0) this.hat(tt, vel(s % 4 === 2 ? 0.21 : 0.145), false);
      if (s % 4 === 2) this.hat(tt, vel(0.17), true);
    }

    if (sec.pad && s === 0) {
      this.pad(t, chord.map((c) => root + 12 + c), sd * 16, 0.075 + 0.02 * e, 'saw', 1100 + 500 * e);
    }

    if (sec.bass) {
      // rolling 16th bass
      const fifth = s % 16 >= 12 && s % 16 < 14 ? 7 : 0;
      const oct = s % 4 === 3 ? 12 : 0;
      this.bass(t, midiToHz(root + chord[0] + oct + fifth + (s % 8 === 7 ? 12 : 0)), sd * 0.92, vel(0.34), 'synthwave');
    }

    if (sec.arp) {
      const tones = [...chord, chord[0] + 12];
      const seq = [0, 1, 2, 3, 2, 1, 2, 3, 0, 1, 2, 3, 4, 3, 2, 1];
      const idx = seq[s];
      const oct = s % 8 >= 4 ? 24 : 12;
      this.pluck(tt, midiToHz(root + oct + tones[idx % tones.length]), vel(0.17 + 0.04 * e), sd * 2.1);
    }

    if (sec.lead) {
      // 4-bar (64-step) lead motif
      const lead = LEAD_SYNTHWAVE;
      const pos = step % 64;
      for (const [st, semi, dur] of lead) {
        if (st === pos) {
          const barIn = Math.floor(step / STEP) % 4;
          const c = spec.progression[barIn];
          const tonic = c[0] === 0 ? 0 : c[0] === 8 ? -2 : c[0] === 3 ? -3 : 0;
          this.lead(tt, midiToHz(root + 24 + semi + tonic * 0.0), sd * dur * 0.94, vel(0.15 + 0.04 * e));
        }
      }
    }
  }

  // ---- LOFI ---------------------------------------------------------------

  private schedLofi(
    step: number, s: number, bar: number, t: number, tt: number,
    chord: number[], root: number, sec: SynthSection,
    vel: (b: number) => number, spec: SynthSongSpec, e: number,
  ) {
    const sd = this.stepDur;

    if (s === 0) {
      // vinyl crackle burst every bar (very subtle)
      this.crackle(t, sd * 16, 0.018);
    }

    if (sec.drums) {
      const kickPat = bar % 2 === 0 ? [0, 7, 10] : [0, 7, 10, 14];
      if (kickPat.includes(s)) this.kick(tt, vel(s === 0 ? 0.82 : 0.62));
      if (s === 4 || s === 12) this.snare(tt, vel(0.42), 0.9);
      if (s === 15 && bar % 2 === 1) this.snare(tt + sd * 0.5, vel(0.12), 0.7);
      // swung 8th hats + ghosts
      if (s % 2 === 0) {
        const accent = s % 4 === 0 ? 0.085 : 0.12;
        this.hat(tt, vel(accent), s === 14 && bar % 2 === 1);
      }
      if (s === 3 || s === 11) this.hat(tt, vel(0.045), false);
    }

    if (sec.pad && s === 0) {
      this.pad(t, chord.map((c) => root + 12 + c), sd * 16, 0.065 + 0.02 * e, 'warm', 900 + 500 * e);
    }

    if (sec.bass) {
      if (s === 0) this.bass(t, midiToHz(root + chord[0]), sd * 7, vel(0.36), 'round');
      if (s === 10) this.bass(tt, midiToHz(root + chord[0]), sd * 4, vel(0.3), 'round');
      if (s === 7 && bar % 2 === 1) this.bass(tt, midiToHz(root + chord[0] + 7), sd * 2, vel(0.24), 'round');
    }

    // Electric-piano keys: chord stabs
    if (s === 0 || s === 6 || (s === 11 && bar % 2 === 1)) {
      const notes = chord.map((c) => root + 24 + c);
      this.keys(tt, notes, sd * (s === 0 ? 5 : 3.4), vel(s === 0 ? 0.1 : 0.075));
    }

    if (sec.arp) {
      const tones = [...chord, chord[0] + 12];
      const pat = [0, 2, 1, 3, 2, 1, 3, 2];
      if (s % 2 === 0) {
        this.pluck(tt + (s % 4 === 2 ? sd * 0.5 : 0), midiToHz(root + 36 + tones[pat[(s / 2) % 8] % tones.length]), vel(0.075), sd * 3);
      }
    }

    if (sec.lead) {
      const pos = step % 64;
      for (const [st, semi, dur] of LEAD_LOFI) {
        if (st === pos) this.lead(tt, midiToHz(root + 24 + semi), sd * dur * 0.92, vel(0.11 + 0.03 * e), 'soft');
      }
    }
  }

  // ---- SOUL ---------------------------------------------------------------

  private schedSoul(
    step: number, s: number, bar: number, t: number, tt: number,
    chord: number[], root: number, sec: SynthSection,
    vel: (b: number) => number, spec: SynthSongSpec, e: number,
  ) {
    const sd = this.stepDur;

    if (s === 0) this.crackle(t, sd * 16, 0.022);

    if (sec.drums) {
      const kicks = bar % 4 === 3 ? [0, 6, 10, 13] : [0, 6, 10];
      if (kicks.includes(s)) this.kick(tt, vel(s === 0 ? 0.88 : s === 6 ? 0.6 : 0.72));
      if (s === 4 || s === 12) {
        this.snare(tt, vel(0.44), 0.95);
        this.clap(tt, vel(0.16));
      }
      if (s === 15) this.snare(tt, vel(0.1), 0.7);
      if (s % 2 === 0) this.hat(tt, vel(s % 4 === 0 ? 0.075 : 0.11), s === 14 && bar % 2 === 0);
      if (s === 5 || s === 13) this.hat(tt, vel(0.04), false);
    }

    if (sec.pad && s === 0) {
      this.pad(t, chord.slice(0, 4).map((c) => root + 12 + c), sd * 16, 0.06 + 0.018 * e, 'warm', 1000 + 450 * e);
    }

    if (sec.bass) {
      if (s === 0) this.bass(t, midiToHz(root + chord[0]), sd * 5.2, vel(0.4), 'round');
      if (s === 6) this.bass(tt, midiToHz(root + chord[0] + 12), sd * 2.4, vel(0.26), 'round');
      if (s === 10) this.bass(tt, midiToHz(root + chord[0]), sd * 3.4, vel(0.34), 'round');
      if (s === 14) this.bass(tt, midiToHz(root + chord[0] + 7), sd * 1.7, vel(0.26), 'round');
    }

    // Syncopated keys stabs
    if (s === 0 || s === 6 || s === 10) {
      const notes = chord.map((c) => root + 24 + c);
      this.keys(tt, notes, sd * (s === 0 ? 4.2 : 2.6), vel(s === 0 ? 0.105 : 0.085), 'bright');
    }
    if (s === 13 && bar % 2 === 1) {
      this.keys(tt, chord.slice(1).map((c) => root + 24 + c), sd * 1.6, vel(0.06), 'bright');
    }

    if (sec.arp) {
      const tones = [...chord, chord[0] + 12];
      const idx = [0, 2, 1, 3, 2, 4, 3, 1][s % 8];
      if (s % 2 === 1) this.pluck(tt, midiToHz(root + 36 + tones[idx % tones.length]), vel(0.07), sd * 2.6);
    }

    if (sec.lead) {
      const pos = step % 64;
      for (const [st, semi, dur] of LEAD_SOUL) {
        if (st === pos) this.lead(tt, midiToHz(root + 12 + semi), sd * dur * 0.94, vel(0.13 + 0.03 * e), 'soft');
      }
    }
  }

  // -------------------------------------------------------------------------
  // Instruments
  // -------------------------------------------------------------------------

  private newVoice(stopAt: number, kill: (when: number) => void) {
    this.trackVoice({ stopAt, kill });
  }

  private kick(t: number, v: number) {
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(150, t);
    osc.frequency.exponentialRampToValueAtTime(44, t + 0.12);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(v, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0008, t + 0.36);
    osc.connect(g).connect(this.dry);
    osc.start(t);
    osc.stop(t + 0.4);
    this.newVoice(t + 0.4, (w) => osc.stop(w));

    // click transient
    const n = ctx.createBufferSource();
    n.buffer = this.noise;
    const hp = ctx.createBiquadFilter();
    hp.type = 'lowpass';
    hp.frequency.value = 3200;
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(v * 0.18, t);
    ng.gain.exponentialRampToValueAtTime(0.0005, t + 0.025);
    n.connect(hp).connect(ng).connect(this.dry);
    n.start(t, rand(t * 13) * 1.2, 0.04);
    this.newVoice(t + 0.05, (w) => n.stop(w));
  }

  private snare(t: number, v: number, tone = 1) {
    const ctx = this.ctx;
    const n = ctx.createBufferSource();
    n.buffer = this.noise;
    n.playbackRate.value = tone;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1900;
    bp.Q.value = 0.65;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 380;
    const g = ctx.createGain();
    g.gain.setValueAtTime(v, t);
    g.gain.exponentialRampToValueAtTime(0.0008, t + 0.2);
    n.connect(bp).connect(hp).connect(g).connect(this.dry);
    const rv = ctx.createGain();
    rv.gain.value = 0.25;
    g.connect(rv).connect(this.revSend);
    n.start(t, rand(t * 7.3) * 1.2, 0.25);
    this.newVoice(t + 0.26, (w) => n.stop(w));

    const o = ctx.createOscillator();
    const og = ctx.createGain();
    o.type = 'triangle';
    o.frequency.setValueAtTime(185 * tone, t);
    o.frequency.exponentialRampToValueAtTime(140, t + 0.06);
    og.gain.setValueAtTime(v * 0.55, t);
    og.gain.exponentialRampToValueAtTime(0.0008, t + 0.09);
    o.connect(og).connect(this.dry);
    o.start(t);
    o.stop(t + 0.11);
    this.newVoice(t + 0.12, (w) => o.stop(w));
  }

  private clap(t: number, v: number) {
    const ctx = this.ctx;
    for (let i = 0; i < 3; i++) {
      const at = t + i * 0.012;
      const n = ctx.createBufferSource();
      n.buffer = this.noise;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 1150;
      bp.Q.value = 1.1;
      const g = ctx.createGain();
      g.gain.setValueAtTime(v * (i === 2 ? 1 : 0.6), at);
      g.gain.exponentialRampToValueAtTime(0.0006, at + (i === 2 ? 0.16 : 0.03));
      n.connect(bp).connect(g).connect(this.dry);
      const rv = ctx.createGain();
      rv.gain.value = 0.5;
      g.connect(rv).connect(this.revSend);
      n.start(at, rand(at * 3.3) * 1.2, i === 2 ? 0.2 : 0.04);
      this.newVoice(at + 0.22, (w) => n.stop(w));
    }
  }

  private hat(t: number, v: number, open: boolean) {
    const ctx = this.ctx;
    const n = ctx.createBufferSource();
    n.buffer = this.noise;
    n.playbackRate.value = 1.6;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = open ? 6800 : 7800;
    const g = ctx.createGain();
    const dur = open ? 0.2 : 0.045;
    g.gain.setValueAtTime(v, t);
    g.gain.exponentialRampToValueAtTime(0.0005, t + dur);
    n.connect(hp).connect(g).connect(this.dry);
    n.start(t, rand(t * 5.1) * 1.3, dur + 0.05);
    this.newVoice(t + dur + 0.06, (w) => n.stop(w));
  }

  private crackle(t: number, dur: number, v: number) {
    const ctx = this.ctx;
    const n = ctx.createBufferSource();
    n.buffer = this.noise;
    n.loop = true;
    n.playbackRate.value = 0.35;
    const hp = ctx.createBiquadFilter();
    hp.type = 'bandpass';
    hp.frequency.value = 3800;
    hp.Q.value = 0.4;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(v, t + 0.3);
    g.gain.setValueAtTime(v, t + dur - 0.3);
    g.gain.linearRampToValueAtTime(0.0001, t + dur);
    n.connect(hp).connect(g).connect(this.dry);
    n.start(t);
    n.stop(t + dur + 0.05);
    this.newVoice(t + dur + 0.06, (w) => n.stop(w));
  }

  private bass(t: number, hz: number, dur: number, v: number, style: 'synthwave' | 'round') {
    const ctx = this.ctx;
    const g = ctx.createGain();
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.Q.value = style === 'synthwave' ? 5 : 1.2;
    const mk = (type: OscillatorType, detune: number, gain: number) => {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = hz;
      o.detune.value = detune;
      const og = ctx.createGain();
      og.gain.value = gain;
      o.connect(og).connect(lp);
      o.start(t);
      o.stop(t + dur + 0.1);
      return o;
    };
    const oscs: OscillatorNode[] = [];
    if (style === 'synthwave') {
      lp.frequency.setValueAtTime(320, t);
      lp.frequency.exponentialRampToValueAtTime(950, t + 0.03);
      lp.frequency.exponentialRampToValueAtTime(240, t + Math.max(0.08, dur * 0.9));
      oscs.push(mk('sawtooth', 0, 0.62), mk('square', 6, 0.3));
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(v, t + 0.006);
      g.gain.setValueAtTime(v * 0.85, t + Math.max(0.02, dur - 0.03));
      g.gain.linearRampToValueAtTime(0, t + dur);
    } else {
      lp.frequency.setValueAtTime(520, t);
      lp.frequency.exponentialRampToValueAtTime(220, t + Math.max(0.1, dur));
      oscs.push(mk('triangle', 0, 0.72), mk('sine', 0, 0.75), mk('sawtooth', -7, 0.12));
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(v, t + 0.012);
      g.gain.setValueAtTime(v * 0.8, t + Math.max(0.03, dur - 0.06));
      g.gain.linearRampToValueAtTime(0, t + dur + 0.02);
    }
    lp.connect(g).connect(this.dry);
    const end = t + dur + 0.06;
    for (const o of oscs) o.stop(end);
    this.newVoice(end, (w) => {
      for (const o of oscs) {
        try {
          o.stop(w);
        } catch {
          /* noop */
        }
      }
    });
  }

  private pad(t: number, notes: number[], dur: number, v: number, kind: 'saw' | 'warm', cutoff: number) {
    const ctx = this.ctx;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(cutoff * 0.6, t);
    lp.frequency.linearRampToValueAtTime(cutoff, t + dur * 0.45);
    lp.frequency.linearRampToValueAtTime(cutoff * 0.55, t + dur);
    lp.Q.value = 0.8;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(v, t + Math.min(0.5, dur * 0.25));
    g.gain.setValueAtTime(v, t + dur * 0.82);
    g.gain.linearRampToValueAtTime(0, t + dur + 0.35);
    lp.connect(g).connect(this.dry);
    const rs = ctx.createGain();
    rs.gain.value = 0.6;
    g.connect(rs).connect(this.revSend);

    const oscs: OscillatorNode[] = [];
    for (const n of notes) {
      const hz = midiToHz(n);
      for (const det of kind === 'saw' ? [-9, 8] : [-5, 6]) {
        const o = ctx.createOscillator();
        o.type = kind === 'saw' ? 'sawtooth' : 'triangle';
        o.frequency.value = hz;
        o.detune.value = det;
        const og = ctx.createGain();
        og.gain.value = kind === 'saw' ? 0.34 : 0.55;
        o.connect(og).connect(lp);
        o.start(t);
        oscs.push(o);
      }
    }
    const end = t + dur + 0.4;
    for (const o of oscs) o.stop(end);
    this.newVoice(end, (w) => {
      for (const o of oscs) {
        try {
          o.stop(w);
        } catch {
          /* noop */
        }
      }
    });
  }

  private keys(t: number, notes: number[], dur: number, v: number, kind: 'warm' | 'bright' = 'warm') {
    const ctx = this.ctx;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(kind === 'bright' ? 1900 : 1400, t);
    lp.frequency.exponentialRampToValueAtTime(650, t + Math.max(0.2, dur));
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(v, t + 0.012);
    g.gain.exponentialRampToValueAtTime(v * 0.35, t + Math.min(0.5, dur * 0.6));
    g.gain.exponentialRampToValueAtTime(0.0006, t + dur + 0.25);
    lp.connect(g).connect(this.dry);
    const dly = ctx.createGain();
    dly.gain.value = 0.22;
    g.connect(dly).connect(this.dlySend);
    const oscs: OscillatorNode[] = [];
    notes.forEach((n, i) => {
      const hz = midiToHz(n);
      // stylised e-piano: sine body + bright overtone
      const o1 = ctx.createOscillator();
      o1.type = 'sine';
      o1.frequency.value = hz;
      const o2 = ctx.createOscillator();
      o2.type = 'sine';
      o2.frequency.value = hz * 3.0;
      const g1 = ctx.createGain();
      g1.gain.value = 0.66;
      const g2 = ctx.createGain();
      g2.gain.setValueAtTime(0.18, t);
      g2.gain.exponentialRampToValueAtTime(0.01, t + 0.22);
      const strum = i * 0.012;
      o1.connect(g1).connect(lp);
      o2.connect(g2).connect(lp);
      o1.start(t + strum);
      o2.start(t + strum);
      o1.stop(t + dur + 0.3);
      o2.stop(t + dur + 0.3);
      oscs.push(o1, o2);
    });
    const end = t + dur + 0.32;
    this.newVoice(end, (w) => {
      for (const o of oscs) {
        try {
          o.stop(w);
        } catch {
          /* noop */
        }
      }
    });
  }

  private pluck(t: number, hz: number, v: number, dur: number) {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    o.type = 'sawtooth';
    o.frequency.value = hz;
    const o2 = ctx.createOscillator();
    o2.type = 'triangle';
    o2.frequency.value = hz * 2;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(4200, t);
    lp.frequency.exponentialRampToValueAtTime(900, t + dur);
    lp.Q.value = 1.5;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(v, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0005, t + dur);
    const g2 = ctx.createGain();
    g2.gain.value = 0.4;
    o.connect(lp);
    o2.connect(g2).connect(lp);
    lp.connect(g).connect(this.dry);
    const s1 = ctx.createGain();
    s1.gain.value = 0.5;
    g.connect(s1).connect(this.dlySend);
    const s2 = ctx.createGain();
    s2.gain.value = 0.18;
    g.connect(s2).connect(this.revSend);
    o.start(t);
    o2.start(t);
    o.stop(t + dur + 0.05);
    o2.stop(t + dur + 0.05);
    this.newVoice(t + dur + 0.06, (w) => {
      try {
        o.stop(w);
        o2.stop(w);
      } catch {
        /* noop */
      }
    });
  }

  private lead(t: number, hz: number, dur: number, v: number, kind: 'saw' | 'soft' = 'saw') {
    const ctx = this.ctx;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(kind === 'saw' ? 2600 : 1700, t);
    lp.frequency.exponentialRampToValueAtTime(kind === 'saw' ? 1500 : 900, t + dur);
    lp.Q.value = 1;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(v, t + 0.02);
    g.gain.setValueAtTime(v * 0.82, t + Math.max(0.03, dur - 0.05));
    g.gain.linearRampToValueAtTime(0, t + dur + 0.12);
    lp.connect(g).connect(this.dry);
    const s1 = ctx.createGain();
    s1.gain.value = 0.45;
    g.connect(s1).connect(this.dlySend);
    const s2 = ctx.createGain();
    s2.gain.value = 0.35;
    g.connect(s2).connect(this.revSend);

    const oscs: OscillatorNode[] = [];
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 5.2;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = kind === 'saw' ? 9 : 5;
    lfo.connect(lfoGain);
    lfo.start(t);
    lfo.stop(t + dur + 0.2);
    oscs.push(lfo);

    const add = (type: OscillatorType, mult: number, det: number, gain: number) => {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = hz * mult;
      o.detune.value = det;
      lfoGain.connect(o.detune);
      const og = ctx.createGain();
      og.gain.value = gain;
      o.connect(og).connect(lp);
      o.start(t);
      o.stop(t + dur + 0.2);
      oscs.push(o);
    };
    if (kind === 'saw') {
      add('sawtooth', 1, -6, 0.5);
      add('sawtooth', 1, 7, 0.5);
      add('triangle', 0.5, 0, 0.35);
    } else {
      add('triangle', 1, 0, 0.7);
      add('sine', 2, 4, 0.18);
    }
    const end = t + dur + 0.24;
    this.newVoice(end, (w) => {
      for (const o of oscs) {
        try {
          o.stop(w);
        } catch {
          /* noop */
        }
      }
    });
  }
}

// ---------------------------------------------------------------------------
// Lead motifs: [step within 64-step cycle, semitone offset from root, duration in steps]
// ---------------------------------------------------------------------------

const LEAD_SYNTHWAVE: [number, number, number][] = [
  [0, 19, 4], [4, 22, 2], [6, 19, 2], [8, 15, 6], [14, 12, 2],
  [16, 15, 4], [20, 19, 4], [24, 22, 6], [30, 19, 2],
  [32, 19, 4], [36, 15, 4], [40, 12, 6], [46, 15, 2],
  [48, 19, 4], [52, 22, 4], [56, 24, 4], [60, 22, 2], [62, 19, 2],
];

const LEAD_LOFI: [number, number, number][] = [
  [0, 19, 3], [4, 16, 2], [8, 14, 5], [14, 12, 2],
  [16, 14, 3], [20, 19, 3], [24, 21, 5], [30, 19, 2],
  [32, 16, 3], [36, 19, 3], [40, 24, 6], [48, 21, 3], [52, 19, 3], [56, 16, 4], [60, 14, 4],
];

const LEAD_SOUL: [number, number, number][] = [
  [0, 17, 4], [4, 19, 2], [6, 22, 2], [8, 19, 5], [14, 17, 2],
  [16, 15, 4], [20, 17, 2], [22, 19, 2], [24, 17, 6], [30, 12, 2],
  [32, 15, 4], [36, 17, 2], [38, 19, 2], [40, 22, 6], [46, 19, 2],
  [48, 17, 4], [52, 15, 4], [56, 12, 6], [62, 14, 2],
];
