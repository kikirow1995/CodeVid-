/**
 * Data tables for the generative composer: what each mood implies (mode, harmony, energy) and
 * how each genre is arranged (instruments, groove, form, production).
 */
import type { MusicGenre, MusicMood } from '../../api';
import { dbToGain } from '../util';
import type { ModeName } from './theory';

export type SectionName = 'intro' | 'verse' | 'build' | 'drop' | 'chorus' | 'bridge' | 'breakdown' | 'outro';
export const SECTION_NAMES: readonly SectionName[] = ['intro', 'verse', 'build', 'drop', 'chorus', 'bridge', 'breakdown', 'outro'];

/** Base arrangement density of each section (0–1). Builds ramp up, outros ramp down. */
export const SECTION_LEVEL: Record<SectionName, [number, number]> = {
  intro: [0.22, 0.3],
  verse: [0.48, 0.55],
  build: [0.58, 0.86],
  drop: [1, 1],
  chorus: [0.86, 0.9],
  bridge: [0.45, 0.5],
  breakdown: [0.28, 0.32],
  outro: [0.34, 0.2],
};

export const MOODS: readonly MusicMood[] = [
  'epic', 'happy', 'sad', 'tense', 'calm', 'mysterious', 'romantic', 'heroic', 'playful', 'dark', 'uplifting', 'dreamy', 'action', 'spooky',
];
export const GENRES: readonly MusicGenre[] = [
  'cinematic', 'orchestral', 'electronic', 'synthwave', 'lofi', 'chiptune', 'ambient', 'rock', 'hiphop', 'house', 'piano', 'trailer', 'funk', 'jazz',
];

export interface MoodSpec {
  modes: ModeName[];
  bpm: [number, number];
  genre: MusicGenre;
  /** 0 (still) … 1 (driving): picks tempo inside a genre's range and biases density. */
  energy: number;
  progressions: string[][];
  /** Preferred tonics (pitch classes) — keeps registers comfortable for the mood. */
  tonics: number[];
}

