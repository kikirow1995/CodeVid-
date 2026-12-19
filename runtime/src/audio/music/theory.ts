/** Music theory primitives: keys, modes, roman-numeral chords, voice leading. Pure functions. */

export type ModeName = 'major' | 'minor' | 'dorian' | 'phrygian' | 'lydian' | 'mixolydian' | 'locrian' | 'harmonicMinor';

export const MODE_STEPS: Record<ModeName, readonly number[]> = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
  lydian: [0, 2, 4, 6, 7, 9, 11],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  locrian: [0, 1, 3, 5, 6, 8, 10],
  harmonicMinor: [0, 2, 3, 5, 7, 8, 11],
};

export const NOTE_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'] as const;

const LETTER_PC: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

export function isMinorMode(m: ModeName): boolean {
  return m === 'minor' || m === 'dorian' || m === 'phrygian' || m === 'locrian' || m === 'harmonicMinor';
}

export interface Key {
  /** Pitch class 0–11. */
  tonic: number;
  mode: ModeName;
}

const MODE_WORDS: [RegExp, ModeName][] = [
  [/^(harmonic|harm)/, 'harmonicMinor'],
  [/^dor/, 'dorian'],
  [/^phr/, 'phrygian'],
  [/^lyd/, 'lydian'],
  [/^mix/, 'mixolydian'],
  [/^loc/, 'locrian'],
  [/^aeo/, 'minor'],
  [/^ion/, 'major'],
  [/^(min|minor|moll)$/, 'minor'],
  [/^(maj|major|dur)$/, 'major'],
];

