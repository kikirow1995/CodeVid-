/**
 * Bar-by-bar note generation. Each bar is a pure function of (plan, bar index, intensity at
 * the bar), cached, so live scheduling, offline export and analyser estimates agree exactly.
 */
import { Prng, hash32, hashString } from '../rng';
import { MELODY_SECTIONS, type SectionName } from './genres';
import { barInfo, chordsInBar, effectiveLevel, type BarInfo, type Plan } from './plan';
import {
  chordPcs, chordScale, nearestInSet, rootIn, stepInSet, voiceChord, type Chord,
} from './theory';

export interface NoteEvent {
  /** Clock seconds. */
  t: number;
  /** Gate length in seconds. */
  dur: number;
  inst: string;
  midi: number;
  /** 0–1. */
  vel: number;
  pan: number;
  /** Instrument-specific extra (riser length, etc.). */
  x?: number;
}

interface MotifNote {
  step: number;
  len: number;
  deg: number;
}

type ChordSlot = { chord: Chord; beat: number; beats: number };

const VEL: Record<string, number> = { X: 1, x: 0.86, o: 0.62, g: 0.3 };

/** Melody rhythm cells (16th steps, half a bar each). Negative = rest. */
const RHYTHM_CELLS: Record<string, number[][]> = {
  synth: [[2, 2, 2, 2], [3, 3, 2], [4, 2, 2], [2, 4, 2], [6, 2], [1, 1, 2, 4], [3, 1, 4], [-2, 2, 2, 2]],
  piano: [[4, 4], [6, 2], [8], [2, 2, 4], [4, 2, 2], [3, 1, 4], [-4, 4]],
  bells: [[8], [4, 4], [-4, 4], [2, 6], [6, 2], [-2, 6]],
  chip: [[2, 2, 2, 2], [1, 1, 2, 2, 2], [2, 1, 1, 4], [4, 4], [2, 2, 4], [3, 3, 2]],
  strings: [[8], [4, 4], [6, 2], [8], [2, 2, 4]],
  guitar: [[2, 2, 4], [4, 2, 2], [8], [2, 2, 2, 2], [3, 3, 2]],
  sax: [[2, 2, 2, 2], [3, 1, 2, 2], [2, 2, 4], [-2, 2, 2, 2], [4, 2, 2], [2, 1, 1, 4]],
  brass: [[4, 4], [6, 2], [8], [2, 2, 4], [3, 1, 4]],
};

const LEAD_RANGE = 9;

/**
 * Intensity is sampled this long before each bar: more than the live scheduler's lookahead,
 * so a bar is always generated from intensity changes that both live playback and the offline
 * export know about.
 */
export const INTENSITY_LEAD = 0.3;

export class Composer {
  private readonly cache = new Map<number, NoteEvent[]>();
  private readonly motifs = new Map<string, MotifNote[]>();
  /** Voicings by register and size, then by bar (one per chord of the bar). */
  private readonly voiced = new Map<string, Map<number, number[][]>>();

  constructor(
    readonly plan: Plan,
    private readonly intensityAt: (t: number) => number,
  ) {}

  barStart(bar: number): number {
    return this.plan.req.start + bar * this.plan.barDur;
  }

  /** Bar index containing clock time t (may be negative before the start). */
  barAt(t: number): number {
    return Math.floor((t - this.plan.req.start) / this.plan.barDur + 1e-9);
  }

  /** Forget generated bars (intensity history changed, e.g. after a loop restart). */
  reset(): void {
    this.cache.clear();
    this.voiced.clear();
  }

  /** Level (0–1) the arrangement uses for a bar. */
  levelOf(bar: number): number {
    const info = barInfo(this.plan, bar);
    if (!info) return 0;
    return effectiveLevel(this.plan, info, this.intensityAt(this.barStart(bar) - INTENSITY_LEAD));
  }

  notes(bar: number): NoteEvent[] {
    const hit = this.cache.get(bar);
    if (hit) return hit;
    const info = barInfo(this.plan, bar);
    const out: NoteEvent[] = [];
    if (info) {
      if (info.isFinal) this.ending(info, out);
      else {
        const level = effectiveLevel(this.plan, info, this.intensityAt(this.barStart(bar) - INTENSITY_LEAD));
        const chords = chordsInBar(this.plan, info);
        this.drums(info, level, out);
        this.bass(info, level, chords, out);
        this.harmony(info, level, chords, out);
        this.arp(info, level, chords, out);
        this.lead(info, level, chords, out);
        this.transitions(info, level, out);
      }
      out.sort((a, b) => a.t - b.t);
    }
    if (this.cache.size > 48) {
      for (const k of this.cache.keys()) {
        if (Math.abs(k - bar) > 8) this.cache.delete(k);
        if (this.cache.size <= 32) break;
      }
    }
    this.cache.set(bar, out);
    return out;
  }

  /** All notes with start in [from, to) clock seconds. */
  notesIn(from: number, to: number, into: NoteEvent[] = []): NoteEvent[] {
    if (to <= from) return into;
    const b0 = Math.max(0, this.barAt(from) - 1);
    const b1 = this.barAt(to);
    for (let b = b0; b <= b1; b++) {
      for (const n of this.notes(b)) if (n.t >= from && n.t < to) into.push(n);
    }
    return into;
  }

  // ───────────────────────────── timing helpers ─────────────────────────────

  private rng(info: BarInfo, role: string): Prng {
    return new Prng(hash32(this.plan.req.seed, info.bar, hashString(role)));
  }

