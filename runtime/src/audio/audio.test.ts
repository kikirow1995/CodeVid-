/**
 * Unit tests for the audio module's pure parts: registries and name resolution, record
 * timelines, ducking, clock sync, ambience event planning, speech timing, the analyser
 * estimator and the music mix template. (Sound itself is verified with the audio lab and the
 * harness — happy-dom has no Web Audio.)
 */
import { describe, expect, it } from 'vitest';
import { AMBIENCE, AMBIENCE_NAMES } from './ambience/defs';
import { blockEvents, layerDrift } from './ambience/perform';
import { Estimator } from './analysis/estimate';
import { estimateSpeechDuration, speechEnvelope } from './analysis/speech';
import type { Kernel } from '../kernel';
import { AudioCore } from './core';
import { duckBreakpoints, duckValue, exportDucks, type DuckSpan } from './ducking';
import { Composer } from './music/compose';
import { GENRES, GENRE_SPECS, MOODS, stemGain } from './music/genres';
import { INSTRUMENT_IDS, instrument } from './music/instruments';
import { buildPlan, chooseKey } from './music/plan';
import { breakpoints, effectiveEnd, fadeAt, pushPoint, sourcePos, stepAt, volumeAt, type BufferRec, type MusicRec, type Rec, type SfxRec } from './records';
import { Prng } from './rng';
import { SFX, SFX_NAMES, resolveSfx, sfxDuration, sfxParams } from './sfx';
import { ClockSync, LEAD } from './sync';
import type { AudioEngine } from './engine';
import { resolveName } from './util';
import { createVoiceApi } from './voice';

const base = { id: 1, bus: 'sfx' as const, start: 1, from: 1, setup: true, vol: 1, volPts: [], fadeIn: 0, stopT: Infinity, stopFade: 0, long: false };

function sfxRec(name: (typeof SFX_NAMES)[number], start: number): SfxRec {
  const p = sfxParams(name, 7, { volume: 1, pitch: 1, pan: 0, variation: 0, length: 0 });
  return { ...base, start, from: start, kind: 'sfx', p, dur: sfxDuration(p) };
}

describe('sound-effect registry', () => {
  it('defines all 51 effects with sane metadata', () => {
    expect(SFX_NAMES.length).toBe(51);
    expect(new Set(SFX_NAMES).size).toBe(51);
    for (const n of SFX_NAMES) {
      const d = SFX[n];
      expect(d, n).toBeTruthy();
      expect(d.dur).toBeGreaterThan(0);
      expect(d.gain).toBeGreaterThan(0);
      expect(d.gain).toBeLessThan(4);
      expect(d.model.level).toBeGreaterThan(0);
      expect(d.wet).toBeGreaterThanOrEqual(0);
    }
  });

  it('resolves AI-style names', () => {
    expect(resolveSfx('coin')).toEqual({ name: 'coin', exact: true });
    expect(resolveSfx('woosh')?.name).toBe('whoosh');
    expect(resolveSfx('Laser.wav')?.name).toBe('laser');
    expect(resolveSfx('power-up')?.name).toBe('powerup');
    expect(resolveSfx('Wind Gust')?.name).toBe('wind-gust');
    expect(resolveSfx('explosio')?.name).toBe('explosion');
    expect(resolveSfx('qqqqqq')).toBeNull();
    expect(resolveSfx(42)).toBeNull();
  });

  it('derives deterministic per-trigger variation', () => {
    const a = sfxParams('hit', 99, { volume: 1, pitch: 1, pan: 0, variation: 1, length: 0 });
    const b = sfxParams('hit', 99, { volume: 1, pitch: 1, pan: 0, variation: 1, length: 0 });
    const c = sfxParams('hit', 100, { volume: 1, pitch: 1, pan: 0, variation: 1, length: 0 });
    expect(a).toEqual(b);
    expect(a.pitch).not.toBe(c.pitch);
    expect(Math.abs(Math.log2(a.pitch)) * 12).toBeLessThanOrEqual(1.5 + 1e-9);
    expect(a.jitter).toBeLessThanOrEqual(0.018);
    const flat = sfxParams('hit', 99, { volume: 1, pitch: 1, pan: 0, variation: 0, length: 0 });
    expect(flat.pitch).toBe(1);
    expect(flat.jitter).toBe(0);
  });

  it('stretches only stretchable effects', () => {
    const r = sfxParams('riser', 1, { volume: 1, pitch: 1, pan: 0, variation: 0, length: 4 });
    expect(sfxDuration(r)).toBeCloseTo(4.15, 5);
    const c = sfxParams('coin', 1, { volume: 1, pitch: 1, pan: 0, variation: 0, length: 4 });
    expect(c.length).toBe(0);
    expect(sfxDuration(c)).toBe(SFX.coin.dur);
  });
});