export const MOOD_SPECS: Record<MusicMood, MoodSpec> = {
  epic: {
    modes: ['minor', 'minor', 'harmonicMinor'], bpm: [84, 100], genre: 'cinematic', energy: 0.75, tonics: [2, 9, 0, 4],
    progressions: [['i', 'bVI', 'bIII', 'bVII'], ['i', 'bVII', 'bVI', 'bVII'], ['i', 'bVI', 'iv', 'bVII'], ['bVI', 'bVII', 'i', 'i'], ['i', 'iv', 'bVI', 'V']],
  },
  happy: {
    modes: ['major', 'major', 'mixolydian'], bpm: [112, 128], genre: 'electronic', energy: 0.7, tonics: [0, 7, 2, 9, 5],
    progressions: [['I', 'V', 'vi', 'IV'], ['I', 'vi', 'IV', 'V'], ['IV', 'I', 'V', 'vi'], ['I', 'IV', 'vi', 'V'], ['I', 'iii', 'IV', 'V']],
  },
  sad: {
    modes: ['minor'], bpm: [64, 78], genre: 'piano', energy: 0.15, tonics: [9, 4, 2, 7],
    progressions: [['i', 'bVI', 'bIII', 'bVII'], ['i', 'iv', 'bVII', 'bIII'], ['i', 'v', 'bVI', 'iv'], ['bVI', 'bIII', 'bVII', 'i'], ['i', 'bVI', 'iv', 'V']],
  },
  tense: {
    modes: ['minor', 'phrygian', 'harmonicMinor'], bpm: [96, 124], genre: 'cinematic', energy: 0.65, tonics: [4, 2, 9, 11],
    progressions: [['i', 'i', 'bII', 'i'], ['i', 'bVI', 'i', 'V'], ['i', 'iv', 'bII', 'V'], ['i', 'i', 'bVI', 'bVII'], ['i', 'ii°', 'V', 'i']],
  },
  calm: {
    modes: ['major', 'lydian'], bpm: [66, 84], genre: 'ambient', energy: 0.15, tonics: [0, 5, 7, 2],
    progressions: [['I', 'iii', 'IV', 'I'], ['Imaj7', 'IVmaj7', 'Imaj7', 'IVmaj7'], ['I', 'V', 'vi', 'IV'], ['IV', 'I', 'V', 'I'], ['Iadd9', 'vi7', 'IVmaj7', 'V']],
  },
  mysterious: {
    modes: ['dorian', 'minor', 'phrygian'], bpm: [76, 96], genre: 'cinematic', energy: 0.35, tonics: [2, 9, 4, 11],
    progressions: [['i', 'bVII', 'bVI', 'bVII'], ['i', 'IV', 'i', 'IV'], ['i', 'bIII', 'IV', 'i'], ['i', 'bII', 'i', 'bVII'], ['i7', 'v7', 'bVImaj7', 'IV']],
  },
  romantic: {
    modes: ['major'], bpm: [68, 86], genre: 'piano', energy: 0.25, tonics: [5, 0, 7, 3],
    progressions: [['Imaj7', 'vi7', 'ii7', 'V7'], ['I', 'iii', 'vi', 'IV'], ['IV', 'V', 'iii', 'vi'], ['I', 'V', 'vi', 'iii'], ['Imaj7', 'IVmaj7', 'iii7', 'vi7']],
  },
  heroic: {
    modes: ['major', 'mixolydian'], bpm: [96, 116], genre: 'orchestral', energy: 0.75, tonics: [2, 0, 7, 10],
    progressions: [['I', 'V', 'vi', 'IV'], ['I', 'bVII', 'IV', 'I'], ['I', 'IV', 'V', 'I'], ['vi', 'IV', 'I', 'V'], ['I', 'bVI', 'bVII', 'I']],
  },
  playful: {
    modes: ['major'], bpm: [112, 132], genre: 'orchestral', energy: 0.6, tonics: [0, 7, 5, 2],
    progressions: [['I', 'IV', 'V', 'I'], ['I', 'vi', 'ii', 'V'], ['I', 'V', 'I', 'IV'], ['I', 'IV', 'I', 'V']],
  },
  dark: {
    modes: ['minor', 'phrygian'], bpm: [68, 88], genre: 'cinematic', energy: 0.4, tonics: [4, 2, 1, 11],
    progressions: [['i', 'bII', 'bVI', 'v'], ['i', 'bVI', 'iv', 'v'], ['i', 'i', 'bvi', 'bII'], ['i', 'iv', 'i', 'bII']],
  },
  uplifting: {
    modes: ['major'], bpm: [110, 126], genre: 'cinematic', energy: 0.65, tonics: [0, 2, 7, 9, 5],
    progressions: [['vi', 'IV', 'I', 'V'], ['I', 'V', 'vi', 'IV'], ['IV', 'V', 'vi', 'I'], ['IV', 'I', 'V', 'vi']],
  },
  dreamy: {
    modes: ['lydian', 'major'], bpm: [68, 88], genre: 'ambient', energy: 0.2, tonics: [5, 0, 3, 8],
    progressions: [['Imaj7', 'II', 'Imaj7', 'II'], ['Imaj7', 'IVmaj7', 'vi7', 'V'], ['IVmaj7', 'Imaj7', 'IVmaj7', 'V'], ['Imaj9', 'iii7', 'vi7', 'IVmaj7']],
  },
  action: {
    modes: ['minor'], bpm: [128, 148], genre: 'trailer', energy: 1, tonics: [4, 2, 9, 0],
    progressions: [['i', 'bVI', 'bVII', 'i'], ['i', 'bVII', 'bVI', 'V'], ['i', 'i', 'bVI', 'bVII'], ['i', 'iv', 'bVI', 'bVII']],
  },
  spooky: {
    modes: ['harmonicMinor', 'minor', 'phrygian'], bpm: [66, 86], genre: 'cinematic', energy: 0.3, tonics: [11, 4, 1, 6],
    progressions: [['i', 'bII', 'i', 'vii°'], ['i', 'bVI', 'ii°', 'V'], ['i', 'iv', 'i', 'bII'], ['i', '#iv°', 'i', 'bII']],
  },
};

export type DrumStyle =
  | 'none' | 'electronic' | 'house' | 'synthwave' | 'lofi' | 'boombap' | 'rock' | 'funk' | 'jazz' | 'chip' | 'cinematic' | 'trailer' | 'orchestral';