  /** Clock time of a (fractional) 16th step in a bar, with swing. */
  private time(bar: number, step: number): number {
    const spec = this.plan.spec;
    let s = step;
    if (spec.swing > 0) {
      const beat = Math.floor(s / 4);
      const p = s - beat * 4;
      let q: number;
      if (spec.swingUnit === 8) {
        const d = 0.667 * spec.swing;
        q = p < 2 ? (p * (2 + d)) / 2 : 2 + d + ((p - 2) * (2 - d)) / 2;
      } else {
        const half = Math.floor(p / 2) * 2;
        const r = p - half;
        const d = 0.333 * spec.swing;
        q = half + (r < 1 ? r * (1 + d) : 1 + d + (r - 1) * (1 - d));
      }
      s = beat * 4 + q;
    }
    return this.barStart(bar) + s * this.plan.stepDur;
  }

  private push(out: NoteEvent[], info: BarInfo, step: number, lenSteps: number, inst: string, midi: number, vel: number, pan: number, rng: Prng | null, tight = false): void {
    let t = this.time(info.bar, step);
    const h = this.plan.spec.humanize * (tight ? 0.35 : 1);
    if (rng && h > 0) t += (rng.next() * 2 - 1) * h;
    out.push({ t, dur: Math.max(0.03, lenSteps * this.plan.stepDur), inst, midi, vel: Math.max(0.05, Math.min(1, vel)), pan });
  }

  private pattern(out: NoteEvent[], info: BarInfo, inst: string, pat: string, scale: number, pan: number, rng: Prng, len = 1): void {
    for (let i = 0; i < 16 && i < pat.length; i++) {
      const v = VEL[pat[i]];
      if (v) this.push(out, info, i, len, inst, 0, v * scale * (0.94 + rng.next() * 0.12), pan, rng, true);
    }
  }

  private chordAt(chords: ChordSlot[], step: number): Chord {
    const beat = step / 4;
    for (let i = chords.length - 1; i >= 0; i--) if (beat >= chords[i].beat) return chords[i].chord;
    return chords[0].chord;
  }

  private nextChord(info: BarInfo): Chord {
    const next = barInfo(this.plan, info.bar + 1);
    if (!next) return this.plan.finalChord;
    return chordsInBar(this.plan, next)[0].chord;
  }

  /**
   * Voicings of a bar's chords: inversions that move as little as possible from chord to chord,
   * starting afresh in every section. They depend on nothing but the bar, so that an export, which
   * composes a long piece again from the start, gets the same notes as the preview.
   */
  private voicings(info: BarInfo, center: number, size: number): number[][] {
    const id = `${center}/${size}`;
    let byBar = this.voiced.get(id);
    if (!byBar) this.voiced.set(id, (byBar = new Map()));
    const hit = byBar.get(info.bar);
    if (hit) return hit;
    if (byBar.size > 64) byBar.clear();
    const first = info.bar - info.inSection;
    let bar = info.bar;
    while (bar > first && !byBar.has(bar - 1)) bar--;
    let prev = bar > first ? byBar.get(bar - 1)?.at(-1) ?? null : null;
    let out: number[][] = [];
    for (; bar <= info.bar; bar++) {
      const at = barInfo(this.plan, bar);
      if (!at) continue;
      out = chordsInBar(this.plan, at).map((c) => (prev = voiceChord(this.plan.key, c.chord, center, prev, size)));
      byBar.set(bar, out);
    }
    return out;
  }

  /** Voicing of the chord that sounds at a 16th step of a bar. */
  private voicing(info: BarInfo, chords: ChordSlot[], step: number, center: number, size: number): number[] {
    const all = this.voicings(info, center, size);
    let i = chords.length - 1;
    while (i > 0 && step / 4 < chords[i].beat) i--;
    return all[i];
  }

  // ───────────────────────────── drums ─────────────────────────────

