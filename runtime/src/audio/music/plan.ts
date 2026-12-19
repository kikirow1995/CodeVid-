/**
 * Piece planning: turns MusicOptions into a deterministic plan — tempo, key, form, sections,
 * harmony per section and the ending. Pure (no Web Audio), so it is shared by live playback,
 * offline export, the analyser estimates and MusicTrack beat/section queries.
 */
import type { MusicGenre, MusicMood } from '../../api';
import { Prng, hash32, hashString } from '../rng';
import {
  DEFAULT_MOOD, ENDLESS_FORMS, FORMS, GENRE_SPECS, GENRES, MOODS, MOOD_SPECS, SECTION_LEVEL, SECTION_NAMES,
  type GenreSpec, type MoodSpec, type SectionName,
} from './genres';
import { isMinorMode, keyName, parseKey, parseRoman, type Chord, type Key } from './theory';

export interface MusicRequest {
  mood: MusicMood;
  genre: MusicGenre;
  bpm: number;
  key: Key;
  seed: number;
  /** Clock seconds where bar 0 starts. */
  start: number;
  /** Seconds of music including the ending; undefined = endless. */
  duration: number | undefined;
  structure: SectionName[] | null;
  barsPerSection: number | null;
}

export interface SectionPlan {
  name: SectionName;
  startBar: number;
  bars: number;
  /** Occurrence index of this section name (0 for the first chorus, 1 for the second…). */
  occurrence: number;
  /** Position in the section list. */
  index: number;
}

export interface Plan {
  req: MusicRequest;
  spec: GenreSpec;
  mood: MoodSpec;
  key: Key;
  keyLabel: string;
  beatDur: number;
  barDur: number;
  stepDur: number;
  sections: SectionPlan[];
  /** Bars before the final chord (endless: bars in one pass of the form). */
  contentBars: number;
  /** Bar index of the final chord, null when endless. */
  endBar: number | null;
  /** Clock time by which the piece is silent (Infinity when endless). */
  end: number;
  endless: boolean;
  /** Endless pieces repeat sections[loopFrom..] forever. */
  loopFrom: number;
  /** Harmony per section name (each chord lasts 1/harmonicRhythm bars). */
  harmony: Record<string, Chord[]>;
  cadence: Chord;
  finalChord: Chord;
}

const GENERIC_MAJOR = [['I', 'V', 'vi', 'IV'], ['I', 'IV', 'V', 'I'], ['vi', 'IV', 'I', 'V'], ['I', 'vi', 'IV', 'V']];
const GENERIC_MINOR = [['i', 'bVI', 'bIII', 'bVII'], ['i', 'iv', 'bVII', 'bIII'], ['i', 'bVII', 'bVI', 'bVII'], ['i', 'iv', 'v', 'i']];

function progIsMinor(prog: readonly string[]): boolean {
  return prog.some((s) => /^i(?![iv])/.test(s));
}

export function isMood(v: unknown): v is MusicMood {
  return typeof v === 'string' && (MOODS as readonly string[]).includes(v);
}
export function isGenre(v: unknown): v is MusicGenre {
  return typeof v === 'string' && (GENRES as readonly string[]).includes(v);
}

/** Resolve mood + genre defaults from each other (either may be missing). */
export function resolveMoodGenre(mood: MusicMood | undefined, genre: MusicGenre | undefined): { mood: MusicMood; genre: MusicGenre } {
  if (mood && genre) return { mood, genre };
  if (mood) return { mood, genre: MOOD_SPECS[mood].genre };
  if (genre) return { mood: GENRE_SPECS[genre].mood, genre };
  return { mood: DEFAULT_MOOD, genre: MOOD_SPECS[DEFAULT_MOOD].genre };
}

/** Default tempo: genre range, placed by the mood's energy. */
export function defaultBpm(mood: MusicMood, genre: MusicGenre, rng: Prng): number {
  const g = GENRE_SPECS[genre].bpm;
  const e = MOOD_SPECS[mood].energy;
  const centre = g[0] + (g[1] - g[0]) * e;
  const jitter = (g[1] - g[0]) * 0.12 * (rng.next() * 2 - 1);
  return Math.round(Math.min(g[1], Math.max(g[0], centre + jitter)));
}

