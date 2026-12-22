/**
 * Analyser ESTIMATES: loudness, spectrum and onsets computed from the event log (sound models,
 * composed notes, buffer analyses, bus volumes and ducking) instead of measuring the output.
 * Used in every mode so audio-reactive visuals are deterministic and identical in the preview,
 * headless checks and frame-exact exports. Updated once per frame; queries are O(1)/O(n).
 */
import type { BusName } from '../../api';
import { AMBIENCE } from '../ambience/defs';
import { layerDrift } from '../ambience/perform';
import type { AudioCore } from '../core';
import { duckValue } from '../ducking';
import type { NoteEvent } from '../music/compose';
import { stemGain } from '../music/genres';
import { instrument } from '../music/instruments';
import { effectiveEnd, fadeAt, sourcePos, stepAt, volumeAt, type Rec } from '../records';
import { SFX } from '../sfx';
import { midiToFreq } from '../util';
import { analyzeBuffer, frameAt } from './buffer';
import { BAND_CENTERS, NBANDS, envAt, prof, toneProf, type Profile, type SoundModel } from './profile';
import { speechEnvelope } from './speech';

const BUS_INDEX: Record<BusName, number> = { music: 0, sfx: 1, voice: 2, ambience: 3 };
const LOW = prof(80, 1);
const MID = prof(900, 1.3);
const HIGH = prof(6000, 1);
const SPEECH = prof(900, 1.1);
/**
 * RMS that reads as level 1. Calibrated with the audio lab: a genre mix at the house loudness
 * (≈ −16 LUFS) reads ≈ 0.65, a lone UI sound ≈ 0.1–0.25, an explosion 1.
 */
const FULL_SCALE = 0.2;
/** bands(): octave power density mapped from BAND_FLOOR…BAND_FLOOR + BAND_RANGE dB to 0–1. */
const BAND_FLOOR = -54;
const BAND_RANGE = 40;
/**
 * Onset strength uses a sound's peak when it peaks within PERCUSSIVE seconds (whatever the frame
 * phase — a hit that starts exactly on a frame, where its envelope is still 0, counts fully);
 * slower sounds use their envelope at least ONSET_PROBE after the start.
 */
const PERCUSSIVE = 0.03;
const ONSET_PROBE = 1 / 60;
/**
 * beat(). Each starting sound scores transient² × √amplitude (percussiveness dominates: a soft
 * kick outranks a loud bass note); a frame scores its strongest sound plus a little of the rest.
 * A frame is a beat when its score reaches BEAT_REL of the recent strongest (fading over
 * BEAT_MEMORY s) — hats, bass and keys between kicks and snares do not fire, a lone UI sound
 * does — and BEAT_MIN. Beats are BEAT_GAP apart unless a clearly stronger onset follows.
 */
const BEAT_REL = 0.35;
const BEAT_MEMORY = 1.5;
const BEAT_MIN = 0.03;
const BEAT_GAP = 0.09;
/** Onsets closer than this belong to the same hit (one beat, never two). */
const BEAT_CLUSTER = 0.05;

/** Envelope level that counts for a sound's onset, `lt` seconds after its start. */
function onsetEnv(m: SoundModel, lt: number): number {
  return m.attack <= PERCUSSIVE ? 1 : envAt(m, Math.max(lt, ONSET_PROBE));
}

/** Largest value of a per-hop analysis track over the frames in (a, b] seconds. */
function maxIn(arr: Float32Array, hop: number, a: number, b: number): number {
  const end = Math.min(arr.length - 1, Math.floor(b / hop));
  let m = 0;
  for (let i = Math.max(0, Math.floor(a / hop) + 1); i <= end; i++) if (arr[i] > m) m = arr[i];
  return m;
}

export class Estimator {
  private readonly power = new Float32Array(NBANDS);
  private readonly smooth = new Float32Array(NBANDS);
  private readonly busPow = new Float32Array(4);
  private readonly busLevel = new Float32Array(4);
  private total = 0;
  private prevT = -1;
  private beatFlag = false;
  private lastBeat = -10;
  private lastStrength = 0;
  private beatRef = 0;
  /** This frame's strongest onset score and the sum of all of them. */
  private onsetMax = 0;
  private onsetSum = 0;

  constructor(private readonly core: AudioCore) {}