  private drums(info: BarInfo, level: number, out: NoteEvent[]): void {
    const style = this.plan.spec.drums;
    if (style === 'none' || level < 0.2) return;
    const r = this.rng(info, 'drums');
    const sec = info.section.name;
    const s = 0.72 + 0.28 * level;
    const peakStart = (sec === 'drop' || sec === 'chorus') && info.inSection === 0;
    const quiet = sec === 'breakdown' || sec === 'intro';
    const fill = info.isLastOfSection && info.nextSection !== null && isLift(info.nextSection.name) && level >= 0.4;
    const buildRoll = sec === 'build' && info.section.bars >= 1 && info.isLastOfSection;
    const alt = info.inSection % 2 === 1;

    const P = (inst: string, pat: string, vel = 1, pan = 0, len = 1) => this.pattern(out, info, inst, pat, s * vel, pan, r, len);
    const crash = () => this.push(out, info, 0, 16, 'crash', 0, 0.8 * s, r.chance(0.5) ? -0.3 : 0.3, null);

    switch (style) {
      case 'electronic': {
        if (quiet) {
          if (level >= 0.25) P('hat', '..x...x...x...x.', 0.55, 0.25);
          if (sec === 'breakdown' && level >= 0.3) P('kick', 'x...............', 0.6);
          break;
        }
        if (level >= 0.6) P('kick', 'x...x...x...x...');
        else if (level >= 0.32) P('kick', alt ? 'x.......x.x.....' : 'x.......x.......');
        if (level >= 0.48 && !buildRoll) P('clap', '....x.......x...', 0.9);
        if (level >= 0.75) {
          P('hat', 'xgxgxgxgxgxgxgxg', 0.6, 0.22);
          P('openhat', '..x...x...x...x.', 0.55, 0.28);
        } else if (level >= 0.3) P('hat', '..x...x...x...x.', 0.65, 0.22);
        if (sec === 'build') this.buildRoll(info, out, r, 'clap', s);
        break;
      }
      case 'house': {
        if (level >= 0.3 && !(sec === 'breakdown')) P('kick', 'x...x...x...x...');
        if (level >= 0.45) P('clap', '....x.......x...', 0.85);
        if (level >= 0.4) P('openhat', '..x...x...x...x.', 0.6, 0.25);
        if (level >= 0.7) P('hat', 'xgxgxgxgxgxgxgxg', 0.5, 0.2);
        if (level >= 0.55) P('shaker', 'gogogogogogogogo', 0.5, -0.3);
        if (sec === 'build') this.buildRoll(info, out, r, 'clap', s);
        break;
      }
      case 'synthwave': {
        if (quiet && level < 0.35) {
          P('hat', 'x.x.x.x.x.x.x.x.', 0.45, 0.25);
          break;
        }
        P('kick', level >= 0.8 ? 'x...x...x...x...' : alt ? 'x.......x.x.....' : 'x.......x.......');
        if (level >= 0.42) P('snare', '....x.......x...', 0.95);
        P('hat', level >= 0.8 ? 'xgxgxgxgxgxgxgxg' : 'x.x.x.x.x.x.x.x.', 0.5, 0.25);
        if (sec === 'build') this.buildRoll(info, out, r, 'snare', s);
        break;
      }
      case 'lofi': {
        P('kick', alt ? 'x......x..x.....' : 'x.......x.x.....', 0.9);
        if (level >= 0.32) P(level >= 0.5 ? 'snare' : 'rim', '....x.......x...', 0.8);
        P('hat', level >= 0.55 ? 'x.xgx.xgx.xgx.xg' : 'x.x.x.x.x.x.x.x.', 0.5, 0.25);
        break;
      }
      case 'boombap': {
        P('kick', alt ? 'x......xx.....x.' : 'x.....x...x.....');
        if (level >= 0.3) P('snare', '....x.......x...', 0.95);
        P('hat', level >= 0.6 ? 'x.xgx.xgx.xgx.xg' : 'x.x.x.x.x.x.x.x.', 0.55, 0.25);
        if (level >= 0.7 && r.chance(0.4)) P('snare', '...............g', 0.6);
        break;
      }
      case 'rock': {
        if (quiet && level < 0.35) {
          P('hat', 'x.x.x.x.x.x.x.x.', 0.5, 0.2);
          break;
        }
        P('kick', alt ? 'x.......x.x.....' : 'x.....x.x.......');
        if (level >= 0.35) P('snare', '....x.......x...');
        if (sec === 'chorus' || sec === 'drop') P('ride', 'x.x.x.x.x.x.x.x.', 0.6, -0.25);
        else P('hat', 'x.x.x.x.x.x.x.x.', 0.6, 0.22);
        if (peakStart) crash();
        break;
      }
      case 'funk': {
        P('kick', alt ? 'x.x...x...x..x..' : 'x..x..x...x..x..');
        if (level >= 0.35) P('snare', '....x..g.g..x..g', 0.9);
        P('hat', level >= 0.55 ? 'xgxgxgxgxgxgxgxg' : 'x.x.x.x.x.x.x.x.', 0.5, 0.22);
        if (level >= 0.5) P('openhat', '..............x.', 0.5, 0.25);
        if (peakStart) crash();
        break;
      }
      case 'jazz': {
        P('ride', 'x...X.g.x...X.g.', 0.6, -0.25);
        P('hatPedal', '....x.......x...', 0.5, 0.2);
        if (level >= 0.55) P('kick', 'o...o...o...o...', 0.3);
        if (level < 0.5) P('brush', '....x.......x...', 0.55, 0.05);
        else {
          for (let i = 1; i < 16; i += 2) if (r.chance(0.18 * level)) this.push(out, info, i, 1, 'snare', 0, 0.25 + r.next() * 0.25, 0.05, r, true);
        }
        break;
      }
      case 'chip': {
        P('chipKick', level >= 0.6 ? 'x...x...x...x...' : 'x.......x.......');
        if (level >= 0.4) P('chipSnare', '....x.......x...');
        P('chipHat', level >= 0.8 ? 'xgxgxgxgxgxgxgxg' : 'x.x.x.x.x.x.x.x.', 0.6);
        break;
      }
      case 'cinematic': {
        if (level >= 0.66) {
          P('taiko', 'X..x..x.x..x..x.', 0.85, -0.1);
          if (level >= 0.8) P('tomLo', '..o.......o...o.', 0.6, 0.3);
        } else if (level >= 0.45) {
          P('taiko', level >= 0.55 ? 'x.......x.......' : 'x...............', 0.75);
        }
        if (peakStart && level >= 0.6) crash();
        if (sec === 'build' && info.isLastOfSection) this.buildRoll(info, out, r, 'snareRoll', s);
        if (info.inSection === 0 && (sec === 'chorus' || sec === 'drop') && level >= 0.5) this.push(out, info, 0, 8, 'timpani', rootIn(this.plan.key, this.chordAt(chordsInBar(this.plan, info), 0), 38), 0.85, 0, null);
        break;
      }
      case 'orchestral': {
        if (level >= 0.45) {
          const root = rootIn(this.plan.key, this.chordAt(chordsInBar(this.plan, info), 0), 38);
          this.push(out, info, 0, 6, 'timpani', root, 0.8 * s, 0, null);
          if (level >= 0.65) this.push(out, info, 8, 6, 'timpani', root + 7 > 50 ? root - 5 : root + 7, 0.6 * s, 0, null);
        }
        if (level >= 0.72) P('snare', 'x..x..x.x.x.x...', 0.55, 0.1);
        if (level >= 0.85) P('taiko', 'x.......x.......', 0.7);
        if (peakStart && level >= 0.55) crash();
        if (sec === 'build' && info.isLastOfSection) this.buildRoll(info, out, r, 'snareRoll', s);
        break;
      }
      case 'trailer': {
        if (sec === 'drop') {
          P('taiko', 'X..x..x.X..x..x.', 1, -0.1);
          P('tomLo', '..x...x...x...x.', 0.65, 0.3);
          if (info.inSection % 2 === 0) this.push(out, info, 0, 16, 'boomFx', 0, 0.9, 0, null);
          if (level >= 0.85) P('snare', '....x.......x...', 0.8);
        } else if (sec === 'build') {
          const p = info.progress;
          P('tomLo', p > 0.5 ? 'x.x.x.x.x.x.x.x.' : 'x...x...x...x...', 0.5 + 0.4 * p, 0.2);
          if (info.isLastOfSection) this.buildRoll(info, out, r, 'snareRoll', s);
        } else if (level >= 0.2) {
          P('tick', 'x.x.x.x.x.x.x.x.', 0.35, 0.15);
          if (level >= 0.3) P('taiko', 'x...............', 0.6);
        }
        if (peakStart) crash();
        break;
      }
    }

    if (fill && style !== 'jazz' && !buildRoll) this.fill(info, out, r, s, style);
  }

