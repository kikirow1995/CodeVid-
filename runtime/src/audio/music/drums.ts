/**
 * Synthesized drum kit rendered sample-by-sample into AudioBuffers (once per context, cached),
 * then played as one-shots. Rendering in JS gives exact control over pitch/amp envelopes,
 * saturation and metallic textures, costs one buffer source per hit, and is deterministic.
 * Buffers are normalized to peak 1; mix levels live in the instrument table.
 */
import { Biquad, rendered, squareBL } from '../dsp';
import { Prng, hashString } from '../rng';
import type { KitName } from './genres';

export type DrumKind =
  | 'kick' | 'snare' | 'clap' | 'hat' | 'openhat' | 'hatPedal' | 'ride' | 'crash' | 'tomHi' | 'tomMid' | 'tomLo'
  | 'shaker' | 'rim' | 'brush' | 'taiko' | 'chipKick' | 'chipSnare' | 'chipHat' | 'tick' | 'snareRoll' | 'reverseCrash';

export const DRUM_KINDS: readonly DrumKind[] = [
  'kick', 'snare', 'clap', 'hat', 'openhat', 'hatPedal', 'ride', 'crash', 'tomHi', 'tomMid', 'tomLo',
  'shaker', 'rim', 'brush', 'taiko', 'chipKick', 'chipSnare', 'chipHat', 'tick', 'snareRoll', 'reverseCrash',
];

export function isDrum(inst: string): inst is DrumKind {
  return (DRUM_KINDS as readonly string[]).includes(inst);
}

interface KickSpec { f0: number; f1: number; pitchTau: number; ampTau: number; drive: number; click: number; lp: number; len: number }
const KICKS: Record<KitName, KickSpec> = {
  electronic: { f0: 170, f1: 47, pitchTau: 0.032, ampTau: 0.3, drive: 1.7, click: 0.3, lp: 9000, len: 0.75 },
  house: { f0: 150, f1: 50, pitchTau: 0.028, ampTau: 0.26, drive: 2.0, click: 0.22, lp: 8000, len: 0.65 },
  synthwave: { f0: 160, f1: 52, pitchTau: 0.04, ampTau: 0.28, drive: 1.6, click: 0.32, lp: 9000, len: 0.7 },
  boombap: { f0: 125, f1: 47, pitchTau: 0.045, ampTau: 0.36, drive: 2.4, click: 0.18, lp: 3200, len: 0.85 },
  lofi: { f0: 115, f1: 50, pitchTau: 0.04, ampTau: 0.24, drive: 1.3, click: 0.1, lp: 1800, len: 0.6 },
  rock: { f0: 115, f1: 58, pitchTau: 0.02, ampTau: 0.17, drive: 1.5, click: 0.55, lp: 7000, len: 0.5 },
  funk: { f0: 135, f1: 56, pitchTau: 0.022, ampTau: 0.17, drive: 1.5, click: 0.35, lp: 7000, len: 0.45 },
  jazz: { f0: 95, f1: 56, pitchTau: 0.03, ampTau: 0.2, drive: 1.1, click: 0.12, lp: 2500, len: 0.5 },
  chip: { f0: 200, f1: 45, pitchTau: 0.04, ampTau: 0.12, drive: 1.2, click: 0, lp: 9000, len: 0.35 },
  orchestral: { f0: 80, f1: 48, pitchTau: 0.05, ampTau: 0.5, drive: 1.2, click: 0.2, lp: 2500, len: 1.2 },
};

