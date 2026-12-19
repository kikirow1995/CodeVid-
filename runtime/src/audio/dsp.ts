/**
 * Web Audio building blocks shared by every synth (sfx, instruments, ambience) and by live and
 * offline rendering alike: per-context caches, seamless noise, wavetables, envelopes,
 * saturation curves and a few sample-level DSP primitives for rendering buffers in JS.
 */
import { Prng } from './rng';

// ───────────────────────────── caches ─────────────────────────────

const caches = new WeakMap<BaseAudioContext, Map<string, unknown>>();

/** Per-context cache (PeriodicWaves and other objects bound to one context). */
export function cached<T>(ctx: BaseAudioContext, key: string, make: () => T): T {
  let m = caches.get(ctx);
  if (!m) {
    m = new Map();
    caches.set(ctx, m);
  }
  let v = m.get(key) as T | undefined;
  if (v === undefined) {
    v = make();
    m.set(key, v);
  }
  return v;
}

const buffers = new Map<string, AudioBuffer>();

/**
 * Rendered buffers are shared by every context with the same sample rate (AudioBuffers are not
 * bound to a context), so an export at the live rate reuses what the preview already rendered.
 */
export function sharedBuffer(ctx: BaseAudioContext, key: string, make: () => AudioBuffer): AudioBuffer {
  const k = `${ctx.sampleRate}:${key}`;
  let b = buffers.get(k);
  if (!b) {
    b = make();
    buffers.set(k, b);
  }
  return b;
}

// ───────────────────────────── buffers ─────────────────────────────

export function makeBuffer(ctx: BaseAudioContext, seconds: number, channels = 2): AudioBuffer {
  const length = Math.max(1, Math.ceil(seconds * ctx.sampleRate));
  return ctx.createBuffer(channels, length, ctx.sampleRate);
}

/**
 * Make a buffer loop seamlessly: render `extra` samples past the loop length, then crossfade
 * that overhang into the head (equal power). `data` has length n + extra; returns length n.
 */
export function seamless(data: Float32Array, n: number): Float32Array {
  const extra = data.length - n;
  const out = data.slice(0, n);
  for (let i = 0; i < extra; i++) {
    const x = (i + 0.5) / extra;
    const a = Math.sin(x * Math.PI * 0.5);
    const b = Math.cos(x * Math.PI * 0.5);
    out[i] = data[i] * a + data[n + i] * b;
  }
  return out;
}

function normalizeRms(d: Float32Array, target: number): void {
  let s = 0;
  for (let i = 0; i < d.length; i++) s += d[i] * d[i];
  const rms = Math.sqrt(s / Math.max(1, d.length));
  if (rms > 1e-9) {
    const g = target / rms;
    for (let i = 0; i < d.length; i++) d[i] *= g;
  }
}

export type NoiseColor = 'white' | 'pink' | 'brown';

/** Noise RMS of every noise buffer (so gains mean the same across colours). */
export const NOISE_RMS = 0.3;

/**
 * Stereo (decorrelated) seamless noise loop (3 s by default; ambience beds use longer loops so
 * low-frequency structure never audibly repeats), deterministic. Each channel is normalized to
 * NOISE_RMS. The 'mono' variant has identical channels (for centred sounds).
 */