  private buildRoll(info: BarInfo, out: NoteEvent[], r: Prng, inst: string, s: number): void {
    const p = info.section.bars > 1 ? info.inSection / (info.section.bars - 1) : 1;
    if (!info.isLastOfSection && p < 0.5) return;
    const steps = info.isLastOfSection ? 1 : 2;
    for (let i = 0; i < 16; i += steps) {
      const ramp = 0.35 + 0.65 * (i / 16) * (info.isLastOfSection ? 1 : 0.6);
      this.push(out, info, i, 1, inst, 0, ramp * s, 0.05, r, true);
    }
  }

  private fill(info: BarInfo, out: NoteEvent[], r: Prng, s: number, style: string): void {
    // Replace the last beat with a fill.
    for (let i = out.length - 1; i >= 0; i--) {
      const n = out[i];
      const step = (n.t - this.barStart(info.bar)) / this.plan.stepDur;
      if (step >= 11.5 && n.inst !== 'kick' && n.inst !== 'crash' && n.inst !== 'riser') out.splice(i, 1);
    }
    if (style === 'rock' || style === 'synthwave' || style === 'funk' || style === 'cinematic' || style === 'trailer' || style === 'orchestral') {
      const toms = ['tomHi', 'tomHi', 'tomMid', 'tomLo'];
      for (let i = 0; i < 4; i++) this.push(out, info, 12 + i, 1, toms[i], 0, (0.7 + i * 0.08) * s, -0.35 + i * 0.25, r, true);
    } else if (style === 'chip') {
      for (let i = 0; i < 4; i++) this.push(out, info, 12 + i, 1, 'chipSnare', 0, (0.6 + i * 0.1) * s, 0, r, true);
    } else {
      const inst = style === 'house' || style === 'electronic' ? 'clap' : 'snare';
      for (let i = 0; i < 4; i++) this.push(out, info, 12 + i, 1, inst, 0, (0.5 + i * 0.15) * s, 0, r, true);
    }
  }

  // ───────────────────────────── bass ─────────────────────────────

