/**
 * What performers schedule, checked against a stand-in AudioContext that is as strict about times
 * as a browser (happy-dom has no Web Audio).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AudioEngine as Engine } from './engine';
import type { Kernel } from '../kernel';
import { createAudioApi } from './api-audio';
import { ParamTimeline } from './automation';
import { AudioEngine } from './engine';
import { buildMixGraph } from './graph';
import { RecChain, type PerfEnv } from './perform';
import { createPerformer } from './performers';
import type { MusicRec, Rec, SfxRec } from './records';
import { SFX_NAMES, sfxDuration, sfxParams } from './sfx';

const time = (t: number): number => {
  if (!Number.isFinite(t) || t < 0) throw new RangeError(`Time must be a finite non-negative number: ${t}`);
  return t;
};

/** An AudioParam that can be read at any time. */
class Param {
  readonly line: ParamTimeline;
  constructor(private base: number, private readonly ctx: { currentTime: number }) {
    this.line = new ParamTimeline(base);
  }
  get value(): number {
    return this.base;
  }
  set value(v: number) {
    this.base = v;
    this.line.set(v, this.ctx.currentTime);
  }
  setValueAtTime(v: number, t: number): void { this.line.set(v, time(t)); }
  linearRampToValueAtTime(v: number, t: number): void { this.line.ramp('linear', v, time(t), this.ctx.currentTime); }
  exponentialRampToValueAtTime(v: number, t: number): void { this.line.ramp('exponential', v, time(t), this.ctx.currentTime); }
  setTargetAtTime(v: number, t: number, tau: number): void { this.line.target(v, time(t), tau); }
  setValueCurveAtTime(v: number[], t: number, d: number): void { this.line.curve(v, time(t), d); }
  cancelScheduledValues(t: number): void { this.line.cancel(time(t)); }
}

class FakeBuffer {
  private readonly data: Float32Array[];
  constructor(readonly numberOfChannels: number, readonly length: number, readonly sampleRate: number) {
    this.data = Array.from({ length: numberOfChannels }, () => new Float32Array(length));
  }
  get duration(): number { return this.length / this.sampleRate; }
  getChannelData(c: number): Float32Array { return this.data[c]; }
  copyToChannel(d: Float32Array, c: number): void { this.data[c].set(d.subarray(0, this.length)); }
}

const started: { when: number; offset: number; buffer: FakeBuffer | null }[] = [];

class FakeBufferSource {}

class FakeContext {
  currentTime = 0;
  readonly sampleRate: number;
  readonly destination = this.node();
  readonly state = 'running';
  readonly rendered: FakeBuffer;
  constructor(channels = 2, length = 1, sampleRate = 8000) {
    this.sampleRate = sampleRate;
    this.rendered = new FakeBuffer(channels, length, sampleRate);
  }
  private node(params: Record<string, number> = {}): Record<string, unknown> {
    const n: Record<string, unknown> = { context: this, connect: (to: unknown) => to, disconnect: () => undefined };
    for (const [k, v] of Object.entries(params)) n[k] = new Param(v, this);
    return n;
  }
  private source(params: Record<string, number>, like: object = {}): Record<string, unknown> {
    const n = Object.assign(like, this.node(params), { buffer: null as FakeBuffer | null, loop: false });
    return Object.assign(n, {
      setPeriodicWave: () => undefined,
      start: (when = 0, offset = 0) => started.push({ when: time(when), offset: time(offset), buffer: n.buffer }),
      stop: (when = 0) => void time(when),
    });
  }
  createGain = () => this.node({ gain: 1 });
  createBiquadFilter = () => this.node({ frequency: 350, Q: 1, gain: 0, detune: 0 });
  createStereoPanner = () => this.node({ pan: 0 });
  createDynamicsCompressor = () => this.node({ threshold: 0, knee: 0, ratio: 1, attack: 0, release: 0 });
  createDelay = () => this.node({ delayTime: 0 });
  createOscillator = () => this.source({ frequency: 440, detune: 0 });
  createBufferSource = () => this.source({ playbackRate: 1, detune: 0 }, new FakeBufferSource());
  createWaveShaper = () => this.node();
  createConvolver = () => this.node();
  createChannelMerger = () => this.node();
  createChannelSplitter = () => this.node();
  createPeriodicWave = () => ({});
  createBuffer = (c: number, n: number, sr: number) => new FakeBuffer(c, n, sr);
  startRendering = () => Promise.resolve(this.rendered);
}

beforeEach(() => {
  started.length = 0;
  vi.stubGlobal('AudioBufferSourceNode', FakeBufferSource);
  vi.stubGlobal('StereoPannerNode', class {});
  vi.stubGlobal('OfflineAudioContext', FakeContext);
});