export function chooseKey(mood: MusicMood, rng: Prng): Key {
  const ms = MOOD_SPECS[mood];
  return { tonic: rng.pick(ms.tonics), mode: rng.pick(ms.modes) };
}

export { parseKey, keyName };

function progressionsFor(spec: GenreSpec, mood: MoodSpec, key: Key): string[][] {
  const minor = isMinorMode(key.mode);
  if (spec.progressions) return minor ? spec.progressions.minor : spec.progressions.major;
  const fit = mood.progressions.filter((p) => progIsMinor(p) === minor);
  return fit.length ? fit : minor ? GENERIC_MINOR : GENERIC_MAJOR;
}

/** Add sevenths to plain triads for genres that want them. */
function colour(sym: string, spec: GenreSpec): string {
  if (!spec.sevenths) return sym;
  if (/[0-9]|°|ø|\+|sus/.test(sym)) return sym;
  const core = sym.replace(/^[b#]/, '');
  const upper = core[0] === core[0].toUpperCase();
  if (!upper) return sym + '7';
  // Major chords: maj7 on I and IV, dominant 7 on V, plain elsewhere (borrowed chords stay triads).
  if (/^(I|IV)$/.test(sym)) return sym + 'maj7';
  if (sym === 'V') return 'V7';
  return sym;
}

function allocateBars(total: number, names: SectionName[], unit: number): number[] {
  const n = names.length;
  if (n === 1) return [total];
  const base = Math.max(1, Math.floor(total / n / 2) * 2 || 1);
  const bars = names.map(() => base);
  let used = bars.reduce((a, b) => a + b, 0);
  // Over-allocated (tiny totals): trim from the front sections.
  for (let i = 0; used > total && i < n * 4; i++) {
    const j = i % n;
    if (bars[j] > 1) {
      bars[j]--;
      used--;
    }
  }
  const rank = (s: SectionName) =>
    s === 'drop' || s === 'chorus' ? 0 : s === 'verse' || s === 'build' ? 1 : s === 'bridge' || s === 'breakdown' ? 2 : 3;
  const order = names.map((s, i) => i).sort((a, b) => rank(names[a]) - rank(names[b]) || a - b);
  let remaining = total - used;
  const step = unit >= 2 ? 2 : 1;
  for (let guard = 0; remaining >= step && guard < 1000; guard++) {
    for (const i of order) {
      if (remaining < step) break;
      bars[i] += step;
      remaining -= step;
    }
  }
  if (remaining > 0) {
    const odd = names.lastIndexOf('outro') >= 0 ? names.lastIndexOf('outro') : names.indexOf('intro') >= 0 ? names.indexOf('intro') : n - 1;
    bars[odd] += remaining;
  }
  return bars;
}

function sectionsFromNames(names: SectionName[], bars: number[]): SectionPlan[] {
  const seen: Record<string, number> = {};
  const out: SectionPlan[] = [];
  let at = 0;
  names.forEach((name, index) => {
    const b = bars[index];
    if (b <= 0) return;
    const occurrence = seen[name] ?? 0;
    seen[name] = occurrence + 1;
    out.push({ name, startBar: at, bars: b, occurrence, index: out.length });
    at += b;
  });
  return out;
}

/** Minimum seconds the final chord rings before the piece ends. */
export const ENDING_TAIL = 2.2;

export function buildPlan(req: MusicRequest): Plan {
  const spec = GENRE_SPECS[req.genre];
  const mood = MOOD_SPECS[req.mood];
  const key = req.key;
  const beatDur = 60 / req.bpm;
  const barDur = beatDur * 4;
  const stepDur = beatDur / 4;
  const endless = req.duration === undefined || !Number.isFinite(req.duration);

  let names: SectionName[];
  let bars: number[];
  let contentBars: number;
  let loopFrom = 0;
  const unitOpt = req.barsPerSection && req.barsPerSection > 0 ? Math.round(req.barsPerSection) : null;

  if (endless) {
    const unit = unitOpt ?? 4;
    names = req.structure && req.structure.length ? req.structure.slice() : ENDLESS_FORMS[spec.form].slice();
    bars = names.map(() => unit);
    contentBars = bars.reduce((a, b) => a + b, 0);
    loopFrom = names.length > 1 && names[0] === 'intro' ? 1 : 0;
  } else {
    const dur = Math.max(0.5, req.duration as number);
    contentBars = Math.max(0, Math.floor((dur - ENDING_TAIL) / barDur + 1e-6));
    if (req.structure && req.structure.length) {
      names = req.structure.slice();
      if (contentBars < names.length) {
        // Not enough bars for every section: keep the ones that carry the arc.
        const keep = new Set<number>();
        const peak = names.findIndex((s) => s === 'drop' || s === 'chorus');
        if (peak >= 0) keep.add(peak);
        for (let i = 0; i < names.length && keep.size < Math.max(1, contentBars); i++) keep.add(i);
        names = names.filter((_, i) => keep.has(i));
      }
      const unit = unitOpt ?? 4;
      bars = names.length && contentBars > 0 ? allocateBars(contentBars, names, unit) : names.map(() => 0);
    } else if (contentBars > 0) {
      const unit = unitOpt ?? (contentBars >= 12 ? 4 : 2);
      const forms = FORMS[spec.form];
      let count = Math.max(1, Math.round(contentBars / unit));
      if (count > forms.length) {
        const core = forms[forms.length - 1].slice();
        const middle = core.filter((s) => s !== 'intro' && s !== 'outro');
        names = core.filter((s) => s !== 'outro');
        while (names.length < count - 1) names.push(middle[(names.length - 1) % middle.length]);
        if (core.includes('outro')) names.push('outro');
        count = names.length;
      } else {
        names = forms[count - 1].slice();
      }
      bars = allocateBars(contentBars, names, unit);
    } else {
      names = [];
      bars = [];
    }
  }

  const sections = sectionsFromNames(names, bars);
  const progs = progressionsFor(spec, mood, key);
  const harmony: Record<string, Chord[]> = {};
  for (const name of SECTION_NAMES) {
    const r = new Prng(hash32(req.seed, hashString(name)));
    let prog = progs[Math.floor(r.next() * progs.length)];
    // Verse and chorus should differ when the palette allows it.
    if (name === 'chorus' || name === 'drop') {
      const verse = harmony.verse;
      if (verse && progs.length > 1 && verse.map((c) => c.symbol).join() === prog.map((s) => colour(s, spec)).join()) {
        prog = progs[(progs.indexOf(prog) + 1) % progs.length];
      }
    }
    harmony[name] = prog.map((s) => parseRoman(colour(s, spec)));
  }

  const minor = isMinorMode(key.mode);
  const modalCadence = req.genre === 'synthwave' || req.genre === 'rock' || req.genre === 'trailer' || req.mood === 'epic' || req.mood === 'action';
  const plagal = req.genre === 'ambient' || req.mood === 'calm' || req.mood === 'dreamy';
  const cadenceSym = minor ? (modalCadence ? 'bVII' : plagal ? 'iv' : 'V') : plagal ? 'IV' : spec.sevenths ? 'V7' : 'V';
  const finalSym = minor ? (spec.sevenths ? 'i9' : 'i') : spec.sevenths ? 'Imaj9' : 'I';

  const durSec = endless ? Infinity : Math.max(0.5, req.duration as number);
  return {
    req,
    spec,
    mood,
    key,
    keyLabel: keyName(key),
    beatDur,
    barDur,
    stepDur,
    sections,
    contentBars,
    endBar: endless ? null : contentBars,
    end: req.start + durSec,
    endless,
    loopFrom,
    harmony,
    cadence: parseRoman(cadenceSym),
    finalChord: parseRoman(finalSym),
  };
}

export interface BarInfo {
  bar: number;
  section: SectionPlan;
  /** Bar index inside the section. */
  inSection: number;
  /** Pass through the endless loop (0 on the first). */
  pass: number;
  /** 0–1 position inside the section (for ramps). */
  progress: number;
  isLastOfSection: boolean;
  nextSection: SectionPlan | null;
  isFinal: boolean;
  isCadence: boolean;
}

const FINAL_SECTION: SectionPlan = { name: 'outro', startBar: 0, bars: 1, occurrence: 0, index: -1 };

/** Section/bar bookkeeping for absolute bar index `bar` (≥ 0). */
export function barInfo(plan: Plan, bar: number): BarInfo | null {
  if (bar < 0) return null;
  const secs = plan.sections;
  if (plan.endBar !== null && bar >= plan.endBar) {
    if (bar > plan.endBar) return null;
    const last = secs[secs.length - 1] ?? FINAL_SECTION;
    return { bar, section: { ...FINAL_SECTION, name: last.name === 'outro' ? 'outro' : last.name, startBar: bar }, inSection: 0, pass: 0, progress: 1, isLastOfSection: true, nextSection: null, isFinal: true, isCadence: false };
  }
  if (!secs.length) return null;
  let b = bar;
  let pass = 0;
  if (plan.endless && b >= plan.contentBars) {
    const loopStart = secs[plan.loopFrom].startBar;
    const loopLen = plan.contentBars - loopStart;
    const over = b - plan.contentBars;
    pass = 1 + Math.floor(over / loopLen);
    b = loopStart + (over % loopLen);
  }
  let idx = secs.length - 1;
  for (let i = 0; i < secs.length; i++) {
    if (b < secs[i].startBar + secs[i].bars) {
      idx = i;
      break;
    }
  }
  const section = secs[idx];
  const inSection = b - section.startBar;
  const isLastOfSection = inSection === section.bars - 1;
  let nextSection: SectionPlan | null = secs[idx + 1] ?? null;
  if (!nextSection && plan.endless) nextSection = secs[plan.loopFrom];
  const isCadence = plan.endBar !== null && bar === plan.endBar - 1;
  return {
    bar,
    section,
    inSection,
    pass,
    progress: section.bars > 1 ? inSection / (section.bars - 1) : 1,
    isLastOfSection,
    nextSection,
    isFinal: false,
    isCadence,
  };
}

/** Chords sounding in a bar: [chord, startBeat, lengthBeats][] */
export function chordsInBar(plan: Plan, info: BarInfo): { chord: Chord; beat: number; beats: number }[] {
  if (info.isFinal) return [{ chord: plan.finalChord, beat: 0, beats: 4 }];
  const prog = plan.harmony[info.section.name] ?? plan.harmony.verse;
  const hr = plan.spec.harmonicRhythm;
  const out: { chord: Chord; beat: number; beats: number }[] = [];
  if (hr === 0.5) {
    out.push({ chord: prog[Math.floor(info.inSection / 2) % prog.length], beat: 0, beats: 4 });
  } else if (hr === 2) {
    const i = info.inSection * 2;
    out.push({ chord: prog[i % prog.length], beat: 0, beats: 2 }, { chord: prog[(i + 1) % prog.length], beat: 2, beats: 2 });
  } else {
    out.push({ chord: prog[info.inSection % prog.length], beat: 0, beats: 4 });
  }
  if (info.isCadence) {
    // Land the cadence on the last chord slot of the bar.
    out[out.length - 1] = { ...out[out.length - 1], chord: plan.cadence };
  }
  return out;
}

/** 0–1 arrangement density for a bar from its section and the live intensity value. */
export function effectiveLevel(plan: Plan, info: BarInfo, intensity: number): number {
  const [a, b] = SECTION_LEVEL[info.section.name] ?? [0.5, 0.5];
  const base = a + (b - a) * info.progress;
  const energy = (plan.mood.energy - 0.5) * 0.12;
  return Math.max(0, Math.min(1, base + (intensity - 0.6) * 0.75 + energy));
}