  private bass(info: BarInfo, level: number, chords: ChordSlot[], out: NoteEvent[]): void {
    const spec = this.plan.spec;
    if (spec.bass === 'none' || level < 0.22) return;
    const key = this.plan.key;
    const r = this.rng(info, 'bass');
    const inst = spec.bassInst;
    const sec = info.section.name;
    const low = inst === 'subBass' ? 33 : 31;
    const rootOf = (c: Chord) => rootIn(key, c, low);
    const vel = 0.62 + 0.3 * level;
    const N = (step: number, len: number, midi: number, v = vel) => this.push(out, info, step, len, inst, midi, v, 0, r, true);
    const nextRoot = rootOf(this.nextChord(info));

    switch (spec.bass) {
      case 'sustain':
        for (const c of chords) N(c.beat * 4, c.beats * 4 + 0.5, rootOf(c.chord), vel * 0.9);
        break;
      case 'sub':
        for (const c of chords) N(c.beat * 4, c.beats * 4, rootOf(c.chord), vel);
        break;
      case 'ostinato': {
        if (level < 0.5 || sec === 'breakdown' || sec === 'intro') {
          for (const c of chords) N(c.beat * 4, c.beats * 4 + 0.5, rootOf(c.chord), vel * 0.85);
          break;
        }
        const sixteen = level >= 0.82;
        const pat = sixteen ? [0, 0, 12, 0, 7, 0, 12, 0, 0, 0, 12, 0, 7, 0, 12, 7] : [0, 12, 0, 7, 0, 12, 0, 7];
        const stepLen = sixteen ? 1 : 2;
        for (let i = 0; i < 16; i += stepLen) {
          const root = rootOf(this.chordAt(chords, i));
          const off = pat[(i / stepLen) % pat.length];
          N(i, stepLen * 0.7, root + off, vel * (i % 4 === 0 ? 1 : 0.78));
        }
        break;
      }
      case 'pulse8':
      case 'rock': {
        for (let i = 0; i < 16; i += 2) {
          const c = this.chordAt(chords, i);
          let m = rootOf(c);
          if (spec.bass === 'pulse8' && level >= 0.7 && i % 4 === 2 && r.chance(0.35)) m += 12;
          if (spec.bass === 'rock' && i === 14 && r.chance(0.5)) m += 7;
          if (i === 14 && info.isLastOfSection && nextRoot !== m) m = nextRoot + (r.chance(0.5) ? -1 : 2) - (nextRoot > m ? 0 : 0);
          N(i, spec.bass === 'rock' ? 1.6 : 1.4, m, vel * (i % 4 === 0 ? 1 : 0.82));
        }
        break;
      }
      case 'offbeat': {
        if (sec === 'intro' && level < 0.35) break;
        for (const i of [2, 6, 10, 14]) {
          const m = rootOf(this.chordAt(chords, i));
          N(i, 1.6, i === 14 && level >= 0.75 && r.chance(0.4) ? m + 12 : m, vel);
        }
        if (level >= 0.85) for (const i of [3, 11]) if (r.chance(0.5)) N(i, 0.8, rootOf(this.chordAt(chords, i)), vel * 0.6);
        break;
      }
      case 'boombap': {
        const alt = info.inSection % 2 === 1;
        const steps = alt ? [0, 7, 8, 14] : [0, 6, 10];
        for (let k = 0; k < steps.length; k++) {
          const i = steps[k];
          const end = k + 1 < steps.length ? steps[k + 1] : 16;
          const c = this.chordAt(chords, i);
          const m = rootOf(c) + (k === 2 && r.chance(0.3) ? 7 : 0);
          N(i, Math.max(1, end - i - 0.3), m, vel * (k === 0 ? 1 : 0.85));
        }
        break;
      }
      case 'funk': {
        const pats = ['x..x..x.x.x..x.x', 'x.xx..x...x.x.x.', 'x..x.x..x..x.xx.', 'x...x.xx..x..x.x'];
        const pat = pats[(info.inSection + info.section.occurrence) % pats.length];
        for (let i = 0; i < 16; i++) {
          if (pat[i] !== 'x') continue;
          const c = this.chordAt(chords, i);
          const root = rootOf(c);
          let m = root;
          const roll = r.next();
          if (i % 4 !== 0) m = roll < 0.3 ? root + 12 : roll < 0.45 ? root + (c.tones.includes(10) ? 10 : 7) : roll < 0.6 ? root + 7 : root;
          const ghost = i % 2 === 1 && r.chance(0.35);
          N(i, ghost ? 0.4 : i % 4 === 0 ? 1.6 : 0.9, m, ghost ? 0.35 : vel * (i % 4 === 0 ? 1 : 0.85));
        }
        break;
      }
      case 'walking': {
        const scale = chordScale(key, chords[0].chord);
        let prev = rootOf(chords[0].chord);
        for (let beat = 0; beat < 4; beat++) {
          const c = this.chordAt(chords, beat * 4);
          const root = rootOf(c);
          let m: number;
          if (beat === 0 || chords.some((x) => x.beat === beat && beat > 0)) m = root;
          else if (beat === 3) {
            const target = nextRoot;
            m = r.chance(0.6) ? target + (r.chance(0.5) ? -1 : 1) : nearestInSet(target + 7 > 52 ? target - 5 : target + 7, chordPcs(key, this.nextChord(info)));
          } else {
            const pcs = r.chance(0.6) ? chordPcs(key, c) : scale;
            const cand = stepInSet(prev, r.chance(0.55) ? 1 : -1, pcs);
            m = cand < 28 ? cand + 12 : cand > 50 ? cand - 12 : cand;
          }
          prev = m;
          N(beat * 4, 3.4, m, vel * (beat === 0 ? 1 : 0.85));
        }
        break;
      }
      case 'chip': {
        const eight = level >= 0.45;
        for (let i = 0; i < 16; i += eight ? 2 : 4) {
          const root = rootOf(this.chordAt(chords, i)) + 12;
          const m = eight && (i / 2) % 2 === 1 ? root + 12 : root;
          N(i, eight ? 1.7 : 3.5, m, vel);
        }
        break;
      }
    }
  }

  // ───────────────────────────── chords & layers ─────────────────────────────

