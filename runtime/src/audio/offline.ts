/**
 * Offline export: replays the whole event log into an OfflineAudioContext through the same
 * synthesis code, mix graph, bus volumes, ducking automation and master chain as live
 * playback. Clock time maps 1:1 to offline time (the export starts at clock 0).
 *
 * Material is scheduled in 2-second chunks using OfflineAudioContext.suspend() where available
 * (keeps the node count bounded for long pieces), otherwise all at once.
 */
import type { AudioCore } from './core';
import { exportDucks } from './ducking';
import { applyBusVolume, applyDucks, buildMixGraph } from './graph';
import type { PerfEnv, Performer } from './perform';
import { createPerformer } from './performers';
import { effectiveEnd, type Rec } from './records';
import { BUSES } from './util';

const CHUNK = 2;
const MARGIN = 0.5;

export interface OfflineOptions {
  /** Called with 0–1 as rendering progresses (chunked mode only). */
  onProgress?: (p: number) => void;
}

export async function renderOffline(core: AudioCore, duration: number, sampleRate: number, opts: OfflineOptions = {}): Promise<AudioBuffer> {
  const dur = Math.max(0.05, Math.min(3600, duration));
  const sr = Math.max(8000, Math.min(192000, Math.round(sampleRate)));
  const length = Math.max(1, Math.ceil(dur * sr));
  const ctx = new OfflineAudioContext({ numberOfChannels: 2, length, sampleRate: sr });
  const graph = buildMixGraph(ctx);
  graph.out.connect(ctx.destination);
  const env: PerfEnv = { ctx, graph, toCtx: (t) => t, rate: 1, live: false, warn: (k, m) => core.warn(k, m) };

  // Mix automation: logged bus/master gains and ducking (minus device-speech ducks: no speech here).
  const ducks = exportDucks(core.ducks);
  for (const b of BUSES) {
    const g = core.gains[b];
    applyBusVolume(graph, b, [{ t: 0, v: g.v0 }, ...g.pts], (t) => t, 0);
    applyDucks(graph, b, ducks, 0, dur + 1, (t) => t);
  }
  const m = core.gains.master;
  graph.master.gain.setValueAtTime(m.v0, 0);
  for (const p of m.pts) graph.master.gain.setTargetAtTime(p.v, p.t, 0.015);

  // One-shots are synthesized whole from their start, even if they are only heard from later on.
  const due = (r: Rec): number => (r.kind === 'sfx' || r.kind === 'tone' ? r.start : r.from);
  const recs: Rec[] = core.log.filter((r) => r.kind !== 'speech' && r.from < dur && effectiveEnd(r) > r.from);
  recs.sort((a, b) => due(a) - due(b));
  const perfs: Performer[] = [];
  let next = 0;
  const scheduleUntil = (until: number): void => {
    while (next < recs.length && due(recs[next]) < until) {
      const r = recs[next++];
      if (r.kind === 'buffer' && !r.buffer) continue;
      const p = createPerformer(env, r, r.from);
      if (p) perfs.push(p);
    }
    const lim = Math.min(until, dur + 0.1);
    for (const p of perfs) p.advance(lim);
  };

  const canSuspend = typeof ctx.suspend === 'function' && dur > CHUNK * 1.5;
  if (!canSuspend) {
    scheduleUntil(dur + 0.1);
    return ctx.startRendering();
  }
  let chunkEnd = CHUNK;
  scheduleUntil(chunkEnd + MARGIN);
  const step = (): void => {
    if (chunkEnd >= dur) return;
    const at = chunkEnd;
    ctx.suspend(at).then(
      () => {
        try {
          chunkEnd = at + CHUNK;
          scheduleUntil(chunkEnd + MARGIN);
          opts.onProgress?.(Math.min(1, at / dur));
          step();
        } catch (err) {
          core.warn('offline-chunk', `export audio: scheduling failed at ${at.toFixed(1)} s (${String(err)})`);
        }
        ctx.resume().catch(() => undefined);
      },
      () => {
        // suspend() refused (old engines): schedule the rest now.
        scheduleUntil(dur + 0.1);
      },
    );
  };
  try {
    step();
  } catch {
    scheduleUntil(dur + 0.1);
  }
  // Let an immediate suspend() refusal schedule everything before rendering starts.
  await Promise.resolve();
  await Promise.resolve();
  const out = await ctx.startRendering();
  opts.onProgress?.(1);
  return out;
}
