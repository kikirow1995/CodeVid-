import { describe, expect, it } from 'vitest';
import { extractStringField, parsePartialJson } from './partial-json';

describe('parsePartialJson', () => {
  it('parses complete JSON', () => {
    expect(parsePartialJson('{"a": 1, "b": [true, null, "x"], "c": {"d": -2.5e3}}')).toEqual({ a: 1, b: [true, null, 'x'], c: { d: -2500 } });
  });

  it('keeps the prefix of an unterminated string', () => {
    expect(parsePartialJson('{"path": "main.js", "content": "(() => {\\n  const a')).toEqual({ path: 'main.js', content: '(() => {\n  const a' });
  });

  it('drops keys without values and numbers that may still grow', () => {
    expect(parsePartialJson('{"path": "a.js", "line": 12')).toEqual({ path: 'a.js' });
    expect(parsePartialJson('{"path": "a.js", "conte')).toEqual({ path: 'a.js' });
    expect(parsePartialJson('{"path": "a.js", "ok": tr')).toEqual({ path: 'a.js' });
    expect(parsePartialJson('{"items": [1, 2, 3')).toEqual({ items: [1, 2] });
  });

  it('handles escapes, including a cut-off escape', () => {
    expect(parsePartialJson('{"s": "a\\"b\\u00e9')).toEqual({ s: 'a"bé' });
    expect(parsePartialJson('{"s": "line\\')).toEqual({ s: 'line' });
    expect(parsePartialJson('{"s": "x\\u00')).toEqual({ s: 'x' });
  });

  it('returns undefined for empty or invalid input, never throwing', () => {
    expect(parsePartialJson('')).toBeUndefined();
    expect(parsePartialJson('   ')).toBeUndefined();
    expect(parsePartialJson('42')).toBeUndefined();
    expect(parsePartialJson('{bad}')).toBeUndefined();
  });
});

describe('extractStringField', () => {
  it('finds a string field anywhere in partial JSON', () => {
    expect(extractStringField('{"content": "x", "path": "scenes/intro.js", "more', 'path')).toBe('scenes/intro.js');
    expect(extractStringField('{"path": "a\\"b.js"}', 'path')).toBe('a"b.js');
    expect(extractStringField('{"content": "x"}', 'path')).toBeUndefined();
  });
});
