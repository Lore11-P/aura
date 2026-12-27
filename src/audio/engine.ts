/**
 * AURA audio engine.
 * Owns the AudioContext, the analyser graph and transport for every source:
 *  - demo   : procedural synth tracks (DemoSequencer)
 *  - file   : local audio files played through an <audio> element
 *  - capture: microphone / system-audio capture (analysis only, never monitored)
 *  - spotify: no direct PCM access – a musical "virtual signal" is synthesised
 *             from the track's playback clock so visuals stay alive.
 */

import { DemoSequencer, type SynthSongSpec } from './synth';

export type EngineMode = 'idle' | 'demo' | 'file' | 'capture' | 'spotify';
export type CaptureKind = 'mic' | 'system';

export const SPECTRUM_BANDS = 64;

export interface AudioFrame {
  /** 0..1 energy per band, low → high */
  bass: number;
  lowMid: number;
  mid: number;
  highMid: number;
  treble: number;
  /** overall loudness 0..1 */
  energy: number;
  /** decaying kick pulse 0..1 */
  beat: number;
  /** 64 log-spaced spectral bands 0..1 */
  spectrum: Float32Array;
  /** playback clock at the time of sampling */
  time: number;
  playing: boolean;
  /** ++ whenever a beat is detected (lets visuals trigger one-shots) */
  beatCount: number;
}

export interface VirtualConfig {
  bpm: number;
  getTime: () => number;
  isPlaying: () => boolean;
  /** seed so different tracks feel slightly different */
  seed?: number;
}

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);

function emptyFrame(): AudioFrame {
  return {
    bass: 0,
    lowMid: 0,
    mid: 0,
    highMid: 0,
    treble: 0,
    energy: 0,
    beat: 0,
    spectrum: new Float32Array(SPECTRUM_BANDS),
    time: 0,
    playing: false,
    beatCount: 0,
  };
}

export class AudioEngine {
  ctx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private freqData: Uint8Array<ArrayBuffer> = new Uint8Array(1024);
  private musicSum: GainNode | null = null;
  private outGain: GainNode | null = null;
  private sequencer: DemoSequencer | null = null;

  private fileEl: HTMLAudioElement | null = null;
  private fileSource: MediaElementAudioSourceNode | null = null;
  private fileUrl: string | null = null;

  private captureStream: MediaStream | null = null;
  private captureSource: MediaStreamAudioSourceNode | null = null;
  private captureGain: GainNode | null = null;
  private captureStartedAt = 0;

  mode: EngineMode = 'idle';
  sensitivity = 1;

  private virtual: VirtualConfig | null = null;

  /** callback fired on transport events (ended file etc.) */
  onEvent: ((ev: 'file-ended' | 'file-loaded') => void) | null = null;

  private frame: AudioFrame = emptyFrame();
  private lastCompute = -1;
  private lastBassAvg = 0;
  private lastBeatAt = 0;
  private volume = 0.85;
  private muted = false;

  // -------------------------------------------------------------------------
  // Graph setup
  // -------------------------------------------------------------------------