export type ChordStyle = 'pad' | 'strings' | 'stabs' | 'comp' | 'chipArp' | 'power' | 'pianoHands' | 'braams' | 'organ';
export type BassStyle = 'none' | 'sustain' | 'pulse8' | 'offbeat' | 'boombap' | 'funk' | 'walking' | 'chip' | 'sub' | 'rock' | 'ostinato';
export type LeadStyle = 'synth' | 'piano' | 'bells' | 'chip' | 'strings' | 'guitar' | 'sax' | 'brass';
export type FormName = 'edm' | 'song' | 'ambient' | 'trailer';
export type KitName = 'electronic' | 'house' | 'synthwave' | 'lofi' | 'boombap' | 'rock' | 'funk' | 'jazz' | 'chip' | 'orchestral';

export interface GenreSpec {
  bpm: [number, number];
  /** 0 straight … 1 triplet swing. */
  swing: number;
  swingUnit: 8 | 16;
  form: FormName;
  drums: DrumStyle;
  kit: KitName;
  chords: ChordStyle;
  chordInst: string;
  /** Optional second sustained layer under the chords (pads/strings), enters with density. */
  layer: string | null;
  bass: BassStyle;
  bassInst: string;
  lead: string | null;
  leadStyle: LeadStyle;
  /** Melody register centre (MIDI). */
  leadCenter: number;
  arp: string | null;
  /** Chords per bar: 0.5 = one chord every two bars. */
  harmonicRhythm: 0.5 | 1 | 2;
  /** Sidechain-style pumping of pads/bass on every beat. */
  pump: boolean;
  /** Tempo-synced ping-pong delay on lead/arp. */
  delay: boolean;
  lofi: boolean;
  /** Timing humanization (seconds, ±). */
  humanize: number;
  /** Reverb send multiplier. */
  reverb: number;
  chordCenter: number;
  /** Seventh chords by default. */
  sevenths: boolean;
  /** Risers / impacts / crashes at section changes. */
  transitions: boolean;
  /** Genre-specific harmony (overrides mood progressions). */
  progressions?: { major: string[][]; minor: string[][] };
  /** Mood used when only the genre is given. */
  mood: MusicMood;
  /**
   * Mix template: stem trims in dB by instrument group, measured with the audio lab
   * (`node runtime/src/audio/dev/lab.mjs stems`) so drums, bass, harmony and melody balance the
   * same way in every genre.
   */
  mix?: Partial<Record<'drums' | 'bass' | 'chords' | 'lead' | 'fx', number>>;
  /** Overall trim (dB) so every genre lands near the same loudness (≈ −17 LUFS before the master). */
  trim?: number;
}

/** Linear gain for one instrument group of a genre (stem trim + genre trim). */
export function stemGain(spec: GenreSpec, group: string): number {
  return dbToGain((spec.mix?.[group as keyof NonNullable<GenreSpec['mix']>] ?? 0) + (spec.trim ?? 0));
}

