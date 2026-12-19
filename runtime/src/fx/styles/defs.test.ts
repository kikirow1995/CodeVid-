import { describe, expect, it } from 'vitest';
import type { StyleId } from '../../api';
import { parseColor } from '../color';
import { normalizeSpec } from '../spec';
import { createWarnOnce } from '../warn';
import { STYLE_DEFS, STYLE_IDS, resolveStyleId } from './defs';

const IDS: StyleId[] = [
  'auto', 'photoreal', 'cinematic', 'cartoon', 'anime', '3d-animated', 'claymation', 'pixel-art', 'low-poly',
  'watercolor', 'comic', 'noir', 'cyberpunk', 'retro-vhs', 'minimal', 'vaporwave', 'storybook', 'sketch',
];
const GENERIC = /\b(sans-serif|serif|monospace|cursive|fantasy|system-ui)\b/;
const EASES = new Set([
  'linear', 'inQuad', 'outQuad', 'inOutQuad', 'inCubic', 'outCubic', 'inOutCubic', 'inQuart', 'outQuart', 'inOutQuart',
  'inQuint', 'outQuint', 'inOutQuint', 'inSine', 'outSine', 'inOutSine', 'inExpo', 'outExpo', 'inOutExpo', 'inCirc',
  'outCirc', 'inOutCirc', 'inBack', 'outBack', 'inOutBack', 'inElastic', 'outElastic', 'inOutElastic', 'inBounce',
  'outBounce', 'inOutBounce',
]);

describe('style registry', () => {
  it('defines all 18 styles under their own ids', () => {
    expect([...STYLE_IDS].sort()).toEqual([...IDS].sort());
    for (const id of IDS) expect(STYLE_DEFS[id].id).toBe(id);
  });

  it('gives every style a complete, valid art direction', () => {
    for (const id of IDS) {
      const s = STYLE_DEFS[id];
      expect(s.palette.length, id).toBeGreaterThanOrEqual(5);
      expect(s.palette.length, id).toBeLessThanOrEqual(7);
      for (const c of [...s.palette, s.background, s.ink, s.accent]) expect(parseColor(c), `${id} ${String(c)}`).not.toBeNull();
      expect(s.fonts.display, id).toMatch(GENERIC);
      expect(s.fonts.body, id).toMatch(GENERIC);
      expect(s.fontFamilies.length, id).toBeGreaterThan(0);
      expect(EASES.has(s.ease), `${id} ease ${s.ease}`).toBe(true);
      expect(s.music.bpm, id).toBeGreaterThanOrEqual(50);
      expect(s.music.bpm, id).toBeLessThanOrEqual(180);
      const sentences = s.notes.split(/(?<=[.!?])\s+(?=[A-Z'"(])/).filter(Boolean);
      expect(sentences.length, `${id} notes`).toBeGreaterThanOrEqual(2);
      expect(sentences.length, `${id} notes`).toBeLessThanOrEqual(4);
    }
  });

  it('uses only valid FX specs', () => {
    const messages: string[] = [];
    const warn = createWarnOnce((_l, ...a) => messages.push(a.join(' ')));
    for (const id of IDS) for (const spec of STYLE_DEFS[id].fx) expect(normalizeSpec(spec, warn), id).not.toBeNull();
    expect(messages).toEqual([]);
    expect(STYLE_DEFS.minimal.fx).toEqual([]);
  });

  it('resolves case, spacing and common aliases', () => {
    expect(resolveStyleId('Cinematic')).toBe('cinematic');
    expect(resolveStyleId('pixel art')).toBe('pixel-art');
    expect(resolveStyleId('retro_vhs')).toBe('retro-vhs');
    expect(resolveStyleId('pixar')).toBe('3d-animated');
    expect(resolveStyleId('neon')).toBe('cyberpunk');
    expect(resolveStyleId('banana')).toBeUndefined();
    expect(resolveStyleId(3)).toBeUndefined();
  });
});