describe('name resolution for ambience, moods and genres', () => {
  it('covers all names', () => {
    expect(AMBIENCE_NAMES.length).toBe(16);
    for (const n of AMBIENCE_NAMES) expect(AMBIENCE[n], n).toBeTruthy();
    expect(MOODS.length).toBe(14);
    expect(GENRES.length).toBe(14);
    for (const g of GENRES) expect(GENRE_SPECS[g], g).toBeTruthy();
  });

  it('normalizes case, spaces and separators', () => {
    expect(resolveName('Room Tone', AMBIENCE_NAMES, {})?.name).toBe('room-tone');
    expect(resolveName('roomtone', AMBIENCE_NAMES, {})?.name).toBe('room-tone');
    expect(resolveName('', AMBIENCE_NAMES, {})).toBeNull();
  });
});

describe('record timelines', () => {
  it('fades in, stops with a fade and ends', () => {
    const r: SfxRec = { ...sfxRec('bell', 1), fadeIn: 0.5 };
    expect(fadeAt(r, 0.9)).toBe(0);
    expect(fadeAt(r, 1.25)).toBeCloseTo(0.5);
    expect(fadeAt(r, 2)).toBe(1);
    r.stopT = 2;
    r.stopFade = 0.4;
    expect(fadeAt(r, 2.2)).toBeCloseTo(0.5);
    expect(fadeAt(r, 2.5)).toBe(0);
    expect(effectiveEnd(r)).toBeCloseTo(2.4);
  });

  it('ramps volume changes and turns them into breakpoints', () => {
    const r = sfxRec('bell', 0);
    r.volPts = [{ t: 1, v: 0.5 }];
    expect(volumeAt(r, 1)).toBe(1);
    expect(volumeAt(r, 1.025)).toBeCloseTo(0.75);
    expect(volumeAt(r, 2)).toBe(0.5);
    const pts = breakpoints(r, 'volume', 0, 3);
    expect(pts.map((p) => p.t)).toEqual([0, 1, 1.05, 3]);
    expect(pts[2].v).toBeCloseTo(0.5);
  });

  it('integrates rate changes into the source position', () => {
    const r: BufferRec = {
      ...base, kind: 'buffer', bus: 'music', start: 0, from: 0, source: 'x', buffer: null, failed: false, offset: 1, length: Infinity,
      loop: false, rate: 1, ratePts: [{ t: 2, v: 2 }], pan: 0, fadeOut: 0, trim: 1, long: true,
    };
    expect(sourcePos(r, 1)).toBeCloseTo(2);
    expect(sourcePos(r, 3)).toBeCloseTo(1 + 2 + 2);
  });

  it('keeps point lists minimal', () => {
    const pts: { t: number; v: number }[] = [];
    pushPoint(pts, 1, 1, 1);
    expect(pts).toHaveLength(0);
    pushPoint(pts, 1, 1, 0.5);
    pushPoint(pts, 0.5, 1, 0.2);
    expect(pts).toEqual([{ t: 1, v: 0.2 }]);
    expect(stepAt(1, pts, 0.5)).toBe(1);
    expect(stepAt(1, pts, 1)).toBe(0.2);
  });
});