const base = { id: 1, bus: 'sfx' as const, setup: true, vol: 1, volPts: [], fadeIn: 0, stopT: Infinity, stopFade: 0, long: true };

/** A new live context (its time starts at 0) whose piece is already at clock time `clock`. */
function live(clock: number): { env: PerfEnv; ctx: FakeContext; warnings: string[] } {
  const ctx = new FakeContext();
  const warnings: string[] = [];
  const real = ctx as unknown as BaseAudioContext;
  const env: PerfEnv = { ctx: real, graph: buildMixGraph(real), toCtx: (t) => t - clock + 0.025, rate: 1, live: true, warn: (_, m) => warnings.push(m) };
  return { env, ctx, warnings };
}

describe('sounds joined part-way', () => {
  it('goes on with every long effect from the right place', async () => {
    for (const name of SFX_NAMES) {
      const p = sfxParams(name, 7, { volume: 1, pitch: 1, pan: 0, variation: 0, length: 6 });
      const rec: SfxRec = { ...base, start: 1, from: 1, kind: 'sfx', p, dur: sfxDuration(p) };
      if (rec.dur < 1) continue;
      const { env, warnings } = live(1.5);
      started.length = 0;
      createPerformer(env, rec, 1.5);
      await Promise.resolve();
      await Promise.resolve();
      expect(warnings, name).toEqual([]);
      const own = started.find((s) => s.buffer?.numberOfChannels === 4);
      expect(own?.offset, name).toBeCloseTo(0.475, 2);
    }
  });

  it('plays a sound that is only a moment late in full', () => {
    const { env, warnings } = live(1.05);
    const rec = { ...base, start: 1, from: 1, kind: 'tone', freq: 220, dur: 4, wave: 'sine', attack: 0.01, release: 0.1 } as Rec;
    createPerformer(env, rec, 1.05);
    expect(warnings).toEqual([]);
    expect(started).toEqual([{ when: 0, offset: 0, buffer: null }]);
  });
});

describe('RecChain', () => {
  it('brings an endless sound up to its full level, however long the fade', () => {
    const { env } = live(0);
    const rec = { ...base, bus: 'ambience', start: 0, from: 0, fadeIn: 3, kind: 'ambience', name: 'rain', seed: 1 } as Rec;
    const chain = new RecChain(env, rec, 0) as unknown as { fades: { gain: Param }[]; vols: { gain: Param }[]; applyVolume(t: number): void };
    for (const f of chain.fades) {
      expect(f.gain.line.valueAt(1.525)).toBeCloseTo(0.5);
      expect(f.gain.line.valueAt(60)).toBe(1);
    }
    rec.volPts.push({ t: 5, v: 0.5 });
    chain.applyVolume(0);
    expect(chain.vols[0].gain.line.valueAt(60)).toBeCloseTo(0.5);
  });
});

describe('music and the length of the piece', () => {
  function engine(): { api: ReturnType<typeof createAudioApi>; e: Engine; clock: { time: number; duration?: number }; logs: string[] } {
    const clock: { time: number; duration?: number } = { time: 0 };
    const logs: string[] = [];
    const k = {
      clock, mode: 'headless', boot: { seed: 1 }, uses: {}, services: {}, cv: {}, assets: new Map(),
      log: (_: string, ...a: unknown[]) => logs.push(a.join(' ')), reportError: () => undefined, hold: () => undefined, real: {},
    } as unknown as Kernel;
    const e = new AudioEngine(k);
    return { api: createAudioApi(e), e, clock, logs };
  }
  const planOf = (e: Engine) => (e.core.log.find((r) => r.kind === 'music') as MusicRec).plan();

  it('plans an ending when the tempo is read before CV.duration() is called', () => {
    const a = engine();
    const track = a.api.music({ mood: 'calm', genre: 'piano' });
    const { bpm, key } = track;
    track.barTime(6);
    a.clock.duration = 12;
    a.e.core.setupPhase = false; // the piece starts: nothing asked for the plan in between
    expect(planOf(a.e)).toMatchObject({ endless: false, end: 12 });
    expect([track.bpm, track.key]).toEqual([bpm, key]);
    expect(track.section).not.toBe('');
  });

  it('keeps its form once the piece has begun, and says so', () => {
    const a = engine();
    a.api.music({ genre: 'house' });
    a.e.core.setupPhase = false;
    expect(planOf(a.e).endless).toBe(true);
    a.clock.duration = 20;
    expect(planOf(a.e).endless).toBe(true);
    expect(planOf(a.e).endless).toBe(true);
    expect(a.logs.filter((l) => l.includes('CV.duration()'))).toHaveLength(1);
  });
});