export function noiseBuffer(ctx: BaseAudioContext, color: NoiseColor, mono = false, seconds = 3): AudioBuffer {
  return sharedBuffer(ctx, `noise:${color}:${mono ? 1 : 2}:${seconds}`, () => {
    const sr = ctx.sampleRate;
    const n = Math.floor(sr * seconds);
    const extra = Math.floor(sr * 0.08);
    const buf = ctx.createBuffer(2, n, sr);
    for (let c = 0; c < 2; c++) {
      const rng = new Prng((mono ? 9001 : 9001 + c * 7919) + Math.round(seconds * 10));
      const d = new Float32Array(n + extra);
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0, br = 0;
      for (let i = 0; i < d.length; i++) {
        const w = rng.next() * 2 - 1;
        if (color === 'white') d[i] = w;
        else if (color === 'pink') {
          b0 = 0.99886 * b0 + w * 0.0555179;
          b1 = 0.99332 * b1 + w * 0.0750759;
          b2 = 0.969 * b2 + w * 0.153852;
          b3 = 0.8665 * b3 + w * 0.3104856;
          b4 = 0.55 * b4 + w * 0.5329522;
          b5 = -0.7616 * b5 - w * 0.016898;
          d[i] = b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362;
          b6 = w * 0.115926;
        } else {
          br = (br + 0.02 * w) / 1.02;
          d[i] = br;
        }
      }
      // Remove DC (brown noise wanders).
      if (color !== 'white') {
        let mean = 0;
        for (let i = 0; i < d.length; i++) mean += d[i];
        mean /= d.length;
        let hp = 0;
        let prev = 0;
        for (let i = 0; i < d.length; i++) {
          const x = d[i] - mean;
          hp = 0.9995 * (hp + x - prev);
          prev = x;
          d[i] = hp;
        }
      }
      const loop = seamless(d, n);
      normalizeRms(loop, NOISE_RMS);
      buf.copyToChannel(loop as Float32Array<ArrayBuffer>, c);
      if (mono) {
        buf.copyToChannel(loop as Float32Array<ArrayBuffer>, 1);
        break;
      }
    }
    return buf;
  });
}

/** A looping noise source starting at a random point of the loop. */
export function noiseSource(ctx: BaseAudioContext, color: NoiseColor, rng: Prng, mono = false): AudioBufferSourceNode {
  const src = ctx.createBufferSource();
  src.buffer = noiseBuffer(ctx, color, mono);
  src.loop = true;
  (src as AudioBufferSourceNode & { _offset?: number })._offset = rng.next() * 2.5;
  return src;
}

/** Start a source at `when`; if `when` is in the past (late start), skip ahead accordingly. */
export function startAt(src: AudioScheduledSourceNode, when: number, offset = 0): void {
  const ctx = src.context;
  const now = ctx.currentTime;
  const late = Math.max(0, now - when);
  if (src instanceof AudioBufferSourceNode) {
    const base = (src as AudioBufferSourceNode & { _offset?: number })._offset ?? 0;
    const dur = src.buffer ? src.buffer.duration : 0;
    let off = base + offset + late * src.playbackRate.value;
    if (src.loop && dur > 0) off %= dur;
    if (!src.loop && dur > 0 && off >= dur) return;
    src.start(Math.max(when, now), Math.max(0, off));
  } else {
    src.start(Math.max(when, now));
  }
}

export function stopAt(src: AudioScheduledSourceNode, when: number): void {
  try {
    src.stop(Math.max(when, src.context.currentTime));
  } catch {
    /* already stopped */
  }
}

// ───────────────────────────── wavetables ─────────────────────────────

export type WaveName = OscillatorType | 'pulse25' | 'pulse12' | 'organ' | 'warm' | 'pianoBright' | 'pianoSoft' | 'clav' | 'reed' | 'brass';

