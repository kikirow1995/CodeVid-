import { describe, expect, it } from 'vitest';
import type { ToolInputSchema } from '../services';
import { extractJson } from './json-extract';
import { validateToolInput } from './schema-validate';

const writeFile: ToolInputSchema = {
  type: 'object',
  properties: {
    path: { type: 'string' },
    content: { type: 'string' },
    mode: { type: 'string', enum: ['replace', 'append'] },
    line: { type: 'integer' },
    tags: { type: 'array', items: { type: 'string' } },
    options: { type: 'object', properties: { minify: { type: 'boolean' } }, required: ['minify'] },
    size: { type: ['number', 'null'] },
  },
  required: ['path', 'content'],
};

describe('validateToolInput', () => {
  it('accepts valid input', () => {
    expect(validateToolInput({ path: 'a.js', content: 'x', mode: 'append', line: 3, tags: ['a'], options: { minify: true }, size: null }, writeFile)).toBeUndefined();
  });

  it('reports missing required keys (truncated input)', () => {
    expect(validateToolInput({ path: 'a.js' }, writeFile)).toBe('missing required "content"');
  });

  it('checks primitive types, enums, integers, items and nested objects', () => {
    expect(validateToolInput({ path: 1, content: 'x' }, writeFile)).toBe('path must be string (got number)');
    expect(validateToolInput({ path: 'a', content: 'x', mode: 'prepend' }, writeFile)).toMatch(/mode must be one of/);
    expect(validateToolInput({ path: 'a', content: 'x', line: 1.5 }, writeFile)).toBe('line must be integer (got number)');
    expect(validateToolInput({ path: 'a', content: 'x', tags: ['a', 2] }, writeFile)).toBe('tags[1] must be string (got number)');
    expect(validateToolInput({ path: 'a', content: 'x', options: {} }, writeFile)).toBe('missing required "options.minify"');
    expect(validateToolInput({ path: 'a', content: 'x', size: 'big' }, writeFile)).toBe('size must be number or null (got string)');
  });

  it('rejects non-objects', () => {
    expect(validateToolInput('nope', writeFile)).toMatch(/must be a JSON object/);
    expect(validateToolInput([], writeFile)).toMatch(/got array/);
    expect(validateToolInput(null, writeFile)).toMatch(/got null/);
  });

  it('supports anyOf', () => {
    const schema: ToolInputSchema = { type: 'object', properties: { v: { anyOf: [{ type: 'string' }, { type: 'number' }] } } };
    expect(validateToolInput({ v: 1 }, schema)).toBeUndefined();
    expect(validateToolInput({ v: true }, schema)).toMatch(/doesn't match/);
  });
});

describe('extractJson', () => {
  it('parses plain JSON', () => expect(extractJson(' {"a":1} ')).toEqual({ a: 1 }));
  it('takes the last fenced block', () => {
    expect(extractJson('Draft:\n```json\n{"a":1}\n```\nFinal:\n```json\n{"a":2}\n```\nDone.')).toEqual({ a: 2 });
  });
  it('finds a trailing object in prose, ignoring braces inside strings', () => {
    expect(extractJson('Here you go: {"text": "a } b {", "n": [1, 2]} — enjoy')).toEqual({ text: 'a } b {', n: [1, 2] });
  });
  it('returns undefined when nothing parses', () => {
    expect(extractJson('no json {here')).toBeUndefined();
    expect(extractJson('')).toBeUndefined();
  });
});
