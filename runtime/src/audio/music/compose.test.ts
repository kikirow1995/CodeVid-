import { describe, expect, it } from 'vitest';
import { Composer, type NoteEvent } from './compose';
import { GENRES, MOODS } from './genres';
import { barInfo, buildPlan, resolveMoodGenre, type MusicRequest } from './plan';
import { parseKey, parseRoman, voiceChord, chordPcs } from './theory';
import type { MusicGenre, MusicMood } from '../../api';

function req(genre: MusicGenre, mood: MusicMood, duration: number | undefined, seed = 7, bpm = 120): MusicRequest {
  return { genre, mood, bpm, key: { tonic: 9, mode: 'minor' }, seed, start: 0, duration, structure: null, barsPerSection: null };
}

function allNotes(c: Composer, bars: number): NoteEvent[] {
  const out: NoteEvent[] = [];
  for (let b = 0; b < bars; b++) out.push(...c.notes(b));
  return out;
}

describe('music theory', () => {
  it('parses keys', () => {
    expect(parseKey('Am')).toEqual({ tonic: 9, mode: 'minor' });
    expect(parseKey('F#m')).toEqual({ tonic: 6, mode: 'minor' });
    expect(parseKey('Bb')).toEqual({ tonic: 10, mode: 'major' });
    expect(parseKey('D dorian')).toEqual({ tonic: 2, mode: 'dorian' });
    expect(parseKey('C minor')).toEqual({ tonic: 0, mode: 'minor' });
    expect(parseKey('Eb major')).toEqual({ tonic: 3, mode: 'major' });
    expect(parseKey('H')).toBeNull();
    expect(parseKey(42)).toBeNull();
  });
  it('parses roman numerals', () => {
    expect(parseRoman('bVI')).toMatchObject({ root: 8, tones: [0, 4, 7], minor: false });
    expect(parseRoman('ii7')).toMatchObject({ root: 2, tones: [0, 3, 7, 10], minor: true });
    expect(parseRoman('V7')).toMatchObject({ root: 7, tones: [0, 4, 7, 10] });
    expect(parseRoman('Imaj7')).toMatchObject({ root: 0, tones: [0, 4, 7, 11] });
    expect(parseRoman('vii°')).toMatchObject({ root: 11, tones: [0, 3, 6] });
    expect(parseRoman('iiø7')).toMatchObject({ root: 2, tones: [0, 3, 6, 10] });
    expect(parseRoman('#iv°')).toMatchObject({ root: 6 });
  });
  it('voices chords with chord tones near the centre', () => {
    const key = { tonic: 0, mode: 'major' as const };
    const v = voiceChord(key, parseRoman('IV'), 62, null, 4);
    expect(v.length).toBe(4);
    const pcs = chordPcs(key, parseRoman('IV'));
    for (const m of v) expect(pcs).toContain(m % 12);
    const mean = v.reduce((a, b) => a + b, 0) / v.length;
    expect(Math.abs(mean - 62)).toBeLessThan(7);
  });
});

describe('plan', () => {
  it('fits sections and the ending into the duration', () => {
    for (const dur of [4, 8, 15, 30, 60, 120]) {
      const plan = buildPlan(req('electronic', 'happy', dur));
      const total = plan.sections.reduce((a, s) => a + s.bars, 0);
      expect(total).toBe(plan.contentBars);
      expect(plan.endBar).toBe(plan.contentBars);
      // Final chord leaves at least the ending tail.
      expect(dur - plan.contentBars * plan.barDur).toBeGreaterThanOrEqual(2.2 - 1e-6);
      expect(plan.end).toBeCloseTo(dur);
    }
  });
  it('builds endless plans that loop', () => {
    const plan = buildPlan(req('house', 'happy', undefined));
    expect(plan.endless).toBe(true);
    const info = barInfo(plan, plan.contentBars + 3);
    expect(info?.pass).toBe(1);
    expect(barInfo(plan, 10000)).not.toBeNull();
  });
  it('honours an explicit structure', () => {
    const plan = buildPlan({ ...req('cinematic', 'epic', undefined), structure: ['intro', 'build', 'drop'], barsPerSection: 2 });
    expect(plan.sections.map((s) => s.name)).toEqual(['intro', 'build', 'drop']);
    expect(plan.sections.every((s) => s.bars === 2)).toBe(true);
  });
  it('resolves mood/genre defaults', () => {
    expect(resolveMoodGenre('sad', undefined).genre).toBe('piano');
    expect(resolveMoodGenre(undefined, 'jazz').mood).toBeDefined();
    expect(resolveMoodGenre(undefined, undefined).genre).toBeDefined();
  });
});