function waveCoeffs(name: WaveName): { real: Float32Array; imag: Float32Array } | null {
  const N = 64;
  const real = new Float32Array(N);
  const imag = new Float32Array(N);
  switch (name) {
    case 'pulse25':
    case 'pulse12': {
      const duty = name === 'pulse25' ? 0.25 : 0.125;
      for (let n = 1; n < N; n++) real[n] = (2 / (n * Math.PI)) * Math.sin(n * Math.PI * duty);
      return { real, imag };
    }
    case 'organ': {
      // Drawbars 8' 4' 2⅔' 2' 1⅗' (classic "888000000"-ish with a touch of upper harmonics).
      const bars: [number, number][] = [[1, 1], [2, 0.8], [3, 0.55], [4, 0.45], [6, 0.18], [8, 0.12]];
      for (const [h, a] of bars) imag[h] = a;
      return { real, imag };
    }
    case 'warm': {
      // Saw with a rolled-off top: rich but never buzzy.
      for (let n = 1; n < N; n++) imag[n] = (1 / n) * Math.exp(-n / 14);
      return { real, imag };
    }
    case 'pianoBright': {
      for (let n = 1; n < 24; n++) imag[n] = (1 / Math.pow(n, 1.1)) * (n % 7 === 0 ? 0.3 : 1) * Math.exp(-n / 18);
      return { real, imag };
    }
    case 'pianoSoft': {
      const a = [0, 1, 0.42, 0.2, 0.12, 0.06, 0.04, 0.02];
      for (let n = 1; n < a.length; n++) imag[n] = a[n];
      return { real, imag };
    }
    case 'clav': {
      for (let n = 1; n < 40; n++) imag[n] = (n % 2 === 0 ? 0.55 : 1) / Math.pow(n, 0.9);
      return { real, imag };
    }
    case 'reed': {
      // Odd-heavy, nasal (sax-ish).
      for (let n = 1; n < 32; n++) imag[n] = (n % 2 ? 1 : 0.35) / Math.pow(n, 1.05) * (n === 3 || n === 5 ? 1.4 : 1);
      return { real, imag };
    }
    case 'brass': {
      for (let n = 1; n < 40; n++) imag[n] = 1 / Math.pow(n, 0.85) * Math.exp(-n / 22);
      return { real, imag };
    }
    default:
      return null;
  }
}

export function makeOsc(ctx: BaseAudioContext, wave: WaveName, freq: number, detune = 0): OscillatorNode {
  const o = ctx.createOscillator();
  const coeffs = waveCoeffs(wave);
  if (coeffs) {
    o.setPeriodicWave(cached(ctx, 'wave:' + wave, () => ctx.createPeriodicWave(coeffs.real, coeffs.imag)));
  } else {
    o.type = wave as OscillatorType;
  }
  o.frequency.value = Math.max(1, Math.min(ctx.sampleRate / 2 - 1, freq));
  if (detune) o.detune.value = detune;
  return o;
}

// ───────────────────────────── curves ─────────────────────────────

const curveCache = new Map<string, Float32Array>();

/** tanh saturation, normalized so ±1 maps to ±1. `asym` adds even harmonics. */
export function satCurve(drive: number, asym = 0): Float32Array {
  const key = `${drive.toFixed(2)}:${asym.toFixed(2)}`;
  let c = curveCache.get(key);
  if (!c) {
    const n = 2048;
    c = new Float32Array(n);
    const norm = Math.tanh(drive * (1 + asym));
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1)) * 2 - 1;
      c[i] = Math.tanh(drive * (x + asym * x * x)) / norm;
    }
    // Remove the DC the asymmetry introduces at x = 0.
    const mid = c[n >> 1];
    for (let i = 0; i < n; i++) c[i] -= mid;
    curveCache.set(key, c);
  }
  return c;
}

/**
 * Final safety clipper: unity below `knee`, smoothly saturating towards `ceiling` (linear) and
 * never exceeding it. A WaveShaper maps its curve over input −1…1 and clamps beyond, so even
 * overs stay under the ceiling (use oversample 'none' to keep that guarantee exact).
 */
export function ceilingCurve(knee = 0.72, ceiling = 0.885): Float32Array {
  const key = `ceil:${knee}:${ceiling}`;
  let c = curveCache.get(key);
  if (!c) {
    const n = 8193;
    c = new Float32Array(n);
    const range = ceiling - knee;
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1)) * 2 - 1;
      const a = Math.abs(x);
      const y = a <= knee ? a : knee + range * Math.tanh((a - knee) / range);
      c[i] = Math.sign(x) * Math.min(y, ceiling);
    }
    curveCache.set(key, c);
  }
  return c;
}

// ───────────────────────────── nodes ─────────────────────────────

export function gain(ctx: BaseAudioContext, value = 1): GainNode {
  const g = ctx.createGain();
  g.gain.value = value;
  return g;
}

