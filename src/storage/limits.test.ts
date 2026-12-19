import { describe, expect, it } from 'vitest';
import { clipUtf8, utf8Length } from './limits';

describe('utf8Length', () => {
  it('counts multi-byte characters and surrogate pairs', () => {
    expect(utf8Length('abc')).toBe(3);
    expect(utf8Length('é')).toBe(2);
    expect(utf8Length('€')).toBe(3);
    expect(utf8Length('🎬')).toBe(4);
    const long = '🎬'.repeat(300);
    expect(utf8Length(long)).toBe(1200);
  });
});

describe('clipUtf8', () => {
  it('returns short text unchanged', () => {
    expect(clipUtf8('hello', 100, 'head')).toBe('hello');
    expect(clipUtf8('', 10, 'tail')).toBe('');
  });

  it('keeps the head or the tail within the byte budget', () => {
    const text = 'a'.repeat(50) + 'b'.repeat(50);
    const head = clipUtf8(text, 20, 'head');
    const tail = clipUtf8(text, 20, 'tail');
    expect(utf8Length(head)).toBeLessThanOrEqual(20);
    expect(head.startsWith('aaaa')).toBe(true);
    expect(head.endsWith('…')).toBe(true);
    expect(utf8Length(tail)).toBeLessThanOrEqual(20);
    expect(tail.endsWith('bbbb')).toBe(true);
    expect(tail.startsWith('…')).toBe(true);
  });

  it('never splits a surrogate pair', () => {
    const text = '🎬'.repeat(100);
    for (const keep of ['head', 'tail'] as const) {
      const out = clipUtf8(text, 41, keep);
      expect(utf8Length(out)).toBeLessThanOrEqual(41);
      expect(out.replace('…', '')).toMatch(/^(🎬)+$/u);
    }
  });
});