describe('ducking', () => {
  const span: DuckSpan = { bus: 'music', start: 1, end: 3, amount: 0.4, attack: 0.2, release: 0.5, setup: true };

  it('ramps down, holds and recovers', () => {
    expect(duckValue([span], 'music', 0.5)).toBe(1);
    expect(duckValue([span], 'music', 1.1)).toBeCloseTo(0.7);
    expect(duckValue([span], 'music', 2)).toBeCloseTo(0.4);
    expect(duckValue([span], 'music', 3.25)).toBeCloseTo(0.7);
    expect(duckValue([span], 'music', 4)).toBe(1);
    expect(duckValue([span], 'sfx', 2)).toBe(1);
  });

  it('combines overlapping spans (deepest wins) in the breakpoints', () => {
    const deeper: DuckSpan = { ...span, start: 2, end: 2.5, amount: 0.1 };
    const pts = duckBreakpoints([span, deeper], 'music', 0, 5);
    for (let t = 0; t <= 5; t += 0.05) {
      // Linear interpolation of the breakpoints matches the exact curve.
      let i = 0;
      while (i + 1 < pts.length && pts[i + 1].t < t) i++;
      const a = pts[i];
      const b = pts[Math.min(i + 1, pts.length - 1)];
      const v = b.t > a.t ? a.v + ((b.v - a.v) * (t - a.t)) / (b.t - a.t) : a.v;
      expect(v).toBeCloseTo(duckValue([span, deeper], 'music', t), 6);
    }
  });

  it('drops device-speech ducks from the export mix', () => {
    const speech: DuckSpan = { ...span, start: 5, end: 6, speech: true };
    expect(exportDucks([span, speech])).toEqual([span]);
    expect(duckValue(exportDucks([speech]), 'music', 5.5)).toBe(1);
  });
});

describe('clock sync', () => {
  it('maps clock to context time with the lead and rate', () => {
    const s = new ClockSync();
    s.reset(10, 100, 2);
    expect(s.toCtx(10)).toBeCloseTo(100 + LEAD);
    expect(s.toCtx(12)).toBeCloseTo(101 + LEAD);
    expect(s.clockAt(s.toCtx(13.7))).toBeCloseTo(13.7);
  });

  it('nudges small drift and asks for a resync on jumps', () => {
    const s = new ClockSync();
    s.reset(0, 0, 1);
    let ctx = 0;
    let clock = 0;
    for (let i = 0; i < 600; i++) {
      ctx += 1 / 60;
      clock += (1 / 60) * 1.002; // clock runs 0.2 % fast
      expect(s.observe(clock, ctx)).toBe(false);
    }
    expect(Math.abs(clock - s.clockAt(ctx + LEAD))).toBeLessThan(0.03);
    expect(s.observe(clock + 0.5, ctx)).toBe(true);
  });
});

describe('audio core', () => {
  it('keeps stops scheduled during setup across loop restarts, drops later ones', () => {
    const clock = { time: 0 };
    const k = { clock, uses: {}, reportError: () => {} } as unknown as Kernel;
    const core = new AudioCore(k, () => {});
    const mk = (): Rec =>
      core.add({ kind: 'ambience', id: core.id(), bus: 'ambience', start: 0, from: 0, setup: true, vol: 1, volPts: [], fadeIn: 0, stopT: Infinity, stopFade: 0, long: true, name: 'rain', seed: 1 } as unknown as Rec);
    const bed = mk();
    core.scheduleStop(bed, 8, 1.5); // e.g. ambience('rain', { duration: 8 })
    const other = mk();
    core.setupPhase = false;
    clock.time = 3;
    core.stop(other, 0.5); // a runtime stop
    expect(other.stopT).toBe(3);
    core.restart();
    expect(bed.stopT).toBe(8);
    expect(bed.stopFade).toBe(1.5);
    expect(other.stopT).toBe(Infinity);
  });
});