export const GENRE_SPECS: Record<MusicGenre, GenreSpec> = {
  cinematic: {
    bpm: [80, 110], swing: 0, swingUnit: 16, form: 'song', drums: 'cinematic', kit: 'orchestral',
    chords: 'strings', chordInst: 'strings', layer: 'pad', bass: 'ostinato', bassInst: 'lowStrings',
    lead: 'piano', leadStyle: 'piano', leadCenter: 74, arp: 'pianoArp', harmonicRhythm: 1, pump: false, delay: false,
    lofi: false, humanize: 0.008, reverb: 1.25, chordCenter: 62, sevenths: false, transitions: true, mood: 'epic', mix: { drums: -1 },
  },
  orchestral: {
    bpm: [90, 120], swing: 0, swingUnit: 16, form: 'song', drums: 'orchestral', kit: 'orchestral',
    chords: 'strings', chordInst: 'strings', layer: 'brass', bass: 'ostinato', bassInst: 'lowStrings',
    lead: 'brass', leadStyle: 'brass', leadCenter: 70, arp: 'pizz', harmonicRhythm: 1, pump: false, delay: false,
    lofi: false, humanize: 0.01, reverb: 1.3, chordCenter: 64, sevenths: false, transitions: true, mood: 'heroic', mix: { drums: -2 }, trim: 1,
  },
  electronic: {
    bpm: [118, 128], swing: 0, swingUnit: 16, form: 'edm', drums: 'electronic', kit: 'electronic',
    chords: 'pad', chordInst: 'pad', layer: null, bass: 'offbeat', bassInst: 'synthBass',
    lead: 'lead', leadStyle: 'synth', leadCenter: 74, arp: 'pluck', harmonicRhythm: 1, pump: true, delay: true,
    lofi: false, humanize: 0, reverb: 1, chordCenter: 63, sevenths: false, transitions: true, mood: 'uplifting', mix: { bass: 1.5, lead: 2 }, trim: -1.3,
  },
  synthwave: {
    bpm: [96, 116], swing: 0, swingUnit: 16, form: 'edm', drums: 'synthwave', kit: 'synthwave',
    chords: 'pad', chordInst: 'warmPad', layer: null, bass: 'pulse8', bassInst: 'synthBass',
    lead: 'lead', leadStyle: 'synth', leadCenter: 72, arp: 'arpSynth', harmonicRhythm: 1, pump: false, delay: true,
    lofi: false, humanize: 0, reverb: 1.2, chordCenter: 62, sevenths: false, transitions: true, mood: 'epic', mix: { drums: -3.5, bass: 2.5, chords: 2, lead: 3 }, trim: -1.4,
    progressions: {
      major: [['vi', 'IV', 'I', 'V'], ['I', 'V', 'vi', 'IV'], ['IV', 'V', 'iii', 'vi']],
      minor: [['i', 'bVI', 'bIII', 'bVII'], ['i', 'bVII', 'bVI', 'bVII'], ['bVI', 'bVII', 'i', 'i'], ['i', 'iv', 'bVI', 'bVII']],
    },
  },
  lofi: {
    bpm: [72, 88], swing: 0.55, swingUnit: 16, form: 'song', drums: 'lofi', kit: 'lofi',
    chords: 'comp', chordInst: 'epiano', layer: null, bass: 'boombap', bassInst: 'softBass',
    lead: 'bell', leadStyle: 'bells', leadCenter: 76, arp: null, harmonicRhythm: 1, pump: false, delay: false,
    lofi: true, humanize: 0.012, reverb: 0.9, chordCenter: 62, sevenths: true, transitions: false, mood: 'romantic', mix: { drums: 1, bass: -3.5, lead: 3.5 },
    progressions: {
      major: [['IVmaj7', 'iii7', 'vi7', 'Imaj7'], ['ii9', 'V9', 'Imaj9', 'vi9'], ['Imaj7', 'vi7', 'ii7', 'V7'], ['IVmaj7', 'V', 'iii7', 'vi7']],
      minor: [['i9', 'iv9', 'bVIImaj7', 'bIIImaj7'], ['i7', 'bVImaj7', 'bIIImaj7', 'bVII'], ['iv9', 'i9', 'iv9', 'v7']],
    },
  },
  chiptune: {
    bpm: [120, 150], swing: 0, swingUnit: 16, form: 'song', drums: 'chip', kit: 'chip',
    chords: 'chipArp', chordInst: 'chipPulse2', layer: null, bass: 'chip', bassInst: 'chipTri',
    lead: 'chipPulse', leadStyle: 'chip', leadCenter: 76, arp: null, harmonicRhythm: 1, pump: false, delay: false,
    lofi: false, humanize: 0, reverb: 0.35, chordCenter: 66, sevenths: false, transitions: false, mood: 'happy', mix: { drums: 2.5, bass: -2.5, chords: 2, lead: 2 }, trim: -1.2,
  },
  ambient: {
    bpm: [64, 84], swing: 0, swingUnit: 16, form: 'ambient', drums: 'none', kit: 'electronic',
    chords: 'pad', chordInst: 'airPad', layer: 'strings', bass: 'sustain', bassInst: 'subBass',
    lead: 'bell', leadStyle: 'bells', leadCenter: 79, arp: 'bellArp', harmonicRhythm: 0.5, pump: false, delay: true,
    lofi: false, humanize: 0.01, reverb: 1.6, chordCenter: 64, sevenths: true, transitions: false, mood: 'calm', mix: { bass: -2.5, lead: 2 }, trim: 2.8,
  },
  rock: {
    bpm: [110, 140], swing: 0, swingUnit: 16, form: 'song', drums: 'rock', kit: 'rock',
    chords: 'power', chordInst: 'guitar', layer: null, bass: 'rock', bassInst: 'pickBass',
    lead: 'leadGuitar', leadStyle: 'guitar', leadCenter: 71, arp: null, harmonicRhythm: 1, pump: false, delay: false,
    lofi: false, humanize: 0.006, reverb: 0.7, chordCenter: 52, sevenths: false, transitions: true, mood: 'action', trim: -1.7,
    progressions: {
      major: [['I', 'bVII', 'IV', 'I'], ['I', 'V', 'vi', 'IV'], ['I', 'IV', 'V', 'IV']],
      minor: [['i', 'bVI', 'bVII', 'i'], ['i', 'bVII', 'bVI', 'bVII'], ['i', 'iv', 'bVI', 'V']],
    },
  },
  hiphop: {
    bpm: [84, 96], swing: 0.45, swingUnit: 16, form: 'song', drums: 'boombap', kit: 'boombap',
    chords: 'comp', chordInst: 'epiano', layer: 'strings', bass: 'boombap', bassInst: 'subBass',
    lead: 'bell', leadStyle: 'bells', leadCenter: 77, arp: null, harmonicRhythm: 1, pump: false, delay: false,
    lofi: true, humanize: 0.01, reverb: 0.8, chordCenter: 61, sevenths: true, transitions: false, mood: 'mysterious', mix: { lead: 4.5 }, trim: -2.7,
    progressions: {
      major: [['Imaj7', 'vi7', 'ii7', 'V7'], ['IVmaj7', 'iii7', 'ii7', 'Imaj7']],
      minor: [['i7', 'iv7', 'bVIImaj7', 'bVImaj7'], ['i9', 'bVImaj7', 'iv7', 'v7'], ['i7', 'i7', 'iv7', 'bVII']],
    },
  },
  house: {
    bpm: [120, 126], swing: 0.15, swingUnit: 16, form: 'edm', drums: 'house', kit: 'house',
    chords: 'stabs', chordInst: 'housePiano', layer: 'pad', bass: 'offbeat', bassInst: 'synthBass',
    lead: 'pluck', leadStyle: 'synth', leadCenter: 76, arp: null, harmonicRhythm: 1, pump: true, delay: true,
    lofi: false, humanize: 0, reverb: 0.9, chordCenter: 64, sevenths: true, transitions: true, mood: 'happy', mix: { bass: 3.5, chords: -2.5 }, trim: -2.1,
    progressions: {
      major: [['vi7', 'IVmaj7', 'Imaj7', 'V'], ['IVmaj7', 'V', 'iii7', 'vi7'], ['ii7', 'V7', 'Imaj7', 'vi7']],
      minor: [['i7', 'bVII', 'bVImaj7', 'bVII'], ['i9', 'iv9', 'i9', 'iv9'], ['i7', 'bIIImaj7', 'bVII', 'iv7']],
    },
  },
  piano: {
    bpm: [64, 92], swing: 0, swingUnit: 16, form: 'song', drums: 'none', kit: 'electronic',
    chords: 'pianoHands', chordInst: 'piano', layer: 'strings', bass: 'none', bassInst: 'piano',
    lead: 'piano', leadStyle: 'piano', leadCenter: 74, arp: null, harmonicRhythm: 1, pump: false, delay: false,
    lofi: false, humanize: 0.012, reverb: 1.1, chordCenter: 60, sevenths: false, transitions: false, mood: 'romantic', trim: 4.5,
  },
  trailer: {
    bpm: [84, 112], swing: 0, swingUnit: 16, form: 'trailer', drums: 'trailer', kit: 'orchestral',
    chords: 'braams', chordInst: 'braam', layer: 'strings', bass: 'sub', bassInst: 'subBass',
    lead: 'strings', leadStyle: 'strings', leadCenter: 76, arp: 'stringOstinato', harmonicRhythm: 0.5, pump: false, delay: false,
    lofi: false, humanize: 0, reverb: 1.4, chordCenter: 50, sevenths: false, transitions: true, mood: 'epic', trim: -1.6,
    progressions: {
      major: [['I', 'bVI', 'bVII', 'I'], ['I', 'V', 'vi', 'IV']],
      minor: [['i', 'bVI', 'i', 'bVI'], ['i', 'bII', 'i', 'bVI'], ['i', 'i', 'bVI', 'bVII'], ['i', 'bVI', 'bIII', 'bVII']],
    },
  },
  funk: {
    bpm: [96, 112], swing: 0.12, swingUnit: 16, form: 'song', drums: 'funk', kit: 'funk',
    chords: 'comp', chordInst: 'clav', layer: 'organ', bass: 'funk', bassInst: 'funkBass',
    lead: 'brassLead', leadStyle: 'brass', leadCenter: 72, arp: null, harmonicRhythm: 1, pump: false, delay: false,
    lofi: false, humanize: 0.005, reverb: 0.6, chordCenter: 64, sevenths: true, transitions: true, mood: 'happy',
    progressions: {
      major: [['I7', 'I7', 'IV7', 'I7'], ['I9', 'IV9', 'I9', 'V7'], ['I7', 'bVII', 'IV', 'I7']],
      minor: [['i7', 'IV7', 'i7', 'IV7'], ['i9', 'i9', 'IV9', 'IV9'], ['i7', 'bVII', 'bVI', 'V7']],
    },
  },
  jazz: {
    bpm: [96, 132], swing: 0.65, swingUnit: 8, form: 'song', drums: 'jazz', kit: 'jazz',
    chords: 'comp', chordInst: 'epiano', layer: null, bass: 'walking', bassInst: 'upright',
    lead: 'sax', leadStyle: 'sax', leadCenter: 68, arp: null, harmonicRhythm: 1, pump: false, delay: false,
    lofi: false, humanize: 0.012, reverb: 0.8, chordCenter: 62, sevenths: true, transitions: false, mood: 'romantic', mix: { drums: 5, bass: -2.5, chords: 2, lead: -2.5 }, trim: 2.6,
    progressions: {
      major: [['ii7', 'V7', 'Imaj7', 'vi7'], ['Imaj7', 'vi7', 'ii7', 'V7'], ['iii7', 'VI7', 'ii7', 'V7'], ['Imaj7', 'IV7', 'iii7', 'VI7']],
      minor: [['iiø7', 'V7', 'i7', 'i7'], ['i7', 'iv7', 'bVII7', 'bIIImaj7'], ['i7', 'bVI7', 'iiø7', 'V7']],
    },
  },
};

