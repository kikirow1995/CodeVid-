/**
 * The mix graph, built identically in the live AudioContext and in each OfflineAudioContext:
 *
 *   voices ─dry→ buses[b] (exposed volume) → duck[b] ─────────────────┐
 *   voices ─wet→ send[b] → sendVol[b] (mirrors bus) → sendDuck[b] → reverb → reverbReturn ┤
 *                                                                     master (exposed)
 *   master → high-pass 22 Hz → glue compressor → trim → limiter → trim → ceiling clipper → out
 *
 * The ceiling clipper guarantees peaks never exceed −1 dBFS; the compressors keep it from
 * working hard. Trims cancel the DynamicsCompressor's automatic makeup gain so quiet material
 * passes at unity.
 */
import type { BusName } from '../api';
import { ceilingCurve, filter, gain, shaper } from './dsp';
import { duckBreakpoints, type DuckSpan } from './ducking';
import { impulseResponse } from './reverb';
import { BUSES, dbToGain } from './util';

export interface MixGraph {
  ctx: BaseAudioContext;
  buses: Record<BusName, GainNode>;
  duck: Record<BusName, GainNode>;
  send: Record<BusName, GainNode>;
  sendVol: Record<BusName, GainNode>;
  sendDuck: Record<BusName, GainNode>;
  master: GainNode;
  reverb: ConvolverNode;
  out: GainNode;
}

/**
 * Gentle glue compression + a fast limiter. DynamicsCompressorNode adds automatic makeup gain
 * derived from its curve; `trimDb` cancels it exactly (measured in Chromium, same algorithm in
 * WebKit and Gecko) so material below the threshold passes at unity.
 */
const GLUE = { threshold: -14, knee: 10, ratio: 2, attack: 0.02, release: 0.25, trimDb: -2.68 };
const LIMIT = { threshold: -4, knee: 2, ratio: 20, attack: 0.002, release: 0.1, trimDb: -1.94 };
/** Reverb return level. */
const REVERB_RETURN = 0.55;

function compressor(ctx: BaseAudioContext, c: { threshold: number; knee: number; ratio: number; attack: number; release: number }): DynamicsCompressorNode {
  const n = ctx.createDynamicsCompressor();
  n.threshold.value = c.threshold;
  n.knee.value = c.knee;
  n.ratio.value = c.ratio;
  n.attack.value = c.attack;
  n.release.value = c.release;
  return n;
}

export function buildMixGraph(ctx: BaseAudioContext): MixGraph {
  const master = gain(ctx, 1);
  const reverb = ctx.createConvolver();
  reverb.normalize = true;
  reverb.buffer = impulseResponse(ctx);
  const reverbReturn = gain(ctx, REVERB_RETURN);
  reverb.connect(reverbReturn).connect(master);

  const buses = {} as Record<BusName, GainNode>;
  const duck = {} as Record<BusName, GainNode>;
  const send = {} as Record<BusName, GainNode>;
  const sendVol = {} as Record<BusName, GainNode>;
  const sendDuck = {} as Record<BusName, GainNode>;
  for (const b of BUSES) {
    buses[b] = gain(ctx, 1);
    duck[b] = gain(ctx, 1);
    buses[b].connect(duck[b]).connect(master);
    send[b] = gain(ctx, 1);
    sendVol[b] = gain(ctx, 1);
    sendDuck[b] = gain(ctx, 1);
    send[b].connect(sendVol[b]).connect(sendDuck[b]).connect(reverb);
  }

  const hp = filter(ctx, 'highpass', 22, 0.6);
  const glue = compressor(ctx, GLUE);
  const glueTrim = gain(ctx, dbToGain(GLUE.trimDb));
  const limiter = compressor(ctx, LIMIT);
  const limitTrim = gain(ctx, dbToGain(LIMIT.trimDb));
  const ceiling = shaper(ctx, ceilingCurve(), 'none');
  const out = gain(ctx, 1);
  master.connect(hp).connect(glue).connect(glueTrim).connect(limiter).connect(limitTrim).connect(ceiling).connect(out);
  return { ctx, buses, duck, send, sendVol, sendDuck, master, reverb, out };
}

/** Schedule logged bus-volume changes ({clock t, value}) onto the bus and its reverb send. */
export function applyBusVolume(g: MixGraph, bus: BusName, points: readonly { t: number; v: number }[], toCtx: (t: number) => number, from = 0): void {
  const params = [g.buses[bus].gain, g.sendVol[bus].gain];
  let current = 1;
  for (const p of points) if (p.t <= from) current = p.v;
  for (const param of params) param.setValueAtTime(current, Math.max(0, toCtx(from)));
  for (const p of points) {
    if (p.t <= from) continue;
    for (const param of params) param.setTargetAtTime(p.v, toCtx(p.t), 0.015);
  }
}

/** Schedule the duck curve for a bus from clock time `from` onwards. */
export function applyDucks(g: MixGraph, bus: BusName, spans: readonly DuckSpan[], from: number, until: number, toCtx: (t: number) => number): void {
  const pts = duckBreakpoints(spans, bus, from, Math.max(from + 0.01, until));
  for (const param of [g.duck[bus].gain, g.sendDuck[bus].gain]) {
    const t0 = Math.max(g.ctx.currentTime, toCtx(from));
    param.cancelScheduledValues(t0);
    param.setValueAtTime(pts[0]?.v ?? 1, t0);
    for (let i = 1; i < pts.length; i++) {
      const at = toCtx(pts[i].t);
      if (at > t0) param.linearRampToValueAtTime(pts[i].v, at);
    }
  }
}