interface SnareSpec { body: number; bodyTau: number; noiseTau: number; mix: number; hp: number; lp: number; drive: number; len: number; gate?: number }
const SNARES: Record<KitName, SnareSpec> = {
  electronic: { body: 200, bodyTau: 0.05, noiseTau: 0.11, mix: 0.62, hp: 1400, lp: 11000, drive: 1.6, len: 0.45 },
  house: { body: 210, bodyTau: 0.045, noiseTau: 0.1, mix: 0.65, hp: 1500, lp: 11000, drive: 1.5, len: 0.4 },
  synthwave: { body: 185, bodyTau: 0.06, noiseTau: 0.2, mix: 0.6, hp: 900, lp: 9000, drive: 1.7, len: 0.42, gate: 0.32 },
  boombap: { body: 195, bodyTau: 0.055, noiseTau: 0.13, mix: 0.58, hp: 1000, lp: 6500, drive: 2.6, len: 0.45 },
  lofi: { body: 190, bodyTau: 0.05, noiseTau: 0.11, mix: 0.55, hp: 900, lp: 4200, drive: 1.4, len: 0.4 },
  rock: { body: 180, bodyTau: 0.08, noiseTau: 0.16, mix: 0.55, hp: 800, lp: 10000, drive: 1.9, len: 0.6 },
  funk: { body: 230, bodyTau: 0.04, noiseTau: 0.09, mix: 0.62, hp: 1500, lp: 12000, drive: 1.5, len: 0.35 },
  jazz: { body: 210, bodyTau: 0.045, noiseTau: 0.14, mix: 0.6, hp: 1200, lp: 7000, drive: 1.1, len: 0.45 },
  chip: { body: 220, bodyTau: 0.03, noiseTau: 0.06, mix: 0.7, hp: 500, lp: 12000, drive: 1, len: 0.25 },
  orchestral: { body: 240, bodyTau: 0.04, noiseTau: 0.15, mix: 0.7, hp: 1600, lp: 12000, drive: 1.2, len: 0.45 },
};

function normalize(chs: Float32Array[], peak = 1): void {
  let m = 0;
  for (const d of chs) for (let i = 0; i < d.length; i++) m = Math.max(m, Math.abs(d[i]));
  if (m > 1e-9) {
    const g = peak / m;
    for (const d of chs) for (let i = 0; i < d.length; i++) d[i] *= g;
  }
}

/** Short fade at the end so truncation never clicks. */
function tailFade(chs: Float32Array[], sr: number, seconds = 0.01): void {
  const n = Math.floor(sr * seconds);
  for (const d of chs) for (let i = 0; i < n && i < d.length; i++) d[d.length - 1 - i] *= i / n;
}

function kick(ch: Float32Array[], sr: number, k: KickSpec): void {
  const rng = new Prng(11);
  const d = ch[0];
  const lp = new Biquad(sr, 'lowpass', k.lp, 0.7);
  const clickHp = new Biquad(sr, 'highpass', 2500, 0.7);
  const norm = Math.tanh(k.drive);
  let phase = 0;
  for (let i = 0; i < d.length; i++) {
    const t = i / sr;
    const f = k.f1 + (k.f0 - k.f1) * Math.exp(-t / k.pitchTau);
    phase += f / sr;
    const amp = Math.min(1, t / 0.0015) * Math.exp(-t / k.ampTau);
    const body = Math.sin(2 * Math.PI * phase) * amp;
    const click = k.click * (clickHp.run(rng.next() * 2 - 1) * 0.7 + Math.sin(2 * Math.PI * 1700 * t) * 0.5) * Math.exp(-t / 0.0035);
    d[i] = lp.run(Math.tanh(k.drive * (body + click)) / norm);
  }
  if (k === KICKS.chip) for (let i = 0; i < d.length; i++) d[i] = Math.round(d[i] * 8) / 8;
}

function snare(ch: Float32Array[], sr: number, s: SnareSpec, seed: number): void {
  const n = ch[0].length;
  const norm = Math.tanh(s.drive);
  const rngs = [new Prng(seed), new Prng(seed + 1)];
  for (let c = 0; c < ch.length; c++) {
    const d = ch[c];
    const hp = new Biquad(sr, 'highpass', s.hp, 0.7);
    const lp = new Biquad(sr, 'lowpass', s.lp, 0.7);
    const peak = new Biquad(sr, 'peak', 4500, 1, 4);
    let phase = 0;
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const f = s.body * (1 + 0.25 * Math.exp(-t / 0.012));
      phase += f / sr;
      const body = (Math.sin(2 * Math.PI * phase) + 0.35 * Math.sin(2 * Math.PI * phase * 1.62)) * Math.exp(-t / s.bodyTau);
      let nenv = Math.exp(-t / s.noiseTau);
      if (s.gate) nenv = (t < s.gate ? 1 : Math.max(0, 1 - (t - s.gate) / 0.03)) * Math.exp(-t / (s.noiseTau * 2.2));
      const noise = lp.run(peak.run(hp.run(rngs[c].next() * 2 - 1))) * nenv;
      const x = Math.min(1, t / 0.001) * ((1 - s.mix) * body + s.mix * noise * 1.6);
      d[i] = Math.tanh(s.drive * x) / norm;
    }
  }
  if (s === SNARES.chip) for (const d of ch) for (let i = 0; i < d.length; i++) d[i] = Math.round(d[i] * 6) / 6;
}