describe('ambience planning', () => {
  it('plans the same events for the same seed and block', () => {
    for (const name of AMBIENCE_NAMES) {
      const def = AMBIENCE[name];
      const a = blockEvents(def, 5, 3, []).map((e) => `${e.layer}:${e.lt.toFixed(6)}`);
      const b = blockEvents(def, 5, 3, []).map((e) => `${e.layer}:${e.lt.toFixed(6)}`);
      expect(a).toEqual(b);
      for (const e of blockEvents(def, 5, 3, [])) expect(e.lt).toBeGreaterThanOrEqual(3 * 1 - 1e-9);
    }
  });

  it('drifts smoothly within 0–1', () => {
    const layer = AMBIENCE.rain.beds[0];
    let prev = layerDrift(layer, 1, 0, 0);
    for (let t = 0.05; t < 30; t += 0.05) {
      const v = layerDrift(layer, 1, 0, t);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
      expect(Math.abs(v - prev)).toBeLessThan(0.1);
      prev = v;
    }
  });
});

describe('speech timing', () => {
  it('estimates ≈2.6 words per second plus pauses', () => {
    expect(estimateSpeechDuration('one two three four five six seven eight nine ten eleven twelve thirteen', 1)).toBeCloseTo(5, 5);
    expect(estimateSpeechDuration('Hi.', 1)).toBe(0.6);
    expect(estimateSpeechDuration('a b c d e f g h i j k l m', 2)).toBeCloseTo(2.5, 5);
  });

  it('gives a bounded, deterministic lip-sync envelope', () => {
    const text = 'Hello there, how are you today?';
    for (let t = -0.1; t < 3.2; t += 0.01) {
      const v = speechEnvelope(text, t, 3);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
      expect(v).toBe(speechEnvelope(text, t, 3));
    }
    expect(speechEnvelope(text, 3.1, 3)).toBe(0);
  });
});

describe('analyser estimates', () => {
  const flat = { v0: 1, pts: [] };
  const coreWith = (log: unknown[]): AudioCore =>
    ({ log, ducks: [], gains: { music: flat, sfx: flat, voice: flat, ambience: flat, master: flat } }) as unknown as AudioCore;

  // The sound starts exactly on a frame (t = 1), where its envelope is still 0: the onset must count anyway.
  it('rises on a sound, reports a beat, then decays', () => {
    const est = new Estimator(coreWith([sfxRec('explosion', 1)]));
    let beat = false;
    let peak = 0;
    for (let t = 0; t < 1; t += 1 / 60) est.update(t, 1 / 60);
    expect(est.level()).toBe(0);
    for (let t = 1; t < 1.5; t += 1 / 60) {
      est.update(t, 1 / 60);
      beat ||= est.beat();
      peak = Math.max(peak, est.level());
    }
    expect(beat).toBe(true);
    expect(peak).toBeGreaterThan(0.5);
    expect(est.level('sfx')).toBeGreaterThan(0);
    expect(est.level('music')).toBe(0);
    for (let t = 1.5; t < 6; t += 1 / 60) est.update(t, 1 / 60);
    expect(est.level()).toBeLessThan(0.05);
  });

  it('reports a beat for a lone UI sound, whatever the frame phase', () => {
    for (const name of ['coin', 'pop', 'hit', 'laser', 'tick', 'explosion'] as const) {
      for (const phase of [0, 0.004, 0.012]) {
        const est = new Estimator(coreWith([sfxRec(name, 2 + phase)]));
        let beats = 0;
        for (let f = 0; f < 4 * 60; f++) {
          est.update(f / 60, 1 / 60);
          if (est.beat()) beats++;
        }
        expect(beats, `${name} +${phase}`).toBe(1);
      }
    }
  });

  it('follows kicks and snares in music, not every hat or bass note', () => {
    for (const genre of ['electronic', 'synthwave', 'chiptune'] as const) {
      const plan = buildPlan({ mood: 'action', genre, bpm: 120, key: chooseKey('action', new Prng(1)), seed: 3, start: 0, duration: 24, structure: null, barsPerSection: null });
      const composer = new Composer(plan, () => 0.8);
      const rec = { ...base, bus: 'music', start: 0, from: 0, fadeIn: 0.02, long: true, kind: 'music', intensity: 0.8, intPts: [], plan: () => plan, composer: () => composer } as MusicRec;
      const est = new Estimator(coreWith([rec]));
      let beats = 0;
      let onQuarter = 0;
      for (let f = 0; f <= 18 * 30; f++) {
        const t = f / 30;
        est.update(t, 1 / 30);
        if (t < 2 || !est.beat()) continue;
        beats++;
        const q = (t / 0.5) % 1;
        if (q < 0.07 || q > 0.93) onQuarter++;
      }
      // 120 bpm = 2 beats/s (plus fills).
      expect(beats / 16, genre).toBeGreaterThan(1.5);
      expect(beats / 16, genre).toBeLessThan(3.2);
      expect(onQuarter / beats, genre).toBeGreaterThan(0.6);
    }
  });

  it('returns n bands in 0–1, brighter for hats than kicks', () => {
    const hat = new Estimator(coreWith([sfxRec('cymbal', 0)]));
    const boom = new Estimator(coreWith([sfxRec('boom', 0)]));
    for (let t = 0; t < 0.2; t += 1 / 60) {
      hat.update(t, 1 / 60);
      boom.update(t, 1 / 60);
    }
    const hb = hat.bands(8);
    const bb = boom.bands(8);
    expect(hb).toHaveLength(8);
    for (const v of [...hb, ...bb]) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
    expect(hb[7]).toBeGreaterThan(hb[0]);
    expect(bb[0]).toBeGreaterThan(bb[7]);
    expect(hat.bands(0)).toHaveLength(1);
  });
});