  update(t: number, dt: number): void {
    this.power.fill(0);
    this.busPow.fill(0);
    this.onsetMax = 0;
    this.onsetSum = 0;
    const from = this.prevT < 0 || t < this.prevT ? t - Math.max(dt, 1 / 60) : this.prevT;
    if (this.prevT >= 0 && t < this.prevT) {
      // Jumped back (loop/seek): beat detection starts afresh, as it does at the start.
      this.lastBeat = -10;
      this.lastStrength = 0;
      this.beatRef = 0;
    }
    for (const r of this.core.log) {
      if (t < r.from) continue;
      // One-shots keep a short tail in the estimate even after their nominal end.
      if (t >= effectiveEnd(r) + 0.05) continue;
      try {
        this.contribute(r, t, from);
      } catch {
        /* estimates must never break a frame */
      }
    }
    const k = Math.min(1, Math.max(0, dt));
    let tot = 0;
    for (let b = 0; b < 4; b++) {
      const target = Math.sqrt(this.busPow[b]);
      const cur = this.busLevel[b];
      const tau = target > cur ? 0.04 : 0.25;
      this.busLevel[b] = cur + (target - cur) * (1 - Math.exp(-k / tau));
      tot += this.busPow[b];
    }
    const target = Math.sqrt(tot);
    const tau = target > this.total ? 0.04 : 0.25;
    this.total += (target - this.total) * (1 - Math.exp(-k / tau));
    for (let i = 0; i < NBANDS; i++) {
      const cur = this.smooth[i];
      const tgt = this.power[i];
      const tb = tgt > cur ? 0.03 : 0.2;
      this.smooth[i] = cur + (tgt - cur) * (1 - Math.exp(-k / tb));
    }
    const strength = this.onsetMax + 0.3 * (this.onsetSum - this.onsetMax);
    const ref = this.beatRef * Math.exp(-k / BEAT_MEMORY);
    const since = t - this.lastBeat;
    this.beatFlag =
      strength >= BEAT_MIN &&
      strength >= BEAT_REL * ref &&
      (since >= BEAT_GAP || (since >= BEAT_CLUSTER && strength > 1.3 * this.lastStrength));
    if (this.beatFlag) {
      this.lastBeat = t;
      this.lastStrength = strength;
    }
    this.beatRef = Math.max(ref, strength);
    this.prevT = t;
  }

  /** Loudness 0–1 of one bus or the whole mix. */
  level(bus?: BusName): number {
    const rms = bus ? this.busLevel[BUS_INDEX[bus]] ?? 0 : this.total;
    return Math.min(1, Math.pow(rms / FULL_SCALE, 0.85));
  }

  /** n log-spaced bands (≈40 Hz–16 kHz), each 0–1 on a −54…−14 dB (per octave) scale. */
  bands(n: number): number[] {
    const count = Math.max(1, Math.min(256, Math.floor(n) || 1));
    const out: number[] = new Array(count);
    const lo = Math.log2(40);
    const hi = Math.log2(16000);
    for (let j = 0; j < count; j++) {
      const a = lo + ((hi - lo) * j) / count;
      const b = lo + ((hi - lo) * (j + 1)) / count;
      // Integrate the octave-band power density over [a, b] (each octave band spans ±0.5 oct).
      let p = 0;
      for (let i = 0; i < NBANDS; i++) {
        const c = Math.log2(BAND_CENTERS[i]);
        const overlap = Math.max(0, Math.min(b, c + 0.5) - Math.max(a, c - 0.5));
        p += this.smooth[i] * overlap;
      }
      const width = Math.max(1e-6, b - a);
      const db = 10 * Math.log10(p / width + 1e-12);
      out[j] = Math.max(0, Math.min(1, (db - BAND_FLOOR) / BAND_RANGE));
    }
    return out;
  }

  beat(): boolean {
    return this.beatFlag;
  }

  // ───────────── per-record models ─────────────

  private gainOf(r: Rec, t: number): number {
    const g = this.core.gains;
    const bus = stepAt(g[r.bus].v0, g[r.bus].pts, t);
    const master = stepAt(g.master.v0, g.master.pts, t);
    return volumeAt(r, t) * fadeAt(r, t) * bus * master * duckValue(this.core.ducks, r.bus, t);
  }

  /** A sound starts this frame: `transient` 0–1 (how percussive), `amp` its onset level. */
  private hit(transient: number, amp: number): void {
    if (!(amp > 0) || !(transient > 0)) return;
    const score = transient * transient * Math.sqrt(amp);
    this.onsetSum += score;
    if (score > this.onsetMax) this.onsetMax = score;
  }

  private add(r: Rec, amp: number, profile: Profile): void {
    if (amp <= 0) return;
    const p = amp * amp;
    this.busPow[BUS_INDEX[r.bus]] += p;
    for (let i = 0; i < NBANDS; i++) this.power[i] += p * profile[i];
  }