export function filter(ctx: BaseAudioContext, type: BiquadFilterType, freq: number, q = 0.707, gainDb = 0): BiquadFilterNode {
  const f = ctx.createBiquadFilter();
  f.type = type;
  f.frequency.value = Math.max(10, Math.min(ctx.sampleRate / 2 - 10, freq));
  f.Q.value = q;
  if (gainDb) f.gain.value = gainDb;
  return f;
}

export function panner(ctx: BaseAudioContext, pan: number): AudioNode {
  if (typeof (ctx as BaseAudioContext & { createStereoPanner?: unknown }).createStereoPanner === 'function') {
    const p = ctx.createStereoPanner();
    p.pan.value = Math.max(-1, Math.min(1, pan || 0));
    return p;
  }
  return gain(ctx, 1);
}

export function shaper(ctx: BaseAudioContext, curve: Float32Array, oversample: OverSampleType = '2x'): WaveShaperNode {
  const w = ctx.createWaveShaper();
  w.curve = curve as Float32Array<ArrayBuffer>;
  w.oversample = oversample;
  return w;
}

/** Connect a chain a → b → c …; returns the last node. */
export function chain(...nodes: AudioNode[]): AudioNode {
  for (let i = 0; i < nodes.length - 1; i++) nodes[i].connect(nodes[i + 1]);
  return nodes[nodes.length - 1];
}

// ───────────────────────────── envelopes ─────────────────────────────

const SILENT = 0.0001;

/** Percussive envelope: 0 → peak in `attack`, exponential decay to silence over `decay`. Returns end time. */
export function perc(p: AudioParam, t: number, peak: number, attack: number, decay: number): number {
  const a = Math.max(0.0005, attack);
  p.setValueAtTime(0, t);
  p.linearRampToValueAtTime(Math.max(SILENT * 2, peak), t + a);
  p.exponentialRampToValueAtTime(SILENT, t + a + Math.max(0.005, decay));
  p.setValueAtTime(0, t + a + Math.max(0.005, decay) + 0.001);
  return t + a + decay + 0.002;
}

/**
 * Gate envelope (ADSR) for a note held `dur` seconds. Sustain is a fraction of peak; decay and
 * release are times to (near) silence. Returns the end time.
 */
export function adsr(p: AudioParam, t: number, dur: number, peak: number, a: number, d: number, s: number, r: number): number {
  const att = Math.max(0.002, Math.min(a, Math.max(0.002, dur * 0.95)));
  const rel = t + Math.max(dur, att);
  p.setValueAtTime(0, t);
  p.linearRampToValueAtTime(peak, t + att);
  if (s < 0.999) p.setTargetAtTime(peak * s, t + att, Math.max(0.005, d / 4));
  p.setTargetAtTime(0, rel, Math.max(0.004, r / 6));
  return rel + r;
}

/** Linear ramp of a param between two values over [t0, t1] (exponential when both > 0 and exp=true). */
export function sweep(p: AudioParam, t0: number, v0: number, t1: number, v1: number, exp = true): void {
  p.setValueAtTime(v0, t0);
  if (exp && v0 > 0 && v1 > 0) p.exponentialRampToValueAtTime(v1, Math.max(t0 + 0.001, t1));
  else p.linearRampToValueAtTime(v1, Math.max(t0 + 0.001, t1));
}

/** LFO modulating a param: returns the oscillator (already started). */
export function lfo(ctx: BaseAudioContext, target: AudioParam, rate: number, depth: number, t: number, end: number, type: OscillatorType = 'sine', delay = 0): OscillatorNode {
  const o = ctx.createOscillator();
  o.type = type;
  o.frequency.value = rate;
  const g = ctx.createGain();
  if (delay > 0) {
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(depth, t + delay);
  } else g.gain.value = depth;
  o.connect(g).connect(target);
  startAt(o, t);
  stopAt(o, end);
  return o;
}

// ───────────────────────────── sample-level DSP (JS buffer rendering) ─────────────────────────────