  private harmony(info: BarInfo, level: number, chords: ChordSlot[], out: NoteEvent[]): void {
    const spec = this.plan.spec;
    const r = this.rng(info, 'chords');
    const inst = spec.chordInst;
    const center = spec.chordCenter;
    const sec = info.section.name;
    const vel = 0.42 + 0.38 * level;
    const chordNotes = (step: number, len: number, notes: number[], v: number, i: string = inst, spread = 0) => {
      notes.forEach((m, k) => this.push(out, info, step + (spread ? k * spread : 0), len, i, m, v * (k === 0 ? 1 : 0.92), 0, r));
    };

    switch (spec.chords) {
      case 'pad':
        for (const c of chords) chordNotes(c.beat * 4, c.beats * 4 + 0.6, this.voicing(info, chords, c.beat * 4, center, 4), vel * 0.9);
        if (this.plan.req.genre === 'electronic' && level >= 0.82 && sec !== 'breakdown') {
          const pat = info.inSection % 2 ? 'x..x..x...x..x..' : 'x..x..x.x..x..x.';
          for (let i = 0; i < 16; i++) if (pat[i] === 'x') chordNotes(i, 1.2, this.voicing(info, chords, i, center + 5, 3), 0.55, 'pluck');
        }
        break;
      case 'strings':
        for (const c of chords) chordNotes(c.beat * 4, c.beats * 4 + 0.6, this.voicing(info, chords, c.beat * 4, center, level >= 0.5 ? 4 : 3), vel * 0.85);
        break;
      case 'stabs': {
        if (level < 0.4) {
          for (const c of chords) chordNotes(c.beat * 4, c.beats * 4, this.voicing(info, chords, c.beat * 4, center, 4), vel * 0.55, 'pad');
          break;
        }
        const pats = ['..x..x....x..x..', '..x...x...x...x.', 'x..x..x...x.x...'];
        const pat = pats[info.section.occurrence % pats.length];
        for (let i = 0; i < 16; i++) if (pat[i] === 'x') chordNotes(i, 1.3, this.voicing(info, chords, i, center, 4), 0.72 + 0.2 * level);
        break;
      }
      case 'comp': {
        const genre = this.plan.req.genre;
        if (genre === 'jazz') {
          const rhythms = [[0, 6], [4, 10], [2, 8, 14], [0, 10], [6, 12]];
          const hits = rhythms[r.int(0, rhythms.length - 1)];
          for (const i of hits) {
            const v = this.voicing(info, chords, i, center, 4).filter((_, k, a) => !(k === 0 && a.length > 3));
            chordNotes(i, 1.8, v, 0.45 + 0.25 * level);
          }
        } else if (genre === 'funk') {
          const pats = ['x..x.x..x..x.x..', '.x.x..x..x.x..x.', 'x..x..x.x..x.x.x'];
          const pat = pats[(info.inSection + info.section.occurrence) % pats.length];
          for (let i = 0; i < 16; i++) {
            if (pat[i] !== 'x') continue;
            chordNotes(i, 0.7, this.voicing(info, chords, i, center, 3), (i % 4 === 0 ? 0.72 : 0.55) + 0.2 * level);
          }
        } else {
          for (const c of chords) {
            const v = this.voicing(info, chords, c.beat * 4, center, 5);
            chordNotes(c.beat * 4, c.beats * 4 - 0.5, v, vel * 0.9, inst, 0.12);
            if (level >= 0.5 && c.beats >= 4 && r.chance(0.6)) chordNotes(c.beat * 4 + (r.chance(0.5) ? 10 : 14), 1.6, v.slice(1), vel * 0.55);
          }
        }
        break;
      }
      case 'chipArp': {
        const fast = level >= 0.55;
        const step = fast ? 1 : 2;
        for (let i = 0; i < 16; i += step) {
          const v = this.voicing(info, chords, i, center, 3);
          const idx = (i / step) % (v.length + 1);
          const m = idx < v.length ? v[idx] : v[0] + 12;
          this.push(out, info, i, step * 0.9, inst, m, 0.5 + 0.2 * level, 0, null);
        }
        break;
      }
      case 'power': {
        const chug = sec === 'verse' || sec === 'intro' || sec === 'build' || sec === 'bridge';
        if (chug && level < 0.8) {
          const sixteenth = sec === 'build' && info.progress > 0.5;
          for (let i = 0; i < 16; i += sixteenth ? 1 : 2) {
            const root = rootIn(this.plan.key, this.chordAt(chords, i), 40);
            chordNotes(i, sixteenth ? 0.6 : 0.9, [root, root + 7], (i % 4 === 0 ? 0.85 : 0.7) * (0.8 + 0.2 * level), 'guitarMute');
          }
        } else {
          for (const c of chords) {
            const root = rootIn(this.plan.key, c.chord, 40);
            chordNotes(c.beat * 4, c.beats * 4 * 0.5 - 0.2, [root, root + 7, root + 12], 0.9);
            chordNotes(c.beat * 4 + c.beats * 2, c.beats * 2 - 0.2, [root, root + 7, root + 12], 0.8);
          }
        }
        break;
      }
      case 'pianoHands': {
        // Left hand: broken-chord eighths (or a whole-note bass when sparse).
        for (const c of chords) {
          const root = rootIn(this.plan.key, c.chord, 36);
          const pcs = c.chord.tones.map((t) => root + t);
          const third = pcs[1] + 12;
          const fifth = (pcs[2] ?? root + 7);
          if (level < 0.35) {
            this.push(out, info, c.beat * 4, c.beats * 4, 'piano', root, 0.6, -0.15, r);
            chordNotes(c.beat * 4 + 0.15, c.beats * 4 - 0.2, this.voicing(info, chords, c.beat * 4, center + 4, 3), 0.42, 'piano');
          } else {
            const fig = [root, fifth, root + 12, third, root + 12, fifth, root + 12, third];
            const n = c.beats * 2;
            for (let k = 0; k < n; k++) this.push(out, info, c.beat * 4 + k * 2, k === 0 ? c.beats * 4 : 3, 'piano', fig[k % fig.length], (k === 0 ? 0.62 : 0.44) + 0.15 * level, -0.15, r);
            if (level >= 0.7) chordNotes(c.beat * 4, c.beats * 4 - 0.5, this.voicing(info, chords, c.beat * 4, center + 5, 3), 0.46, 'piano');
          }
        }
        break;
      }
      case 'braams': {
        if (level < 0.4 && !(sec === 'intro' && info.inSection === 0)) break;
        const c = chords[0];
        const every = sec === 'drop' ? 1 : 2;
        if (info.inSection % every !== 0) break;
        const root = rootIn(this.plan.key, c.chord, 33);
        const third = root + (c.chord.minor ? 15 : 16);
        const notes = level >= 0.75 ? [root, root + 12, root + 19, third] : [root, root + 12, root + 19];
        chordNotes(0, Math.min(every, 2) * 16 - 1, notes, sec === 'intro' ? 0.55 : 0.8 + 0.2 * level, 'braam');
        break;
      }
      case 'organ':
        for (const c of chords) chordNotes(c.beat * 4, c.beats * 4, this.voicing(info, chords, c.beat * 4, center, 4), vel * 0.8, 'organ');
        break;
    }

    // Secondary sustained layer.
    const layer = spec.layer;
    if (layer) {
      const threshold = layer === 'pad' ? 0.3 : layer === 'strings' && this.plan.req.genre === 'ambient' ? 0.35 : 0.58;
      if (level >= threshold && !(sec === 'intro' && layer !== 'pad' && layer !== 'strings')) {
        const lc = layer === 'brass' ? center - 2 : center + (layer === 'strings' ? 5 : 0);
        for (const c of chords) chordNotes(c.beat * 4, c.beats * 4 + 0.6, this.voicing(info, chords, c.beat * 4, lc, layer === 'brass' ? 3 : 4), (0.3 + 0.3 * level) * (layer === 'brass' ? 1 : 0.8), layer);
      }
    }
  }