/** 808-style metallic source: six detuned squares (band-limited). */
function metal(sr: number, n: number, base: number, rng: Prng): Float32Array {
  const ratios = [1, 1.4828, 1.8003, 2.5469, 2.6305, 3.8971];
  const ph = ratios.map(() => rng.next());
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let v = 0;
    for (let k = 0; k < ratios.length; k++) {
      const f = base * ratios[k];
      const dt = f / sr;
      ph[k] += dt;
      if (ph[k] >= 1) ph[k] -= 1;
      v += squareBL(ph[k], dt);
    }
    out[i] = v / ratios.length;
  }
  return out;
}

function cymbal(ch: Float32Array[], sr: number, o: { base: number; tau: number; attack: number; hp: number; bp: number; noiseMix: number; bell?: number; seed: number }): void {
  const n = ch[0].length;
  for (let c = 0; c < ch.length; c++) {
    const rng = new Prng(o.seed + c * 31);
    const m = metal(sr, n, o.base * (1 + c * 0.004), rng);
    const hp = new Biquad(sr, 'highpass', o.hp, 0.7);
    const hp2 = new Biquad(sr, 'highpass', o.hp, 0.7);
    const bp = new Biquad(sr, 'bandpass', o.bp, 0.9);
    const nhp = new Biquad(sr, 'highpass', o.hp * 1.1, 0.7);
    const d = ch[c];
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const env = Math.min(1, t / o.attack) * Math.exp(-t / o.tau);
      const metallic = hp2.run(hp.run(bp.run(m[i]) * 2.2));
      const noise = nhp.run(rng.next() * 2 - 1);
      let v = (metallic * (1 - o.noiseMix) + noise * o.noiseMix) * env;
      if (o.bell) v += o.bell * Math.sin(2 * Math.PI * 2350 * t + 0.3 * Math.sin(2 * Math.PI * 3370 * t)) * Math.exp(-t / 0.35);
      d[i] = v;
    }
  }
}

function tom(ch: Float32Array[], sr: number, f0: number, f1: number, tau: number): void {
  const rng = new Prng(77 + f0);
  const d = ch[0];
  const lp = new Biquad(sr, 'lowpass', 1500, 0.7);
  let phase = 0;
  for (let i = 0; i < d.length; i++) {
    const t = i / sr;
    const f = f1 + (f0 - f1) * Math.exp(-t / 0.06);
    phase += f / sr;
    const body = Math.sin(2 * Math.PI * phase) * Math.exp(-t / tau);
    const skin = lp.run(rng.next() * 2 - 1) * Math.exp(-t / 0.018) * 0.6;
    d[i] = Math.tanh(1.4 * (body + skin)) / Math.tanh(1.4);
  }
}

function clap(ch: Float32Array[], sr: number, seed: number, tight: boolean): void {
  const n = ch[0].length;
  const bursts = tight ? [0, 0.008, 0.017, 0.026] : [0, 0.011, 0.022, 0.035];
  for (let c = 0; c < ch.length; c++) {
    const rng = new Prng(seed + c);
    const bp = new Biquad(sr, 'bandpass', 1150, 1.1);
    const hp = new Biquad(sr, 'highpass', 600, 0.7);
    const d = ch[c];
    const jitter = c * 0.0012;
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      let env = 0;
      for (let b = 0; b < bursts.length; b++) {
        const tb = t - bursts[b] - (b > 0 ? jitter : 0);
        if (tb >= 0) env = Math.max(env, (b === bursts.length - 1 ? 1 : 0.85) * Math.exp(-tb / (b === bursts.length - 1 ? 0.11 : 0.0065)));
      }
      d[i] = hp.run(bp.run(rng.next() * 2 - 1)) * env;
    }
  }
}

