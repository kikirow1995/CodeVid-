import { describe, expect, it } from 'vitest';
import { camelName, functionExpressionError, sanitizeDraft } from './drafts';

const base = { name: 'neonTitle', kind: 'recipe', title: 'Neon title', description: 'Glowing neon text.', whenToUse: 'Neon titles.', tags: ['Neon', ' Text '], content: '# Neon\nStack blurred copies.' };

describe('camelName', () => {
  it('normalises names to camelCase identifiers', () => {
    expect(camelName('glow title')).toBe('glowTitle');
    expect(camelName('Glow-Title')).toBe('glowTitle');
    expect(camelName('GlowTitle')).toBe('glowTitle');
    expect(camelName('3d orbit cam')).toBe('dOrbitCam');
    expect(camelName('!!!')).toBe('');
  });
});

describe('functionExpressionError', () => {
  it('accepts one function or arrow function expression', () => {
    expect(functionExpressionError('function (text, opts = {}) { return text; }')).toBeNull();
    expect(functionExpressionError('(a, b) => a + b;')).toBeNull();
    expect(functionExpressionError('/** Glow. */ function glow(x) { return x; } // done')).toBeNull();
  });

  it('rejects anything else with a reason', () => {
    expect(functionExpressionError('42')).toMatch(/not a function/);
    expect(functionExpressionError('function (x) { return x; } helper();')).toMatch(/more code after/);
    expect(functionExpressionError('function (x) { return x; ')).toBeTruthy();
  });
});

describe('sanitizeDraft', () => {
  it('tidies a valid draft', () => {
    const r = sanitizeDraft({ ...base, name: 'neon title', example: ' CV.lib.neonTitle("Hi") ' });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.draft).toMatchObject({ name: 'neonTitle', kind: 'recipe', tags: ['neon', 'text'], example: 'CV.lib.neonTitle("Hi")' });
  });

  it('requires a known kind, a description and content', () => {
    expect(sanitizeDraft({ ...base, kind: 'macro' })).toMatchObject({ ok: false, error: expect.stringContaining('kind must be one of') });
    expect(sanitizeDraft({ ...base, description: ' ' })).toMatchObject({ ok: false, error: expect.stringContaining('description is required') });
    expect(sanitizeDraft({ ...base, content: '' })).toMatchObject({ ok: false, error: expect.stringContaining('content is required') });
    expect(sanitizeDraft('nope')).toMatchObject({ ok: false });
  });

  it('checks code, style and template content', () => {
    expect(sanitizeDraft({ ...base, kind: 'code', content: 'const x = 1;' }).ok).toBe(false);
    expect(sanitizeDraft({ ...base, kind: 'code', content: 'function (text) { return CV.text.create(text); }' }).ok).toBe(true);
    expect(sanitizeDraft({ ...base, kind: 'code', content: 'function (text) {\n  return CV.text(text);\n}' })).toMatchObject({ ok: false, error: expect.stringMatching(/line 2: CV\.text is not a function: it has create\(\)/) });
    expect(sanitizeDraft({ ...base, kind: 'style', content: '["#fff"]' }).ok).toBe(false);
    expect(sanitizeDraft({ ...base, kind: 'style', content: '{"palette": ["#fff"]}' }).ok).toBe(true);
    expect(sanitizeDraft({ ...base, kind: 'template', files: { 'main.js': 'x' } })).toMatchObject({ ok: false, error: expect.stringContaining('index.html') });
    expect(sanitizeDraft({ ...base, kind: 'template', files: [{ path: '../x.js', content: '' }] }).ok).toBe(false);
    const t = sanitizeDraft({ ...base, kind: 'template', files: [{ path: 'index.html', content: '<!doctype html>' }, { path: './main.js', content: 'CV.start(() => {});' }] });
    expect(t.ok && t.draft.files).toEqual({ 'index.html': '<!doctype html>', 'main.js': 'CV.start(() => {});' });
  });

  it('refuses drafts that contain an API key', () => {
    const key = 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789';
    const r = sanitizeDraft({ ...base, content: `fetch with ${key}` }, [key]);
    expect(r).toMatchObject({ ok: false, error: expect.stringContaining('API key') });
    expect(JSON.stringify(r)).not.toContain(key);
  });
});
