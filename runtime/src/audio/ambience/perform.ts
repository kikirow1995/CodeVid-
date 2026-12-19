/**
 * Ambience performer: continuous layers with deterministic drift automation plus per-block
 * event generation. Everything is a function of (seed, clock time relative to the bed's start),
 * so a bed can (re)start at any time and continue seamlessly.
 */
import { filter, gain, makeOsc, noiseBuffer, panner, startAt, stopAt } from '../dsp';
import type { PerfEnv, Performer } from '../perform';
import { RecChain } from '../perform';
import { effectiveEnd, type AmbienceRec } from '../records';
import { Prng, fbmNoise, hash32 } from '../rng';
import type { SynthCtx } from '../sfx/kit';
import { AMBIENCE, type AmbienceDef, type BedLayer, type EventLayer } from './defs';

/** Seconds of the long noise loops used by beds. */
const BED_LOOP = 8.7;
/** Event generation block (s). */
const BLOCK = 1;

/** Level drift multiplier of a layer at local time `lt` (seconds since the bed started). */
export function layerDrift(layer: BedLayer, seed: number, index: number, lt: number): number {
  if (!layer.mod) return 1;
  const [depth, speed] = layer.mod;
  const u = 0.5 + 0.5 * fbmNoise(lt * speed, seed + index * 97);
  return 1 - depth * u;
}

function cutoffDrift(layer: BedLayer, seed: number, index: number, lt: number): number {
  if (!layer.fmod) return 1;
  const [oct, speed] = layer.fmod;
  return Math.pow(2, oct * fbmNoise(lt * speed + 31.7, seed + index * 131));
}

interface PlannedEvent {
  /** Local time (s since the bed started). */
  lt: number;
  layer: number;
  idx: number;
}

/** Events of one block (deterministic), sorted by time. */
export function blockEvents(def: AmbienceDef, seed: number, block: number, out: PlannedEvent[]): PlannedEvent[] {
  out.length = 0;
  const t0 = block * BLOCK;
  def.events.forEach((ev: EventLayer, li) => {
    const rng = new Prng(hash32(seed, li, block));
    if (ev.periodic !== undefined) {
      // Regular events: k-th event near k·period with jitter, independent of block size.
      const period = 1 / ev.rate;
      const phase = new Prng(hash32(seed, li, 0x9e)).next() * period;
      const k0 = Math.ceil((t0 - phase) / period - 1);
      for (let k = Math.max(0, k0); ; k++) {
        const jr = new Prng(hash32(seed, li, k));
        const lt = phase + k * period + (jr.next() * 2 - 1) * ev.periodic * period;
        if (lt >= t0 + BLOCK + period) break;
        if (lt >= t0 && lt < t0 + BLOCK) out.push({ lt, layer: li, idx: k });
      }
      return;
    }
    let rate = ev.rate;
    if (ev.follow && def.beds[0]) rate *= 0.5 + layerDrift(def.beds[0], seed, 0, t0 + BLOCK / 2);
    // Poisson process via exponential gaps inside the block.
    let lt = t0 + rng.exp(1 / rate);
    let idx = 0;
    while (lt < t0 + BLOCK && idx < 64) {
      out.push({ lt, layer: li, idx: idx++ });
      if (ev.burst) {
        const extra = rng.int(ev.burst[0], ev.burst[1]) - 1;
        let bt = lt;
        for (let j = 0; j < extra; j++) {
          bt += 0.03 + rng.next() * 0.15;
          out.push({ lt: bt, layer: li, idx: idx++ });
        }
      }
      lt += rng.exp(1 / rate);
    }
  });
  out.sort((a, b) => a.lt - b.lt);
  return out;
}

export class AmbiencePerformer implements Performer {
  private readonly chain: RecChain;
  private readonly def: AmbienceDef;
  private readonly sources: AudioScheduledSourceNode[] = [];
  private readonly levels: { param: AudioParam; layer: BedLayer; index: number; base: number; res: number; next: number }[] = [];
  private readonly cutoffs: { param: AudioParam; layer: BedLayer; index: number; base: number; res: number; next: number }[] = [];
  private readonly events: GainNode;
  private cursor: number;
  private killedAt = Infinity;
  private readonly scratch: PlannedEvent[] = [];