  // ───────────────────────────── arpeggios ─────────────────────────────

  private arp(info: BarInfo, level: number, chords: ChordSlot[], out: NoteEvent[]): void {
    const inst = this.plan.spec.arp;
    if (!inst) return;
    const sec = info.section.name;
    const r = this.rng(info, 'arp');
    const center = this.plan.spec.chordCenter + 7;
    let step = 0;
    let min = 0.55;
    let shape: number[] = [0, 1, 2, 3, 2, 1];
    switch (inst) {
      case 'pluck': step = level >= 0.75 ? 1 : 2; min = 0.55; shape = [0, 1, 2, 3, 2, 1, 2, 3]; break;
      case 'arpSynth': step = level >= 0.4 ? 1 : 2; min = 0.32; shape = [0, 1, 2, 3, 0, 1, 2, 3]; break;
      case 'pianoArp': step = level >= 0.8 ? 1 : 2; min = 0.35; shape = [0, 1, 2, 3, 2, 1]; if (sec === 'drop' || sec === 'chorus') min = 0.7; break;
      case 'pizz': step = level >= 0.65 ? 2 : 4; min = 0.4; shape = [0, 2, 1, 3]; break;
      case 'bellArp': step = 3; min = 0.3; shape = [0, 2, 1, 3, 2]; break;
      case 'stringOstinato': step = 1; min = 0.6; shape = [0, 0, 1, 0, 2, 0, 1, 0]; if (sec !== 'drop' && sec !== 'build') return; break;
    }
    if (level < min || sec === 'outro') return;
    let k = 0;
    for (let i = 0; i < 16; i += step, k++) {
      if (inst === 'bellArp' && r.chance(0.3)) continue;
      const v = this.voicing(info, chords, i, center, 4);
      const idx = shape[k % shape.length] % v.length;
      const m = v[idx] + (inst === 'stringOstinato' ? 0 : 0);
      const accent = i % 4 === 0 ? 1 : 0.8;
      this.push(out, info, i, step * (inst === 'pizz' ? 0.5 : inst === 'bellArp' ? 2 : 0.8), inst, m, (0.4 + 0.25 * level) * accent, k % 2 ? 0.25 : -0.25, r);
    }
  }

  // ───────────────────────────── melody ─────────────────────────────

  private motif(section: SectionName): MotifNote[] {
    const hit = this.motifs.get(section);
    if (hit) return hit;
    const spec = this.plan.spec;
    const r = new Prng(hash32(this.plan.req.seed, hashString('motif:' + section)));
    const cells = RHYTHM_CELLS[spec.leadStyle] ?? RHYTHM_CELLS.synth;
    const notes: MotifNote[] = [];
    let deg = r.pick([0, 2, 4, -1]);
    for (let half = 0; half < 4; half++) {
      const cell = half === 3 ? r.pick(cells.filter((c) => c.length <= 3)) ?? cells[0] : r.pick(cells);
      let step = half * 8;
      for (let i = 0; i < cell.length; i++) {
        const len = cell[i];
        if (len < 0) {
          step += -len;
          continue;
        }
        notes.push({ step, len, deg });
        step += len;
        const roll = r.next();
        let move = roll < 0.32 ? 1 : roll < 0.62 ? -1 : roll < 0.74 ? 2 : roll < 0.84 ? -2 : roll < 0.9 ? 3 : roll < 0.95 ? -3 : 0;
        if (deg > 4 && move > 0) move = -move;
        if (deg < -3 && move < 0) move = -move;
        deg += move;
      }
    }
    // End the motif on a stable degree.
    if (notes.length) notes[notes.length - 1].deg = r.pick([0, 2, -1]);
    this.motifs.set(section, notes);
    return notes;
  }