/** RBJ biquad for JS rendering. */
export class Biquad {
  private b0 = 1; private b1 = 0; private b2 = 0; private a1 = 0; private a2 = 0;
  private x1 = 0; private x2 = 0; private y1 = 0; private y2 = 0;
  constructor(private readonly sr: number, type: 'lowpass' | 'highpass' | 'bandpass' | 'peak', freq: number, q = 0.707, gainDb = 0) {
    this.set(type, freq, q, gainDb);
  }
  set(type: 'lowpass' | 'highpass' | 'bandpass' | 'peak', freq: number, q = 0.707, gainDb = 0): void {
    const w0 = (2 * Math.PI * Math.min(freq, this.sr * 0.45)) / this.sr;
    const cos = Math.cos(w0);
    const alpha = Math.sin(w0) / (2 * q);
    let b0: number, b1: number, b2: number, a0: number, a1: number, a2: number;
    if (type === 'lowpass') {
      b0 = (1 - cos) / 2; b1 = 1 - cos; b2 = (1 - cos) / 2; a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
    } else if (type === 'highpass') {
      b0 = (1 + cos) / 2; b1 = -(1 + cos); b2 = (1 + cos) / 2; a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
    } else if (type === 'bandpass') {
      b0 = alpha; b1 = 0; b2 = -alpha; a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
    } else {
      const A = Math.pow(10, gainDb / 40);
      b0 = 1 + alpha * A; b1 = -2 * cos; b2 = 1 - alpha * A; a0 = 1 + alpha / A; a1 = -2 * cos; a2 = 1 - alpha / A;
    }
    this.b0 = b0 / a0; this.b1 = b1 / a0; this.b2 = b2 / a0; this.a1 = a1 / a0; this.a2 = a2 / a0;
  }
  run(x: number): number {
    const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1; this.x1 = x; this.y2 = this.y1; this.y1 = y;
    return y;
  }
}

/** One-pole lowpass coefficient for cutoff `freq`. */
export function onePole(freq: number, sr: number): number {
  return 1 - Math.exp((-2 * Math.PI * freq) / sr);
}

/** Band-limited square via polyBLEP (phase 0…1, dt = freq/sr). */
export function polyBlep(t: number, dt: number): number {
  if (t < dt) {
    const x = t / dt;
    return x + x - x * x - 1;
  }
  if (t > 1 - dt) {
    const x = (t - 1) / dt;
    return x * x + x + x + 1;
  }
  return 0;
}

export function squareBL(phase: number, dt: number, duty = 0.5): number {
  let v = phase < duty ? 1 : -1;
  v += polyBlep(phase, dt);
  let p2 = phase - duty;
  if (p2 < 0) p2 += 1;
  v -= polyBlep(p2, dt);
  return v;
}

/** Render a buffer from a sample function, cached per context under `key`. */
export function rendered(ctx: BaseAudioContext, key: string, seconds: number, channels: 1 | 2, fill: (ch: Float32Array[], sr: number) => void): AudioBuffer {
  return sharedBuffer(ctx, 'buf:' + key, () => {
    const buf = makeBuffer(ctx, seconds, channels);
    const data: Float32Array[] = [];
    for (let c = 0; c < channels; c++) data.push(new Float32Array(buf.length));
    fill(data, ctx.sampleRate);
    for (let c = 0; c < channels; c++) {
      const d = data[c];
      for (let i = 0; i < d.length; i++) if (!Number.isFinite(d[i])) d[i] = 0;
      buf.copyToChannel(d as Float32Array<ArrayBuffer>, c);
    }
    return buf;
  });
}

/** Play a rendered buffer as a one-shot: returns the source (connected to `out` via a gain). */
export function playBuffer(ctx: BaseAudioContext, buf: AudioBuffer, out: AudioNode, when: number, vol: number, rate = 1): { src: AudioBufferSourceNode; gain: GainNode; end: number } {
  const src = ctx.createBufferSource();
  src.buffer = buf;
  src.playbackRate.value = rate;
  const g = gain(ctx, vol);
  src.connect(g).connect(out);
  startAt(src, when);
  return { src, gain: g, end: when + buf.duration / rate };
}