function shaker(ch: Float32Array[], sr: number): void {
  const n = ch[0].length;
  for (let c = 0; c < ch.length; c++) {
    const rng = new Prng(300 + c);
    const bp = new Biquad(sr, 'bandpass', 6500, 1.2);
    const d = ch[c];
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const env = Math.min(1, t / 0.012) * Math.exp(-Math.max(0, t - 0.012) / 0.035);
      d[i] = bp.run(rng.next() * 2 - 1) * env;
    }
  }
}

function rim(ch: Float32Array[], sr: number, woody: boolean): void {
  const rng = new Prng(41);
  const d = ch[0];
  const bp = new Biquad(sr, 'bandpass', woody ? 2400 : 1900, 3);
  for (let i = 0; i < d.length; i++) {
    const t = i / sr;
    const tone = Math.sin(2 * Math.PI * (woody ? 2250 : 1700) * t) * Math.exp(-t / (woody ? 0.018 : 0.012));
    const body = Math.sin(2 * Math.PI * (woody ? 780 : 480) * t) * Math.exp(-t / 0.02) * 0.5;
    const click = bp.run(rng.next() * 2 - 1) * Math.exp(-t / 0.004) * 1.5;
    d[i] = tone + body + click;
  }
}

function brush(ch: Float32Array[], sr: number): void {
  const n = ch[0].length;
  for (let c = 0; c < ch.length; c++) {
    const rng = new Prng(500 + c);
    const bp = new Biquad(sr, 'bandpass', 3200, 0.8);
    const d = ch[c];
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const env = Math.min(1, t / 0.03) * Math.exp(-Math.max(0, t - 0.03) / 0.12);
      d[i] = bp.run(rng.next() * 2 - 1) * env;
    }
  }
}

function taiko(ch: Float32Array[], sr: number): void {
  const rng = new Prng(808);
  const d = ch[0];
  const lp = new Biquad(sr, 'lowpass', 700, 0.7);
  let p1 = 0;
  let p2 = 0;
  for (let i = 0; i < d.length; i++) {
    const t = i / sr;
    const f = 52 + 30 * Math.exp(-t / 0.05);
    p1 += f / sr;
    p2 += (f * 2.3) / sr;
    const body = Math.sin(2 * Math.PI * p1) * Math.exp(-t / 0.42) + 0.35 * Math.sin(2 * Math.PI * p2) * Math.exp(-t / 0.12);
    const hit = lp.run(rng.next() * 2 - 1) * Math.exp(-t / 0.03) * 1.2;
    d[i] = Math.tanh(1.6 * (body + hit)) / Math.tanh(1.6);
  }
}

function chipHat(ch: Float32Array[], sr: number): void {
  // "Periodic" noise: a short repeating random pattern reads as the NES metallic noise channel.
  const rng = new Prng(93);
  const period = 93;
  const pattern = Array.from({ length: period }, () => (rng.next() < 0.5 ? -1 : 1));
  const d = ch[0];
  const hold = Math.max(1, Math.round(sr / 22050));
  for (let i = 0; i < d.length; i++) {
    const t = i / sr;
    const env = Math.exp(-t / 0.018);
    d[i] = pattern[Math.floor(i / hold) % period] * Math.round(env * 15) / 15;
  }
}

function tick(ch: Float32Array[], sr: number): void {
  rim(ch, sr, true);
}