  private lead(info: BarInfo, level: number, chords: ChordSlot[], out: NoteEvent[]): void {
    const spec = this.plan.spec;
    const inst = spec.lead;
    if (!inst) return;
    const sec = info.section.name;
    if (!MELODY_SECTIONS.has(sec)) return;
    const threshold = sec === 'verse' ? 0.44 : sec === 'bridge' ? 0.4 : 0.5;
    if (level < threshold) return;
    const key = this.plan.key;
    const r = this.rng(info, 'lead');
    const motif = this.motif(sec);
    const phraseBar = info.inSection % 4;
    const half = phraseBar % 2; // which bar of the 2-bar motif
    const variation = phraseBar >= 2;
    const anchorChord = chords[0].chord;
    const anchor = nearestInSet(spec.leadCenter + (variation ? (info.section.occurrence % 2 ? 2 : -1) : 0), chordPcs(key, anchorChord));
    const thin = Math.max(0, 0.62 - level);
    const lastPhraseBar = phraseBar === 3 || info.isLastOfSection;
    for (const n of motif) {
      if (n.step < half * 16 || n.step >= half * 16 + 16) continue;
      const local = n.step - half * 16;
      const strong = local % 8 === 0;
      if (!strong && thin > 0 && r.chance(thin)) continue;
      const c = this.chordAt(chords, local);
      const scale = chordScale(key, c);
      let m = stepInSet(nearestInSet(anchor, scale), n.deg + (variation && !lastPhraseBar ? 1 : 0), scale);
      if (strong || n.len >= 4) m = nearestInSet(m, chordPcs(key, c));
      while (m > spec.leadCenter + LEAD_RANGE) m -= 12;
      while (m < spec.leadCenter - LEAD_RANGE) m += 12;
      let len = n.len;
      if (lastPhraseBar && local + len >= 12) {
        m = nearestInSet(m, chordPcs(key, c).slice(0, 2));
        len = Math.max(len, 16 - local);
      }
      const v = (strong ? 0.82 : 0.68) * (0.78 + 0.22 * level);
      this.push(out, info, local, Math.min(len, 16 - local) * 0.92, inst, m, v, 0.08, r);
    }
  }

  // ───────────────────────────── transitions & ending ─────────────────────────────

  private transitions(info: BarInfo, level: number, out: NoteEvent[]): void {
    if (!this.plan.spec.transitions) return;
    const sec = info.section.name;
    const next = info.nextSection?.name;
    const barDur = this.plan.barDur;
    if (info.isLastOfSection && next && (next === 'drop' || (next === 'chorus' && level >= 0.45)) && (sec === 'build' || sec === 'verse' || sec === 'bridge')) {
      if (sec === 'build') out.push({ t: this.barStart(info.bar), dur: barDur, inst: 'riser', midi: 0, vel: 0.75, pan: 0, x: barDur });
      else out.push({ t: this.barStart(info.bar + 1) - this.plan.beatDur * 1.5, dur: this.plan.beatDur * 1.5, inst: 'reverseCymbal', midi: 0, vel: 0.6, pan: 0, x: this.plan.beatDur * 1.5 });
    }
    if (info.inSection === 0 && (sec === 'drop' || (sec === 'chorus' && level >= 0.7)) && info.bar > 0) {
      out.push({ t: this.barStart(info.bar), dur: 2.5, inst: 'impact', midi: 0, vel: sec === 'drop' ? 0.85 : 0.6, pan: 0 });
    }
  }

  private ending(info: BarInfo, out: NoteEvent[]): void {
    const plan = this.plan;
    const spec = plan.spec;
    const key = plan.key;
    const t = this.barStart(info.bar);
    const ring = Math.max(0.8, plan.end - t - 0.15);
    const chord = plan.finalChord;
    const prevLevel = this.levelOf(info.bar - 1);
    const add = (inst: string, midi: number, vel: number, pan = 0, dur = ring) => out.push({ t, dur, inst, midi, vel, pan });
    const sustainInst = spec.chords === 'power' ? 'guitar' : spec.chords === 'chipArp' ? 'chipPulse2' : spec.chords === 'stabs' ? 'pad' : spec.chords === 'braams' ? 'strings' : spec.chordInst;
    const before = barInfo(plan, info.bar - 1);
    const lead = before ? this.voicings(before, spec.chordCenter, 4).at(-1) ?? null : null;
    const voices = voiceChord(key, chord, spec.chordCenter, lead, spec.chords === 'power' ? 3 : 4);
    for (const m of voices) add(sustainInst, m, 0.55 + 0.2 * prevLevel);
    if (spec.layer) for (const m of voiceChord(key, chord, spec.chordCenter + 5, null, 4)) add(spec.layer, m, 0.4);
    if (spec.bass !== 'none') add(spec.bassInst, rootIn(key, chord, spec.bassInst === 'subBass' ? 33 : 31) + (spec.bass === 'chip' ? 12 : 0), 0.75);
    if (spec.lead && (spec.leadStyle === 'piano' || spec.leadStyle === 'bells' || spec.leadStyle === 'strings')) {
      add(spec.lead, nearestInSet(spec.leadCenter, chordPcs(key, chord).slice(0, 1)), 0.6, 0.08);
    }
    if (spec.drums !== 'none' && prevLevel >= 0.4) {
      out.push({ t, dur: ring, inst: 'crash', midi: 0, vel: 0.75, pan: 0.2 });
      const kick = spec.drums === 'chip' ? 'chipKick' : spec.drums === 'cinematic' || spec.drums === 'trailer' || spec.drums === 'orchestral' ? 'taiko' : 'kick';
      out.push({ t, dur: 0.5, inst: kick, midi: 0, vel: 0.9, pan: 0 });
      if (spec.drums === 'orchestral' || spec.drums === 'cinematic') out.push({ t, dur: ring, inst: 'timpani', midi: rootIn(key, chord, 38), vel: 0.8, pan: 0 });
    }
    if (spec.transitions && prevLevel >= 0.6) out.push({ t, dur: 2.5, inst: 'impact', midi: 0, vel: 0.55, pan: 0 });
  }
}

function isLift(name: SectionName): boolean {
  return name === 'drop' || name === 'chorus' || name === 'build';
}