  constructor(private readonly env: PerfEnv, readonly rec: AmbienceRec, from: number) {
    const { ctx } = env;
    this.def = AMBIENCE[rec.name];
    this.chain = new RecChain(env, rec, from);
    const out = gain(ctx, this.def.level);
    out.connect(this.chain.dry);
    out.connect(gain(ctx, this.def.wet)).connect(this.chain.wet);
    this.events = gain(ctx, 1);
    this.events.connect(out);
    const when = env.toCtx(from);
    const lt = from - rec.start;
    const end = effectiveEnd(rec);
    const stop = end === Infinity ? Infinity : env.toCtx(end) + 0.1;
    this.def.beds.forEach((layer, i) => {
      const lvl = gain(ctx, layer.level * layerDrift(layer, rec.seed, i, lt));
      // Anchor automation at the start so the first drift ramp begins from here.
      lvl.gain.setValueAtTime(lvl.gain.value, Math.max(0, when));
      let node: AudioNode | null = null;
      let first: BiquadFilterNode | null = null;
      for (const [type, hz, q, db] of layer.filters) {
        const f = filter(ctx, type, hz * (first ? 1 : cutoffDrift(layer, rec.seed, i, lt)), q ?? 0.7, db ?? 0);
        if (!first) {
          first = f;
          f.frequency.setValueAtTime(f.frequency.value, Math.max(0, when));
        }
        node = node ? node.connect(f) : f;
      }
      const head: AudioNode = first ?? lvl;
      let tail: AudioNode = node ? node.connect(lvl) : lvl;
      if (layer.kind === 'noise' && layer.pan) tail = tail.connect(panner(ctx, layer.pan));
      tail.connect(out);
      if (layer.kind === 'noise') {
        const src = ctx.createBufferSource();
        src.buffer = noiseBuffer(ctx, layer.color, false, BED_LOOP);
        src.loop = true;
        const rate = layer.rate ?? 1;
        src.playbackRate.value = rate;
        const phase = new Prng(hash32(rec.seed, i)).next() * BED_LOOP;
        src.connect(head);
        startAt(src, when, (phase + lt * rate) % BED_LOOP);
        if (stop !== Infinity) stopAt(src, stop);
        this.sources.push(src);
      } else {
        for (const f of layer.freqs) {
          for (const det of [-layer.spread, layer.spread]) {
            const o = makeOsc(ctx, layer.wave, f, det);
            o.connect(gain(ctx, 0.5)).connect(head);
            startAt(o, when);
            if (stop !== Infinity) stopAt(o, stop);
            this.sources.push(o);
          }
        }
      }
      const res = layer.kind === 'noise' && layer.res ? layer.res : 0.25;
      if (layer.mod) this.levels.push({ param: lvl.gain, layer, index: i, base: layer.level, res, next: from });
      if (layer.fmod && first) this.cutoffs.push({ param: first.frequency, layer, index: i, base: layer.filters[0][1], res: 0.25, next: from });
    });
    this.cursor = from;
  }

  advance(until: number): void {
    if (this.killedAt !== Infinity) return;
    const end = Math.min(effectiveEnd(this.rec), until);
    if (end <= this.cursor) return;
    const start = this.rec.start;
    const seed = this.rec.seed;
    // Drift automation: linear ramps between block boundaries (clock time).
    for (const m of this.levels) {
      while (m.next < end + m.res) {
        m.next = (Math.floor((m.next - start) / m.res + 1e-9) + 1) * m.res + start;
        m.param.linearRampToValueAtTime(m.base * layerDrift(m.layer, seed, m.index, m.next - start), this.env.toCtx(m.next));
      }
    }
    for (const m of this.cutoffs) {
      while (m.next < end + m.res) {
        m.next = (Math.floor((m.next - start) / m.res + 1e-9) + 1) * m.res + start;
        const hz = Math.min(this.env.ctx.sampleRate * 0.45, m.base * cutoffDrift(m.layer, seed, m.index, m.next - start));
        m.param.linearRampToValueAtTime(hz, this.env.toCtx(m.next));
      }
    }
    // Events.
    const from = this.cursor;
    const b0 = Math.floor((from - start) / BLOCK);
    const b1 = Math.floor((end - start) / BLOCK);
    for (let b = Math.max(0, b0); b <= b1; b++) {
      for (const e of blockEvents(this.def, seed, b, this.scratch)) {
        const t = start + e.lt;
        if (t < from || t >= end || t >= this.rec.stopT) continue;
        const layer = this.def.events[e.layer];
        const s: SynthCtx = {
          ctx: this.env.ctx,
          out: this.events,
          wet: this.chain.wet,
          t: this.env.toCtx(t),
          rng: new Prng(hash32(seed, e.layer, b, e.idx, 0xe7)),
          pitch: 1,
          length: 0,
        };
        try {
          layer.play(s, e.idx);
        } catch (err) {
          this.env.warn('amb-event:' + this.rec.name, `ambience "${this.rec.name}": event failed (${String(err)})`);
        }
      }
    }
    this.cursor = end;
  }

  volumeChanged(t: number): void {
    this.chain.applyVolume(t);
  }

  fadeChanged(t: number): void {
    this.chain.applyFade(t);
    const end = effectiveEnd(this.rec);
    if (end !== Infinity) for (const s of this.sources) stopAt(s, this.env.toCtx(end) + 0.1);
  }

  kill(fade: number): void {
    this.chain.kill(fade);
    this.killedAt = this.env.ctx.currentTime + fade;
    for (const s of this.sources) stopAt(s, this.killedAt + 0.05);
  }

  endCtx(): number {
    const end = effectiveEnd(this.rec);
    return Math.min(end === Infinity ? Infinity : this.env.toCtx(end) + 1, this.killedAt + 0.1);
  }
}
