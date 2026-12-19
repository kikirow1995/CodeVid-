/**
 * Cheap, deterministic analysis of decoded buffers (assets, voice lines) for the analyser
 * estimates and lip sync: per 20 ms frame, RMS plus low/mid/high energy from a one-pole
 * crossover, and a positive-flux onset strength. Linear time, no FFT: a 3-minute song takes a
 * few tens of milliseconds, once.
 */

export interface BufferProfile {
  /** Seconds per frame. */
  hop: number;
  rms: Float32Array;
  low: Float32Array;
  mid: Float32Array;
  high: Float32Array;
  onset: Float32Array;
  /** Peak frame RMS (for normalized lip-sync levels). */
  peak: number;
}

const HOP = 0.02;
const cache = new WeakMap<AudioBuffer, BufferProfile>();

export function analyzeBuffer(buf: AudioBuffer): BufferProfile {
  const hit = cache.get(buf);
  if (hit) return hit;
  const sr = buf.sampleRate;
  const hopN = Math.max(1, Math.round(HOP * sr));
  const frames = Math.max(1, Math.ceil(buf.length / hopN));
  const rms = new Float32Array(frames);
  const low = new Float32Array(frames);
  const mid = new Float32Array(frames);
  const high = new Float32Array(frames);
  const onset = new Float32Array(frames);
  const chans: Float32Array[] = [];
  for (let c = 0; c < Math.min(2, buf.numberOfChannels); c++) chans.push(buf.getChannelData(c));
  const aLow = 1 - Math.exp((-2 * Math.PI * 250) / sr);
  const aHigh = 1 - Math.exp((-2 * Math.PI * 3500) / sr);
  let lp1 = 0;
  let lp2 = 0;
  let peak = 0;
  for (let f = 0; f < frames; f++) {
    const i0 = f * hopN;
    const i1 = Math.min(buf.length, i0 + hopN);
    let sAll = 0;
    let sLow = 0;
    let sHigh = 0;
    for (let i = i0; i < i1; i++) {
      let x = chans[0][i];
      if (chans.length > 1) x = (x + chans[1][i]) * 0.5;
      lp1 += aLow * (x - lp1);
      lp2 += aHigh * (x - lp2);
      const h = x - lp2;
      sAll += x * x;
      sLow += lp1 * lp1;
      sHigh += h * h;
    }
    const n = Math.max(1, i1 - i0);
    rms[f] = Math.sqrt(sAll / n);
    low[f] = Math.sqrt(sLow / n);
    high[f] = Math.sqrt(sHigh / n);
    mid[f] = Math.sqrt(Math.max(0, sAll - sLow - sHigh) / n);
    if (rms[f] > peak) peak = rms[f];
    onset[f] = f > 0 ? Math.max(0, rms[f] - rms[f - 1]) : rms[f];
  }
  const p: BufferProfile = { hop: HOP, rms, low, mid, high, onset, peak };
  cache.set(buf, p);
  return p;
}

/** Interpolated frame value at `pos` seconds. */
export function frameAt(arr: Float32Array, hop: number, pos: number): number {
  const x = pos / hop;
  const i = Math.floor(x);
  if (i < 0 || i >= arr.length) return 0;
  const f = x - i;
  const a = arr[i];
  const b = i + 1 < arr.length ? arr[i + 1] : a;
  return a + (b - a) * f;
}
