import { describe, expect, it } from 'vitest';
import { isJoined, isRtl, visualLefts } from './text-direction';

/** The parts of a line from left to right, as a reader sees them. */
function shown(line: string): string {
  const parts = line.match(/\s+|\S+/g) ?? [];
  const lefts = visualLefts(parts, parts.map((p) => p.length), isRtl(line));
  return parts
    .map((p, i) => ({ p, x: lefts[i] }))
    .sort((a, b) => a.x - b.x)
    .map((o) => o.p)
    .join('');
}

describe('text direction', () => {
  it('leaves left-to-right lines alone', () => {
    expect(shown('two words, 2024')).toBe('two words, 2024');
    expect(isJoined('Grüße, 日本 👋')).toBe(false);
  });

  it('runs Hebrew and Arabic words from right to left', () => {
    expect(shown('שלום עולם טוב')).toBe('טוב עולם שלום');
    expect(shown('مرحبا بالعالم')).toBe('بالعالم مرحبا');
    expect(isRtl('«שלום» 2024')).toBe(true);
  });

  it('keeps the order of what is inside text of the other direction', () => {
    expect(shown('Say שלום עולם today')).toBe('Say עולם שלום today');
    expect(shown('אני love code היום')).toBe('היום love code אני');
    expect(shown('שנת 2024 טובה')).toBe('טובה 2024 שנת');
    expect(shown('Year 2024 in שלום 7')).toBe('Year 2024 in 7 שלום');
    expect(shown('שלום - עולם')).toBe('עולם - שלום');
  });

  it('knows scripts whose letters join', () => {
    expect(isJoined('नमस्ते')).toBe(true);
    expect(isRtl('नमस्ते')).toBe(false);
    expect(shown('नमस्ते दुनिया')).toBe('नमस्ते दुनिया');
  });

  it('places every part of a line without gaps', () => {
    const lefts = visualLefts(['אב', ' ', 'גדה'], [20, 5, 30], true);
    expect(lefts).toEqual([35, 30, 0]);
  });
});