describe('spoken lines', () => {
  const setup = () => {
    const k = { mode: 'headless', clock: { time: 0 }, uses: {}, cv: {}, services: {}, boot: {}, hold: () => undefined, reportError: (e: unknown) => { throw e; } } as unknown as Kernel;
    const captions: [string, number, number][] = [];
    (k.services as { captions: unknown }).captions = { add: (...cue: [string, number, number]) => captions.push(cue) };
    const core = new AudioCore(k, () => undefined);
    const engine = { k, core, warn: () => undefined, liveMode: false, assets: { get: () => undefined }, addClient: () => undefined } as unknown as AudioEngine;
    return { core, captions, voice: createVoiceApi(engine) };
  };
  const text = 'This line is much longer than the scene that it belongs to.';

  it('end where they are cut, with their caption and the ducking', () => {
    const { core, captions, voice } = setup();
    const whole = voice.say(text, { at: 1 });
    const cut = voice.say(text, { at: 10, until: 11.5 });
    expect(whole.duration).toBeGreaterThan(3);
    expect(cut.duration).toBeCloseTo(1.5);
    expect(captions[1]).toEqual([text, 10, 11.5]);
    expect(core.ducks.filter((d) => d.start > 9).map((d) => d.end)).toEqual([11.5, 11.5]);
    expect(effectiveEnd(core.log[1])).toBe(11.5);
  });

  it('queue behind the cut, not behind the whole line', () => {
    const { voice } = setup();
    voice.say(text, { at: 0, until: 1 });
    expect(voice.say('Next.').start).toBeCloseTo(1.2);
  });
});

describe('music mix template', () => {
  it('knows every instrument the genres use', () => {
    for (const g of GENRES) {
      const s = GENRE_SPECS[g];
      for (const id of [s.chordInst, s.layer, s.bassInst, s.lead, s.arp]) if (id) expect(instrument(id), `${g}: ${id}`).toBeTruthy();
    }
    for (const id of INSTRUMENT_IDS) expect(instrument(id), id).toBeTruthy();
  });

  it('applies stem and genre trims', () => {
    const synthwave = GENRE_SPECS.synthwave;
    expect(stemGain(synthwave, 'drums')).toBeCloseTo(Math.pow(10, (-3.5 - 1.4) / 20), 6);
    expect(stemGain(GENRE_SPECS.funk, 'lead')).toBe(1);
  });
});
