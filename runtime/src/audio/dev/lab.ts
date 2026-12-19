/**
 * Audio lab (development only, never part of the runtime bundle): renders individual sound
 * effects, instrument notes, ambience beds and whole music pieces offline with the real
 * synthesis code, so their levels and spectra can be measured numerically. Loaded by
 * runtime/src/audio/dev/lab.mjs into headless Chromium as window.__AUDIO_LAB__.
 */
import type { AmbienceName, MusicGenre, MusicMood, SfxName } from '../../api';
import { AmbiencePerformer } from '../ambience/perform';
import { Estimator } from '../analysis/estimate';
import type { AudioCore } from '../core';
import { buildMixGraph, type MixGraph } from '../graph';
import { Composer } from '../music/compose';
import { instrument } from '../music/instruments';
import { buildPlan, chooseKey, defaultBpm, resolveMoodGenre } from '../music/plan';
import { MusicPerformer } from '../music/track';
import type { PerfEnv } from '../perform';
import type { AmbienceRec, MusicRec, SfxRec } from '../records';
import { Prng, hash32 } from '../rng';
import { sfxParams, synthSfx, SFX, SFX_NAMES } from '../sfx';
import { midiToFreq } from '../util';

interface RenderOpts {
  sr?: number;
  /** Include the master chain (compressor, limiter, ceiling). Default false (raw bus sum). */
  master?: boolean;
}

function setup(dur: number, o: RenderOpts): { ctx: OfflineAudioContext; graph: MixGraph; env: PerfEnv } {
  const sr = o.sr ?? 48000;
  const ctx = new OfflineAudioContext({ numberOfChannels: 2, length: Math.ceil(dur * sr), sampleRate: sr });
  const graph = buildMixGraph(ctx);
  if (o.master) graph.out.connect(ctx.destination);
  else graph.master.connect(ctx.destination);
  const env: PerfEnv = { ctx, graph, toCtx: (t) => t, rate: 1, live: false, warn: (_k, m) => console.warn(m) };
  return { ctx, graph, env };
}

async function finish(ctx: OfflineAudioContext): Promise<Float32Array[]> {
  const buf = await ctx.startRendering();
  return [buf.getChannelData(0).slice(), buf.getChannelData(1).slice()];
}

const base = { from: 0, setup: true, vol: 1, volPts: [], fadeIn: 0, stopT: Infinity, stopFade: 0, long: true };

const lab = {
  sfxNames: SFX_NAMES,

  async sfx(name: SfxName, opts: { pitch?: number; length?: number; seed?: number; volume?: number } = {}, ro: RenderOpts = {}): Promise<Float32Array[]> {
    const def = SFX[name];
    const len = opts.length ?? 0;
    const dur = Math.max(def.dur, len + 3.5) + 0.8;
    const { ctx, graph } = setup(dur, ro);
    const p = sfxParams(name, opts.seed ?? 1, { volume: opts.volume ?? 1, pitch: opts.pitch ?? 1, pan: 0, variation: 0, length: len });
    synthSfx(ctx, graph.buses.sfx, graph.send.sfx, 0.05, p);
    return finish(ctx);
  },

  async notes(id: string, notes: { t: number; dur: number; midi: number; vel: number }[], dur: number, kit = 'electronic', ro: RenderOpts = {}): Promise<Float32Array[]> {
    const { ctx, graph } = setup(dur, ro);
    const def = instrument(id);
    if (!def) throw new Error('unknown instrument ' + id);
    const busIn = ctx.createGain();
    busIn.gain.value = def.level;
    busIn.connect(graph.buses.music);
    const wet = ctx.createGain();
    wet.gain.value = def.wet * def.level;
    wet.connect(graph.send.music);
    busIn.connect(wet);
    notes.forEach((n, i) => {
      def.play({
        ctx, dest: busIn, wet, when: n.t, dur: n.dur, freq: midiToFreq(n.midi), vel: n.vel, pan: 0,
        rng: new Prng(hash32(7, i)), kit: kit as never, x: n.dur,
      });
    });
    return finish(ctx);
  },

  async ambience(name: AmbienceName, dur: number, seed = 5, ro: RenderOpts = {}): Promise<Float32Array[]> {
    const { ctx, env } = setup(dur, ro);
    const rec: AmbienceRec = { ...base, id: 1, kind: 'ambience', bus: 'ambience', start: 0, name, seed };
    const p = new AmbiencePerformer(env, rec, 0);
    p.advance(dur);
    return finish(ctx);
  },

  async music(o: { mood?: MusicMood; genre?: MusicGenre; bpm?: number; seed?: number; intensity?: number; duration?: number; stem?: string }, dur: number, ro: RenderOpts = { master: true }): Promise<{ data: Float32Array[]; bpm: number; key: string; genre: string; mood: string; sections: string }> {
    const { ctx, env } = setup(dur, ro);
    const mg = resolveMoodGenre(o.mood, o.genre);
    const seed = o.seed ?? 3;
    const rng = new Prng(hash32(seed, 0xb9));
    const plan = buildPlan({
      mood: mg.mood, genre: mg.genre, bpm: o.bpm ?? defaultBpm(mg.mood, mg.genre, rng), key: chooseKey(mg.mood, rng), seed,
      start: 0, duration: o.duration, structure: null, barsPerSection: null,
    });
    const intensity = o.intensity ?? 0.6;
    const composer = new Composer(plan, () => intensity);
    if (o.stem) {
      // Keep only one instrument group ("drums", "bass", "chords", "lead", "fx") to measure the balance.
      const all = composer.notesIn.bind(composer);
      const stem = o.stem;
      composer.notesIn = (from, to, into = []) => {
        for (const n of all(from, to, [])) if (instrument(n.inst)?.group === stem) into.push(n);
        return into;
      };
    }
    const rec: MusicRec = { ...base, id: 2, kind: 'music', bus: 'music', start: 0, intensity, intPts: [], plan: () => plan, composer: () => composer };
    const p = new MusicPerformer(env, rec, 0);
    p.advance(dur);
    const data = await finish(ctx);
    return { data, bpm: plan.req.bpm, key: plan.keyLabel, genre: mg.genre, mood: mg.mood, sections: plan.sections.map((s) => `${s.name}:${s.bars}`).join(' ') };
  },
};