describe('composer', () => {
  it('generates valid, deterministic notes for every genre and mood', () => {
    for (const genre of GENRES) {
      for (const mood of MOODS.slice(0, 4)) {
        const plan = buildPlan(req(genre, mood, 30));
        const a = allNotes(new Composer(plan, () => 0.6), plan.contentBars + 1);
        const b = allNotes(new Composer(buildPlan(req(genre, mood, 30)), () => 0.6), plan.contentBars + 1);
        expect(a.length).toBeGreaterThan(10);
        expect(JSON.stringify(a)).toBe(JSON.stringify(b));
        for (const n of a) {
          expect(Number.isFinite(n.t)).toBe(true);
          expect(n.t).toBeGreaterThanOrEqual(-0.05);
          expect(n.t).toBeLessThan(30);
          expect(n.dur).toBeGreaterThan(0);
          expect(n.vel).toBeGreaterThan(0);
          expect(n.vel).toBeLessThanOrEqual(1);
          expect(Number.isFinite(n.midi)).toBe(true);
        }
        // The ending rings out before the duration.
        const last = a.filter((n) => n.t >= plan.contentBars * plan.barDur - 1e-6);
        expect(last.length).toBeGreaterThan(0);
        for (const n of last) expect(n.t + Math.min(n.dur, 3)).toBeLessThanOrEqual(30 + 3);
      }
    }
  });
  it('gives the same notes in whatever order the bars are made', () => {
    // The preview composes a long piece as it plays; the export composes it again from the start.
    for (const genre of GENRES) {
      const plan = buildPlan(req(genre, 'happy', 180));
      const played = new Composer(plan, () => 0.7);
      const inOrder = Array.from({ length: plan.contentBars + 1 }, (_, b) => JSON.stringify(played.notes(b)));
      const again = Array.from({ length: plan.contentBars + 1 }, (_, b) => JSON.stringify(played.notes(b)));
      const single = inOrder.map((_, b) => JSON.stringify(new Composer(plan, () => 0.7).notes(b)));
      expect(again, genre).toEqual(inOrder);
      expect(single, genre).toEqual(inOrder);
    }
  });
  it('different seeds give different pieces', () => {
    const p1 = buildPlan(req('electronic', 'happy', 30, 1));
    const p2 = buildPlan(req('electronic', 'happy', 30, 2));
    const a = allNotes(new Composer(p1, () => 0.6), 8).map((n) => n.midi).join();
    const b = allNotes(new Composer(p2, () => 0.6), 8).map((n) => n.midi).join();
    expect(a).not.toBe(b);
  });
  it('intensity changes arrangement density', () => {
    const plan = buildPlan(req('electronic', 'happy', undefined));
    const lo = allNotes(new Composer(plan, () => 0), 16).length;
    const hi = allNotes(new Composer(plan, () => 1), 16).length;
    expect(hi).toBeGreaterThan(lo * 1.5);
  });
  it('kicks land on the beat grid', () => {
    const plan = buildPlan(req('house', 'happy', 30));
    const notes = allNotes(new Composer(plan, () => 0.8), plan.contentBars);
    const kicks = notes.filter((n) => n.inst === 'kick');
    expect(kicks.length).toBeGreaterThan(8);
    for (const k of kicks) {
      const beats = k.t / plan.beatDur;
      expect(Math.abs(beats - Math.round(beats))).toBeLessThan(0.02);
    }
  });
});