/** Mood a genre-less request maps to, and a fallback when nothing is given. */
export const DEFAULT_MOOD: MusicMood = 'uplifting';

/** Short forms by section count (keep the arc: peak around two thirds in). */
export const FORMS: Record<FormName, SectionName[][]> = {
  edm: [
    ['drop'],
    ['build', 'drop'],
    ['intro', 'build', 'drop'],
    ['intro', 'build', 'drop', 'outro'],
    ['intro', 'verse', 'build', 'drop', 'outro'],
    ['intro', 'verse', 'build', 'drop', 'breakdown', 'drop'],
    ['intro', 'verse', 'build', 'drop', 'breakdown', 'build', 'drop'],
    ['intro', 'verse', 'build', 'drop', 'breakdown', 'build', 'drop', 'outro'],
  ],
  song: [
    ['chorus'],
    ['verse', 'chorus'],
    ['intro', 'verse', 'chorus'],
    ['intro', 'verse', 'chorus', 'outro'],
    ['intro', 'verse', 'chorus', 'verse', 'chorus'],
    ['intro', 'verse', 'chorus', 'verse', 'chorus', 'outro'],
    ['intro', 'verse', 'chorus', 'verse', 'chorus', 'bridge', 'chorus'],
    ['intro', 'verse', 'chorus', 'verse', 'chorus', 'bridge', 'chorus', 'outro'],
  ],
  ambient: [
    ['verse'],
    ['intro', 'verse'],
    ['intro', 'verse', 'outro'],
    ['intro', 'verse', 'bridge', 'outro'],
    ['intro', 'verse', 'bridge', 'verse', 'outro'],
  ],
  trailer: [
    ['drop'],
    ['build', 'drop'],
    ['intro', 'build', 'drop'],
    ['intro', 'build', 'drop', 'outro'],
    ['intro', 'build', 'drop', 'breakdown', 'drop'],
    ['intro', 'build', 'drop', 'breakdown', 'build', 'drop'],
    ['intro', 'build', 'drop', 'breakdown', 'build', 'drop', 'outro'],
  ],
};

/** Endless pieces loop these sections (after the first, which plays once). */
export const ENDLESS_FORMS: Record<FormName, SectionName[]> = {
  edm: ['intro', 'verse', 'build', 'drop', 'breakdown', 'build', 'drop'],
  song: ['intro', 'verse', 'chorus', 'verse', 'chorus', 'bridge', 'chorus'],
  ambient: ['intro', 'verse', 'bridge', 'verse'],
  trailer: ['intro', 'build', 'drop', 'breakdown', 'build', 'drop'],
};

/** Sections that carry the lead melody. */
export const MELODY_SECTIONS: ReadonlySet<SectionName> = new Set(['verse', 'chorus', 'drop', 'bridge']);