/** Parse 'C', 'Am', 'F#m', 'Bb', 'C minor', 'D dorian', 'Ebmaj'. Returns null if unparseable. */
export function parseKey(input: unknown): Key | null {
  if (typeof input !== 'string') return null;
  const m = /^\s*([A-Ga-g])\s*([#♯b♭]?)\s*(.*?)\s*$/.exec(input);
  if (!m) return null;
  const letter = m[1].toUpperCase();
  let pc = LETTER_PC[letter];
  if (m[2] === '#' || m[2] === '♯') pc += 1;
  else if (m[2] === 'b' || m[2] === '♭') pc -= 1;
  pc = ((pc % 12) + 12) % 12;
  const rest = m[3];
  let mode: ModeName = 'major';
  if (rest === '') mode = 'major';
  else if (rest === 'm' || rest === '-' || rest === 'mi') mode = 'minor';
  else if (rest === 'M') mode = 'major';
  else {
    const word = rest.toLowerCase().replace(/[^a-z]/g, '');
    let found: ModeName | null = null;
    for (const [re, md] of MODE_WORDS) if (re.test(word)) { found = md; break; }
    if (!found && /^m(in)?/.test(word) && !/^maj/.test(word)) found = 'minor';
    if (!found) return null;
    mode = found;
  }
  return { tonic: pc, mode };
}

export function keyName(k: Key): string {
  const n = NOTE_NAMES[k.tonic];
  switch (k.mode) {
    case 'major': return n;
    case 'minor': return n + 'm';
    case 'harmonicMinor': return n + ' harmonic minor';
    default: return `${n} ${k.mode}`;
  }
}

export interface Chord {
  /** Root as semitones above the key tonic (0–11). */
  root: number;
  /** Chord tones as semitones above the root (sorted, may exceed 12 for extensions). */
  tones: number[];
  minor: boolean;
  symbol: string;
}

const DEGREE: Record<string, number> = { I: 0, II: 2, III: 4, IV: 5, V: 7, VI: 9, VII: 11 };

/**
 * Parse a roman numeral relative to the key tonic using MAJOR-scale degrees:
 * 'I' 'ii' 'bVI' 'bVII7' 'V7' 'ii7' 'IVmaj7' 'vii°' 'iiø7' 'Isus4' 'I6' 'ii9' 'Imaj9' 'V/V'(not supported → V).
 */
export function parseRoman(sym: string): Chord {
  const m = /^(b|#)?(VII|VI|V|IV|III|II|I|vii|vi|v|iv|iii|ii|i)(°|o|ø|\+)?(.*)$/.exec(sym.trim());
  if (!m) return { root: 0, tones: [0, 4, 7], minor: false, symbol: sym };
  let root = DEGREE[m[2].toUpperCase()];
  if (m[1] === 'b') root -= 1;
  else if (m[1] === '#') root += 1;
  root = ((root % 12) + 12) % 12;
  const upper = m[2] === m[2].toUpperCase();
  const mark = m[3] ?? '';
  const suffix = (m[4] ?? '').split('/')[0];
  let third = upper ? 4 : 3;
  let fifth = 7;
  let seventh: number | null = null;
  const ext: number[] = [];
  if (mark === '°' || mark === 'o') { third = 3; fifth = 6; }
  else if (mark === 'ø') { third = 3; fifth = 6; seventh = 10; }
  else if (mark === '+') { third = 4; fifth = 8; }
  if (/^(maj7|M7|Δ7?)/.test(suffix)) seventh = 11;
  else if (/^maj9/.test(suffix)) { seventh = 11; ext.push(14); }
  else if (/^m?7b5/.test(suffix)) { third = 3; fifth = 6; seventh = 10; }
  else if (/^9/.test(suffix)) { seventh = (mark === '°' || mark === 'o') ? 9 : 10; ext.push(14); }
  else if (/^7/.test(suffix)) seventh = (mark === '°' || mark === 'o') ? 9 : 10;
  else if (/^6/.test(suffix)) ext.push(9);
  if (/add9/.test(suffix)) ext.push(14);
  if (/sus2/.test(suffix)) third = 2;
  else if (/sus4?/.test(suffix)) third = 5;
  if (/11/.test(suffix)) ext.push(17);
  const tones = [0, third, fifth];
  if (seventh !== null) tones.push(seventh);
  for (const e of ext) if (!tones.includes(e)) tones.push(e);
  tones.sort((a, b) => a - b);
  return { root, tones, minor: third === 3, symbol: sym };
}

/** Pitch classes (relative to C) of a chord in a key. */
export function chordPcs(key: Key, ch: Chord): number[] {
  return ch.tones.map((t) => (key.tonic + ch.root + t) % 12);
}

export function scalePcs(key: Key): number[] {
  return MODE_STEPS[key.mode].map((s) => (key.tonic + s) % 12);
}

/**
 * Scale adapted to the current chord: chord tones replace scale tones a semitone away, so
 * passing notes never clash with borrowed chords (e.g. Bb over C major).
 */
export function chordScale(key: Key, ch: Chord): number[] {
  const chord = chordPcs(key, ch);
  const out = new Set<number>(chord);
  for (const pc of scalePcs(key)) {
    let clash = false;
    for (const c of chord) {
      const d = Math.abs(pc - c) % 12;
      if ((d === 1 || d === 11) && !chord.includes(pc)) clash = true;
    }
    if (!clash) out.add(pc);
  }
  return [...out].sort((a, b) => a - b);
}

/** Nearest MIDI note with pitch class in `pcs` to `target`. */
export function nearestInSet(target: number, pcs: readonly number[]): number {
  let best = Math.round(target);
  let bestD = Infinity;
  const base = Math.round(target);
  for (let d = 0; d <= 12; d++) {
    for (const cand of [base - d, base + d]) {
      if (pcs.includes(((cand % 12) + 12) % 12)) {
        const dist = Math.abs(cand - target);
        if (dist < bestD) {
          bestD = dist;
          best = cand;
        }
      }
    }
    if (bestD < Infinity) break;
  }
  return best;
}

/** Step `steps` scale degrees from `midi` within `pcs` (midi should be in the set). */
export function stepInSet(midi: number, steps: number, pcs: readonly number[]): number {
  let n = midi;
  const dir = steps >= 0 ? 1 : -1;
  let left = Math.abs(steps);
  let guard = 0;
  while (left > 0 && guard++ < 64) {
    n += dir;
    if (pcs.includes(((n % 12) + 12) % 12)) left--;
  }
  return n;
}

/**
 * Voice a chord near `center` (MIDI) with minimal movement from the previous voicing.
 * `size` = number of voices (3–5); extensions are dropped first when size is small.
 */
export function voiceChord(
  key: Key,
  ch: Chord,
  center: number,
  prev: readonly number[] | null,
  size = 4,
): number[] {
  const rootPc = (key.tonic + ch.root) % 12;
  let tones = ch.tones.slice();
  // Keep root, third, seventh, then fifth, then extensions.
  const priority = (t: number) => (t === 0 ? 0 : t === 3 || t === 4 || t === 2 || t === 5 ? 1 : t === 10 || t === 11 || t === 9 ? 2 : t === 7 || t === 6 || t === 8 ? 3 : 4);
  tones.sort((a, b) => priority(a) - priority(b));
  tones = tones.slice(0, Math.max(3, Math.min(size, tones.length)));
  while (tones.length < size) tones.push(tones.length === 3 ? 12 : tones[tones.length % 3] + 12);
  const pcs = tones.map((t) => (rootPc + t) % 12);
  const candidates: number[][] = [];
  // All inversions within ±1 octave around center.
  for (let inv = 0; inv < pcs.length; inv++) {
    for (const octShift of [-12, 0, 12]) {
      const notes: number[] = [];
      let base = center - 6 + octShift;
      // Start pitch: the inv-th tone at or above base.
      const startPc = pcs[inv];
      let n = base + ((startPc - (base % 12) + 24) % 12);
      notes.push(n);
      for (let i = 1; i < pcs.length; i++) {
        const pc = pcs[(inv + i) % pcs.length];
        let next = n + ((pc - (n % 12) + 24) % 12);
        if (next === n) next += 12;
        notes.push(next);
        n = next;
      }
      candidates.push(notes);
    }
  }
  let best = candidates[0];
  let bestScore = Infinity;
  for (const c of candidates) {
    const mean = c.reduce((a, b) => a + b, 0) / c.length;
    let score = Math.abs(mean - center) * 0.6;
    const span = c[c.length - 1] - c[0];
    if (span > 19) score += (span - 19) * 2;
    if (c[0] < 50) score += (50 - c[0]) * 1.5; // muddy low clusters
    if (prev && prev.length) {
      const p = prev.slice().sort((a, b) => a - b);
      for (let i = 0; i < c.length; i++) score += Math.abs(c[i] - p[Math.min(i, p.length - 1)]) * 0.5;
    }
    if (score < bestScore) {
      bestScore = score;
      best = c;
    }
  }
  return best;
}

/** MIDI of the chord root placed in [low, low + 12). */
export function rootIn(key: Key, ch: Chord, low: number): number {
  const pc = (key.tonic + ch.root) % 12;
  return low + ((pc - (low % 12) + 24) % 12);
}