/** Master-chain transfer: steady 1 kHz sine at `db` dBFS into graph.master → output RMS (dB) over the last second. */
async function chainGain(db: number, hz = 1000): Promise<number> {
  const { ctx, graph } = setup(3, { master: true });
  const o = ctx.createOscillator();
  o.frequency.value = hz;
  const g = ctx.createGain();
  g.gain.value = Math.pow(10, db / 20) * Math.SQRT2;
  o.connect(g).connect(graph.master);
  o.start(0);
  const [l] = await finish(ctx);
  let s = 0;
  for (let i = l.length - 48000; i < l.length; i++) s += l[i] * l[i];
  return 10 * Math.log10(s / 48000);
}

/**
 * The analyser's ESTIMATED mix RMS (10 ms steps) for a note list played by one instrument, so the
 * estimate can be compared with the measured render of the same notes.
 */
(lab as Record<string, unknown>).estimateNotes = (id: string, notes: { t: number; dur: number; midi: number; vel: number }[], dur: number) => {
  const evs = notes.map((n) => ({ ...n, inst: id, pan: 0, x: n.dur }));
  const composer = { barAt: (t: number) => Math.floor(t / 2), notes: (b: number) => evs.filter((n) => n.t >= b * 2 && n.t < b * 2 + 2) };
  const rec = { ...base, id: 3, kind: 'music', bus: 'music', start: 0, intensity: 0.6, intPts: [], plan: () => ({ spec: {} }), composer: () => composer } as unknown as MusicRec;
  return estimateSeries(rec, dur);
};

(lab as Record<string, unknown>).estimateSfx = (name: SfxName, dur: number) => {
  const p = sfxParams(name, 1, { volume: 1, pitch: 1, pan: 0, variation: 0, length: 0 });
  const rec = { ...base, long: false, id: 4, kind: 'sfx', bus: 'sfx', start: 0.05, p, dur: SFX[name].dur } as unknown as SfxRec;
  return estimateSeries(rec, dur);
};

function estimateSeries(rec: MusicRec | SfxRec, dur: number): number[] {
  const flat = { v0: 1, pts: [] };
  const core = { log: [rec], ducks: [], gains: { music: flat, sfx: flat, voice: flat, ambience: flat, master: flat } } as unknown as AudioCore;
  const est = new Estimator(core);
  const out: number[] = [];
  for (let t = 0; t < dur; t += 0.01) {
    est.update(t, 0.01);
    out.push((est as unknown as { total: number }).total);
  }
  return out;
}

(lab as Record<string, unknown>).chain = async (levels: number[], hz = 1000) => {
  const out: number[] = [];
  for (const db of levels) out.push(await chainGain(db, hz));
  return out;
};

(window as unknown as { __AUDIO_LAB__: typeof lab }).__AUDIO_LAB__ = lab;