/** Buffer for a drum kind in a kit (cached per context). */
export function drumBuffer(ctx: BaseAudioContext, kind: DrumKind, kit: KitName): AudioBuffer {
  const kitKey = kind === 'kick' || kind === 'snare' || kind === 'snareRoll' ? kit : 'any';
  return rendered(ctx, `drum:${kind}:${kitKey}`, drumLength(kind, kit), stereoDrum(kind) ? 2 : 1, (ch, sr) => {
    switch (kind) {
      case 'kick': kick(ch, sr, KICKS[kit] ?? KICKS.electronic); break;
      case 'snare': case 'snareRoll': snare(ch, sr, SNARES[kit] ?? SNARES.electronic, hashString(kit)); break;
      case 'clap': clap(ch, sr, 17, false); break;
      case 'hat': cymbal(ch, sr, { base: 330, tau: 0.022, attack: 0.0006, hp: 7200, bp: 10000, noiseMix: 0.45, seed: 1 }); break;
      case 'hatPedal': cymbal(ch, sr, { base: 330, tau: 0.03, attack: 0.004, hp: 6500, bp: 9000, noiseMix: 0.35, seed: 2 }); break;
      case 'openhat': cymbal(ch, sr, { base: 330, tau: 0.16, attack: 0.001, hp: 6800, bp: 9500, noiseMix: 0.45, seed: 3 }); break;
      case 'ride': cymbal(ch, sr, { base: 250, tau: 0.5, attack: 0.001, hp: 4500, bp: 6500, noiseMix: 0.3, bell: 0.25, seed: 4 }); break;
      case 'crash': cymbal(ch, sr, { base: 290, tau: 0.75, attack: 0.004, hp: 3800, bp: 7000, noiseMix: 0.55, seed: 5 }); break;
      case 'reverseCrash': {
        cymbal(ch, sr, { base: 290, tau: 0.6, attack: 0.002, hp: 3500, bp: 7000, noiseMix: 0.6, seed: 6 });
        for (const d of ch) {
          d.reverse();
          const n = d.length;
          for (let i = 0; i < n; i++) d[i] *= Math.pow(i / n, 0.6);
        }
        break;
      }
      case 'tomHi': tom(ch, sr, 230, 170, 0.18); break;
      case 'tomMid': tom(ch, sr, 170, 120, 0.22); break;
      case 'tomLo': tom(ch, sr, 120, 82, 0.3); break;
      case 'shaker': shaker(ch, sr); break;
      case 'rim': rim(ch, sr, false); break;
      case 'brush': brush(ch, sr); break;
      case 'taiko': taiko(ch, sr); break;
      case 'chipKick': kick(ch, sr, KICKS.chip); break;
      case 'chipSnare': snare(ch, sr, SNARES.chip, 99); break;
      case 'chipHat': chipHat(ch, sr); break;
      case 'tick': tick(ch, sr); break;
    }
    if (kind !== 'reverseCrash') tailFade(ch, sr);
    normalize(ch);
  });
}

function stereoDrum(kind: DrumKind): boolean {
  return kind === 'snare' || kind === 'snareRoll' || kind === 'clap' || kind === 'hat' || kind === 'openhat' || kind === 'hatPedal' || kind === 'ride' || kind === 'crash' || kind === 'reverseCrash' || kind === 'shaker' || kind === 'brush';
}

function drumLength(kind: DrumKind, kit: KitName): number {
  switch (kind) {
    case 'kick': return (KICKS[kit] ?? KICKS.electronic).len;
    case 'snare': case 'snareRoll': return (SNARES[kit] ?? SNARES.electronic).len;
    case 'clap': return 0.45;
    case 'hat': return 0.15;
    case 'hatPedal': return 0.18;
    case 'openhat': return 0.9;
    case 'ride': return 2.4;
    case 'crash': return 3.4;
    case 'reverseCrash': return 1.6;
    case 'tomHi': return 0.7;
    case 'tomMid': return 0.8;
    case 'tomLo': return 1.0;
    case 'shaker': return 0.2;
    case 'rim': return 0.15;
    case 'brush': return 0.5;
    case 'taiko': return 1.6;
    case 'chipKick': return 0.35;
    case 'chipSnare': return 0.25;
    case 'chipHat': return 0.1;
    case 'tick': return 0.12;
  }
}

/** Seconds a drum hit lasts (for scheduling/cleanup). */
export function drumDuration(kind: DrumKind, kit: KitName): number {
  return drumLength(kind, kit);
}