  private contribute(r: Rec, t: number, prev: number): void {
    const g = this.gainOf(r, t);
    // A short click-free fade-in (music starts with 20 ms) must not hide the first onset.
    const gOn = r.fadeIn > 0 && r.fadeIn <= 0.05 && t < r.start + r.fadeIn ? this.gainOf(r, r.start + r.fadeIn) : g;
    if (g <= 1e-5 && gOn <= 1e-5) return;
    switch (r.kind) {
      case 'sfx': {
        const def = SFX[r.p.name];
        if (!def) return;
        const st = r.start + r.p.jitter;
        const m = def.model;
        this.add(r, m.level * envAt(m, t - st) * g, m.profile);
        if (st > prev && st <= t) this.hit(m.onset, m.level * onsetEnv(m, t - st) * gOn);
        return;
      }
      case 'tone': {
        const lt = t - r.start;
        const bright = r.wave === 'sine' ? 0 : r.wave === 'triangle' ? 0.3 : 0.8;
        this.add(r, 0.28 * this.toneEnv(r, lt) * g, toneProf(r.freq, bright));
        if (r.start > prev && r.start <= t) this.hit(0.4, 0.28 * (r.attack <= PERCUSSIVE ? 1 : this.toneEnv(r, Math.max(lt, ONSET_PROBE))) * gOn);
        return;
      }
      case 'buffer': {
        if (!r.buffer) return;
        const bp = analyzeBuffer(r.buffer);
        const len = r.buffer.duration;
        let pos = sourcePos(r, t);
        // Where the previous frame was: every analysis frame's onset belongs to exactly one video frame.
        let was = prev < r.start ? r.offset - bp.hop : sourcePos(r, prev);
        if (r.loop && len > 0) {
          pos %= len;
          if (was >= 0) was %= len;
        }
        const rms = frameAt(bp.rms, bp.hop, pos);
        const lo = frameAt(bp.low, bp.hop, pos);
        const mi = frameAt(bp.mid, bp.hop, pos);
        const hi = frameAt(bp.high, bp.hop, pos);
        const sum = lo + mi + hi + 1e-9;
        const profile = this.mix3(lo / sum, mi / sum, hi / sum, r.bus === 'voice');
        const flux = was <= pos ? maxIn(bp.onset, bp.hop, was, pos) : Math.max(maxIn(bp.onset, bp.hop, was, len), maxIn(bp.onset, bp.hop, -bp.hop, pos));
        const on = flux / Math.max(0.02, bp.peak);
        this.add(r, rms * r.trim * g, profile);
        if (on > 0.25) this.hit(Math.min(1, on * 3), Math.max(rms, flux) * r.trim * gOn);
        return;
      }
      case 'ambience': {
        const def = AMBIENCE[r.name];
        if (!def) return;
        const drift = def.beds[0] ? 0.6 + 0.4 * layerDrift(def.beds[0], r.seed, 0, t - r.start) : 1;
        this.add(r, def.rms * drift * g, def.profile);
        return;
      }
      case 'speech': {
        const e = speechEnvelope(r.text, t - r.start, r.dur);
        this.add(r, 0.12 * e * g, SPEECH);
        return;
      }
      case 'music':
        this.music(r, t, prev, g, gOn);
        return;
    }
  }

  private toneEnv(r: Extract<Rec, { kind: 'tone' }>, lt: number): number {
    const a = Math.min(1, lt / Math.max(0.002, r.attack));
    const rel = r.dur - lt < r.release ? Math.max(0, (r.dur - lt) / Math.max(0.005, r.release)) : 1;
    return Math.max(0, Math.min(a, rel));
  }

  private mixProfile = new Float32Array(NBANDS);
  private mix3(lo: number, mi: number, hi: number, voice: boolean): Profile {
    const p = this.mixProfile;
    const m = voice ? SPEECH : MID;
    for (let i = 0; i < NBANDS; i++) p[i] = LOW[i] * lo + m[i] * mi + HIGH[i] * hi;
    return p;
  }

  private music(r: Extract<Rec, { kind: 'music' }>, t: number, prev: number, g: number, gOn: number): void {
    const composer = r.composer();
    const spec = r.plan().spec;
    const bar = composer.barAt(t);
    for (let b = Math.max(0, bar - 2); b <= bar; b++) {
      for (const n of composer.notes(b)) {
        if (n.t > t || n.t < r.from - 0.001) continue;
        const def = instrument(n.inst);
        if (!def) continue;
        // Notes are cached per bar by the composer, so their models are computed once.
        const nm = n as NoteEvent & { _m?: SoundModel };
        const m = nm._m ?? (nm._m = def.model(midiToFreq(n.midi), n.vel, n.dur));
        const amp = m.level * def.level * stemGain(spec, def.group);
        if (n.t > prev && n.t <= t) this.hit(m.onset, amp * onsetEnv(m, t - n.t) * gOn);
        const e = envAt(m, t - n.t);
        if (e < 0.002) continue;
        this.add(r, amp * e * g, m.profile);
      }
    }
  }
}