  ensure(): AudioContext {
    if (this.ctx) return this.ctx;
    const Ctor: typeof AudioContext =
      window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new Ctor({ latencyHint: 'playback' });
    this.ctx = ctx;

    const analyser = ctx.createAnalyser();
    analyser.fftSize = 2048;
    analyser.smoothingTimeConstant = 0.76;
    analyser.minDecibels = -78;
    analyser.maxDecibels = -8;
    this.analyser = analyser;
    this.freqData = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));

    // Music path: musicSum → compressor → outGain → destination
    const musicSum = ctx.createGain();
    musicSum.gain.value = 0.9;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.knee.value = 18;
    comp.ratio.value = 3.5;
    comp.attack.value = 0.004;
    comp.release.value = 0.22;
    const out = ctx.createGain();
    out.gain.value = this.muted ? 0 : this.volume;
    musicSum.connect(comp);
    comp.connect(out);
    out.connect(ctx.destination);
    // analysis tap BEFORE the volume stage: muting the speakers never stops the visuals
    comp.connect(analyser);

    this.musicSum = musicSum;
    this.outGain = out;
    this.sequencer = new DemoSequencer(ctx, musicSum);

    return ctx;
  }

  async resume() {
    const ctx = this.ensure();
    if (ctx.state !== 'running' && ctx.state !== 'closed') {
      try {
        // Never hang: without a user gesture (or without the autoplay flag) resume() can stay
        // pending indefinitely. Callers must keep working (e.g. Spotify polling in wallpaper mode).
        await Promise.race([
          ctx.resume().catch(() => undefined),
          new Promise<void>((resolve) => window.setTimeout(resolve, 350)),
        ]);
      } catch {
        /* ignore */
      }
    }
  }

  setVolume(v: number, muted = false) {
    this.volume = v;
    this.muted = muted;
    if (this.outGain && this.ctx) {
      this.outGain.gain.setTargetAtTime(muted ? 0 : v, this.ctx.currentTime, 0.03);
    }
  }

  // -------------------------------------------------------------------------
  // DEMO transport
  // -------------------------------------------------------------------------

  loadDemo(spec: SynthSongSpec, autoplay = true) {
    this.ensure();
    this.teardownOther('demo');
    this.mode = 'demo';
    this.virtual = null;
    this.sequencer!.load(spec, false);
    if (autoplay) this.sequencer!.play();
  }

  demoPlay() {
    this.sequencer?.play();
  }

  demoPause() {
    this.sequencer?.pause();
  }

  demoSeek(t: number) {
    this.sequencer?.seek(t);
  }

  // -------------------------------------------------------------------------
  // FILE transport
  // -------------------------------------------------------------------------

  async loadFileUrl(url: string): Promise<number> {
    return this.loadUrlIntoElement(url, false);
  }

  /** Remote audio stream (e.g. Navidrome): fetched with CORS so the analyser can tap it. */
  async loadStreamUrl(url: string, { anonymous = true }: { anonymous?: boolean } = {}): Promise<number> {
    return this.loadUrlIntoElement(url, anonymous);
  }

  private async loadUrlIntoElement(url: string, anonymous: boolean): Promise<number> {
    this.ensure();
    this.teardownOther('file');
    this.mode = 'file';
    this.virtual = null;
    if (this.fileUrl && this.fileUrl.startsWith('blob:')) URL.revokeObjectURL(this.fileUrl);
    this.fileUrl = url;
    if (!this.fileEl) {
      const el = new Audio();
      el.preload = 'auto';
      el.addEventListener('ended', () => this.onEvent?.('file-ended'));
      el.addEventListener('loadedmetadata', () => this.onEvent?.('file-loaded'));
      this.fileEl = el;
      this.fileSource = this.ctx!.createMediaElementSource(el);
      this.fileSource.connect(this.musicSum!);
    }
    if (anonymous) this.fileEl.crossOrigin = 'anonymous';
    else this.fileEl.removeAttribute('crossorigin');
    this.fileEl.src = url;
    this.fileEl.load();
    await new Promise<void>((resolve, reject) => {
      const el = this.fileEl;
      if (!el) return resolve();
      if (el.readyState >= 1) return resolve();
      const cleanup = () => {
        el.removeEventListener('loadedmetadata', onMeta);
        el.removeEventListener('error', onErr);
      };
      const onMeta = () => {
        cleanup();
        resolve();
      };
      const onErr = () => {
        cleanup();
        reject(new Error(anonymous ? 'Stream non riproducibile (CORS o formato non supportato)' : 'File audio non valido'));
      };
      el.addEventListener('loadedmetadata', onMeta);
      el.addEventListener('error', onErr);
      window.setTimeout(() => {
        cleanup();
        resolve();
      }, 4000);
    });
    await this.resume();
    return Number.isFinite(this.fileEl.duration) ? this.fileEl.duration : 0;
  }

  async filePlay() {
    if (!this.fileEl) return;
    await this.resume();
    try {
      await this.fileEl.play();
    } catch {
      /* ignore */
    }
  }

  filePause() {
    this.fileEl?.pause();
  }

  fileSeek(t: number) {
    if (this.fileEl && Number.isFinite(this.fileEl.duration)) {
      this.fileEl.currentTime = Math.max(0, Math.min(this.fileEl.duration - 0.05, t));
    }
  }

  // -------------------------------------------------------------------------
  // CAPTURE
  // -------------------------------------------------------------------------

  async startCapture(kind: CaptureKind): Promise<void> {
    this.ensure();
    await this.resume();
    this.teardownOther('capture');
    let stream: MediaStream;
    if (kind === 'system') {
      const s = await navigator.mediaDevices.getDisplayMedia({ audio: true, video: true });
      s.getVideoTracks().forEach((t) => t.stop());
      if (s.getAudioTracks().length === 0) {
        s.getTracks().forEach((t) => t.stop());
        throw new Error('No system audio was shared. Choose a tab/screen and enable “Share audio”.');
      }
      stream = new MediaStream(s.getAudioTracks());
    } else {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      });
    }
    this.mode = 'capture';
    this.virtual = null;
    this.captureStream = stream;
    this.captureSource = this.ctx!.createMediaStreamSource(stream);
    this.captureGain = this.ctx!.createGain();
    this.captureGain.gain.value = 1;
    // analysis only – intentionally NOT connected to destination (no feedback)
    this.captureSource.connect(this.captureGain).connect(this.analyser!);
    this.captureStartedAt = performance.now();
    stream.getTracks().forEach((t) =>
      t.addEventListener('ended', () => {
        if (this.mode === 'capture') this.stopCapture();
      }),
    );
  }

  stopCapture() {
    this.captureStream?.getTracks().forEach((t) => t.stop());
    try {
      this.captureSource?.disconnect();
      this.captureGain?.disconnect();
    } catch {
      /* noop */
    }
    this.captureStream = null;
    this.captureSource = null;
    this.captureGain = null;
  }

  // -------------------------------------------------------------------------
  // SPOTIFY virtual clock
  // -------------------------------------------------------------------------

  setVirtual(cfg: VirtualConfig | null) {
    this.virtual = cfg;
    if (cfg) {
      this.teardownOther('spotify');
      this.mode = 'spotify';
    } else if (this.mode === 'spotify') {
      this.mode = 'idle';
    }
  }

  // -------------------------------------------------------------------------
  // Teardown
  // -------------------------------------------------------------------------

  private teardownOther(keep: EngineMode) {
    if (keep !== 'demo') this.sequencer?.pause();
    if (keep !== 'file') this.fileEl?.pause();
    if (keep !== 'capture') this.stopCapture();
  }

  /** Full stop (used when switching off the active source) */
  stopAll() {
    this.sequencer?.pause();
    this.fileEl?.pause();
    this.stopCapture();
    this.mode = 'idle';
    this.virtual = null;
  }

  // -------------------------------------------------------------------------
  // Transport clock
  // -------------------------------------------------------------------------

  now(): number {
    switch (this.mode) {
      case 'demo':
        return this.sequencer?.time() ?? 0;
      case 'file':
        return this.fileEl?.currentTime ?? 0;
      case 'capture':
        return this.captureStream ? (performance.now() - this.captureStartedAt) / 1000 : 0;
      case 'spotify':
        return this.virtual?.getTime() ?? 0;
      default:
        return 0;
    }
  }

  isPlaying(): boolean {
    switch (this.mode) {
      case 'demo':
        return this.sequencer?.isPlaying ?? false;
      case 'file':
        return !!this.fileEl && !this.fileEl.paused && !this.fileEl.ended;
      case 'capture':
        return !!this.captureStream;
      case 'spotify':
        return this.virtual?.isPlaying() ?? false;
      default:
        return false;
    }
  }

  get duration(): number {
    if (this.mode === 'demo') return this.sequencer?.duration ?? 0;
    if (this.mode === 'file') {
      const d = this.fileEl?.duration;
      return d && Number.isFinite(d) ? d : 0;
    }
    return 0;
  }

  // -------------------------------------------------------------------------
  // Analysis
  // -------------------------------------------------------------------------

  getFrame(): AudioFrame {
    const now = performance.now();
    if (this.lastCompute < 0 || now - this.lastCompute > 6) {
      this.computeFrame(now);
      this.lastCompute = now;
    }
    return this.frame;
  }

  private computeFrame(now: number) {
    const f = this.frame;
    const activeMode = this.mode;
    const playing = this.isPlaying();
    const useAnalyser = (activeMode === 'demo' || activeMode === 'file') && playing;
    const useCapture = activeMode === 'capture' && !!this.captureStream;

    let rawBass = 0, rawLowMid = 0, rawMid = 0, rawHighMid = 0, rawTreble = 0, rawEnergy = 0;
    let rawBeat = 0;
    const sens = this.sensitivity;

    if (useAnalyser || useCapture) {
      const analyser = this.analyser!;
      analyser.getByteFrequencyData(this.freqData);
      const bins = this.freqData.length;
      const nyquist = (this.ctx?.sampleRate ?? 48000) / 2;
      const hzPerBin = nyquist / bins;
      const band = (lo: number, hi: number) => {
        const a = Math.max(1, Math.floor(lo / hzPerBin));
        const b = Math.min(bins - 1, Math.ceil(hi / hzPerBin));
        let sum = 0;
        for (let i = a; i <= b; i++) sum += this.freqData[i];
        return sum / Math.max(1, b - a + 1) / 255;
      };
      const shape = (v: number, gain = 1) => clamp01(Math.pow(v, 1.25) * 1.38 * sens * gain);
      rawBass = shape(band(28, 120));
      rawLowMid = shape(band(120, 340));
      rawMid = shape(band(340, 1100));
      rawHighMid = shape(band(1100, 3200), 1.9);
      rawTreble = shape(band(3200, 11000), 4.0);
      rawEnergy = clamp01(rawBass * 0.34 + rawLowMid * 0.22 + rawMid * 0.2 + rawHighMid * 0.14 + rawTreble * 0.1);
      // log-spaced spectrum
      const spec = f.spectrum;
      const fMin = 32, fMax = 14000;
      for (let i = 0; i < SPECTRUM_BANDS; i++) {
        const lo = fMin * Math.pow(fMax / fMin, i / SPECTRUM_BANDS);
        const hi = fMin * Math.pow(fMax / fMin, (i + 1) / SPECTRUM_BANDS);
        let v = band(lo, Math.max(hi, lo + hzPerBin));
        // tilt: lift highs so bars & sparkles look balanced
        v *= 0.8 + (i / SPECTRUM_BANDS) * 2.4;
        spec[i] = shape(v, 1.15);
      }
      // beat detection
      const avg = this.lastBassAvg;
      if (rawBass > avg * 1.18 && rawBass > 0.32 && now - this.lastBeatAt > 190) {
        this.lastBeatAt = now;
        f.beatCount++;
        rawBeat = 1;
      }
      this.lastBassAvg = avg * 0.9 + rawBass * 0.1;
    } else if (activeMode === 'spotify' && this.virtual) {
      const v = this.virtual;
      const t = v.getTime();
      const playingV = v.isPlaying();
      const spec = f.spectrum;
      if (playingV) {
        const beatLen = 60 / v.bpm;
        const bp = t / beatLen;
        const beatIdx = Math.floor(bp);
        const p = bp - Math.floor(bp);
        const seed = v.seed ?? 1;
        const kick = Math.exp(-p * 6.0) * (beatIdx % 2 === 0 ? 1 : 0.86);
        const inSnare = beatIdx % 4 === 1 || beatIdx % 4 === 3;
        const snare = inSnare ? Math.exp(-p * 5.2) : Math.exp(-p * 11) * 0.14;
        const halfP = (bp * 2) % 1;
        const hat = Math.exp(-halfP * 8.5);
        const wob = 0.5 + 0.5 * Math.sin(t * 1.7 + seed);
        rawBass = clamp01((0.26 + 0.62 * kick + 0.12 * wob) * sens);
        rawLowMid = clamp01((0.2 + kick * 0.38 + snare * 0.28 + 0.1 * wob) * sens);
        rawMid = clamp01((0.2 + 0.22 * Math.abs(Math.sin(t * 0.9 + seed)) + snare * 0.34 + hat * 0.12) * sens);
        rawHighMid = clamp01((0.16 + hat * 0.34 + 0.12 * Math.sin(t * 2.3 + seed * 2)) * sens);
        rawTreble = clamp01((0.12 + hat * 0.42) * sens);
        rawEnergy = clamp01(rawBass * 0.34 + rawMid * 0.28 + rawHighMid * 0.2 + rawTreble * 0.12);
        rawBeat = Math.max(kick * 0.9, inSnare ? snare * 0.7 : 0);
        for (let i = 0; i < SPECTRUM_BANDS; i++) {
          const x = i / (SPECTRUM_BANDS - 1);
          const bassShape = Math.exp(-x * 7.5) * 1.25 * kick;
          const lowShape = Math.exp(-x * 2.4) * 0.42 * (0.35 + 0.65 * wob);
          const midShape = Math.exp(-Math.pow((x - 0.36) / 0.13, 2)) * 0.85 * snare;
          const hatShape = x > 0.48 ? Math.pow((x - 0.48) / 0.52, 1.6) * 0.85 * hat : 0;
          const shimmer = 0.16 * (0.5 + 0.5 * Math.sin(t * 3.1 + i * 1.31 + seed * 3.7)) * (1 - x * 0.45);
          const value = (bassShape + lowShape + midShape + hatShape + shimmer) * sens;
          spec[i] = clamp01(value);
        }
      } else {
        // paused: tiny idle shimmer
        rawBass = 0;
        for (let i = 0; i < SPECTRUM_BANDS; i++) spec[i] = 0.015 + 0.015 * Math.sin(now * 0.001 + i * 0.7);
      }
      f.bass = rawBass;
      f.lowMid = rawLowMid;
      f.mid = rawMid;
      f.highMid = rawHighMid;
      f.treble = rawTreble;
      f.energy = rawEnergy;
      // smooth beat decay
      const targetBeat = Math.max(rawBeat, f.beat * 0.9);
      f.beat = targetBeat < 0.01 ? 0 : targetBeat;
      f.time = t;
      f.playing = playingV;
      return;
    } else {
      // idle / paused: decay visuals
      f.bass *= 0.82;
      f.lowMid *= 0.82;
      f.mid *= 0.82;
      f.highMid *= 0.82;
      f.treble *= 0.82;
      f.energy *= 0.82;
      f.beat *= 0.86;
      for (let i = 0; i < SPECTRUM_BANDS; i++) f.spectrum[i] *= 0.84;
      f.time = this.now();
      f.playing = playing;
      return;
    }

    // smooth scalar levels slightly for buttery visuals
    const k = 0.62;
    f.bass += (rawBass - f.bass) * k;
    f.lowMid += (rawLowMid - f.lowMid) * k;
    f.mid += (rawMid - f.mid) * k;
    f.highMid += (rawHighMid - f.highMid) * k;
    f.treble += (rawTreble - f.treble) * k;
    f.energy += (rawEnergy - f.energy) * k;
    f.beat = Math.max(rawBeat, f.beat * 0.9);
    if (f.beat < 0.01) f.beat = 0;
    f.time = this.now();
    f.playing = playing;
  }
}

export const audioEngine = new AudioEngine();
