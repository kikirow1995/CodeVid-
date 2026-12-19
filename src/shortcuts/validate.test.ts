import { describe, expect, it } from 'vitest';
import {
  apiBreak,
  checkCodeSyntax,
  checkTemplateFiles,
  codeCheckProject,
  interpretReport,
  isSafeProjectPath,
  isValidName,
  normalizeDraft,
  runtimeCheck,
  suggestFreeName,
  toCamelName,
  validateDraft,
} from './validate';
import { codeDraft, fakePreview, recipeDraft, report } from './test-utils';

describe('names', () => {
  it('accepts camelCase identifiers of 3–48 chars', () => {
    expect(isValidName('lowerThird')).toBe(true);
    expect(isValidName('abc')).toBe(true);
    expect(isValidName('a' + 'b'.repeat(47))).toBe(true);
    for (const bad of ['ab', 'LowerThird', '3dThing', 'lower-third', 'lower_third', 'a' + 'b'.repeat(48), 'define', 'toString', '']) {
      expect(isValidName(bad)).toBe(false);
    }
  });

  it('suggests a free variant', () => {
    const taken = new Set(['lowerThird', 'lowerThird2']);
    expect(suggestFreeName('lowerThird', (n) => taken.has(n))).toBe('lowerThird3');
    expect(suggestFreeName('Lower third!', (n) => taken.has(n))).toBe('lowerThird3');
    expect(suggestFreeName('??', () => false, 'Neon sign')).toBe('neonSign');
    expect(suggestFreeName('define', () => false)).toBe('defineLib');
    expect(toCamelName('Ken Burns slideshow (photos)')).toBe('kenBurnsSlideshowPhotos');
  });
});

describe('validateDraft', () => {
  it('passes a complete code draft', () => {
    expect(validateDraft(codeDraft('glowText'), { requireExample: true })).toEqual([]);
  });

  it('reports every missing required field', () => {
    const problems = validateDraft(normalizeDraft({ kind: 'recipe' }));
    expect(problems.join(' ')).toMatch(/name/i);
    expect(problems.join(' ')).toMatch(/title/i);
    expect(problems.join(' ')).toMatch(/description/i);
    expect(problems.join(' ')).toMatch(/when to use/i);
    expect(problems.join(' ')).toMatch(/content/i);
  });

  it('rejects bad kinds, taken names and oversize content', () => {
    expect(validateDraft({ ...recipeDraft('abc'), kind: 'macro' as never }).join(' ')).toMatch(/Kind must be/);
    expect(validateDraft(recipeDraft('abc'), { isNameTaken: () => true }).join(' ')).toMatch(/already taken/);
    expect(validateDraft(recipeDraft('abc', { content: 'x'.repeat(24 * 1024 + 1) })).join(' ')).toMatch(/limit is 24/);
    expect(validateDraft(codeDraft('abc', { example: 'CV.lib.abc();' + ' '.repeat(12 * 1024) })).join(' ')).toMatch(/Example is/);
  });

  it('requires an example that calls the code shortcut (when asked)', () => {
    expect(validateDraft(codeDraft('glowText', { example: undefined }), { requireExample: true }).join(' ')).toMatch(/Add an example/);
    expect(validateDraft(codeDraft('glowText', { example: undefined }))).toEqual([]);
    expect(validateDraft(codeDraft('glowText', { example: 'CV.lib.other();' })).join(' ')).toMatch(/should call CV.lib.glowText/);
    expect(validateDraft(codeDraft('glowText', { example: 'CV.lib.glowText(' })).join(' ')).toMatch(/Example: syntax error/);
  });

  it('parses JSON style content and refuses files on non-templates', () => {
    expect(validateDraft({ ...recipeDraft('noirLook'), kind: 'style', content: '{"palette":["#000"]}' })).toEqual([]);
    expect(validateDraft({ ...recipeDraft('noirLook'), kind: 'style', content: '{palette: 1}' }).join(' ')).toMatch(/JSON object/);
    expect(validateDraft({ ...recipeDraft('noirLook'), kind: 'style', content: '[1,2]' }).join(' ')).toMatch(/expected an object/);
    expect(validateDraft(recipeDraft('abc', { files: { 'a.js': '1' } })).join(' ')).toMatch(/Only template/);
  });

  it('refuses content that contains API keys', () => {
    const key = 'sk-ant-api03-' + 'A'.repeat(40);
    expect(validateDraft(recipeDraft('abc', { content: `use ${key}` })).join(' ')).toMatch(/Anthropic API key/);
    expect(validateDraft(recipeDraft('abc', { content: 'AIza' + 'b'.repeat(35) })).join(' ')).toMatch(/Google API key/);
  });
});

describe('code syntax', () => {
  it('accepts one function, arrow function or object literal', () => {
    expect(checkCodeSyntax('function lowerThird(opts) { return 1; }')).toMatchObject({ ok: true, form: 'function', params: 1 });
    expect(checkCodeSyntax('(a, b) => a + b')).toMatchObject({ ok: true, form: 'function', params: 2 });
    expect(checkCodeSyntax('async function () { await 1; }')).toMatchObject({ ok: true, form: 'function', async: true });
    expect(checkCodeSyntax('{ create(o) { return o; }, "draw": function () {}, size: 3 }')).toEqual({ ok: true, form: 'object', keys: ['create', 'draw', 'size'] });
  });

  it('rejects statements, injections and other expressions', () => {
    expect(checkCodeSyntax('const x = 1; x')).toMatchObject({ ok: false });
    expect(checkCodeSyntax('function a(){}); alert(1); (function b(){}')).toMatchObject({ ok: false });
    expect(checkCodeSyntax('function a(){}, alert(1)')).toMatchObject({ ok: false });
    expect(checkCodeSyntax('42')).toMatchObject({ ok: false });
    expect(checkCodeSyntax('function a() {')).toMatchObject({ ok: false, message: expect.stringMatching(/Syntax error/) });
  });

  it('accepts a trailing line comment or semicolon, like the preview does', () => {
    expect(checkCodeSyntax('function a() { return 1; } // done')).toMatchObject({ ok: true, form: 'function' });
    expect(checkCodeSyntax('({ a: 1 });\n')).toMatchObject({ ok: true, form: 'object', keys: ['a'] });
  });
});

describe('templates', () => {
  it('requires an entry and safe paths and parses JS files', () => {
    expect(checkTemplateFiles({ 'index.html': '<canvas></canvas>' })).toEqual([]);
    expect(checkTemplateFiles({ 'main.js': 'CV.duration(5);', 'scenes/a.js': 'var a = 1;' })).toEqual([]);
    expect(checkTemplateFiles({}).join(' ')).toMatch(/needs its project files/);
    expect(checkTemplateFiles({ 'readme.md': '# hi' }).join(' ')).toMatch(/index.html or a .js entry/);
    expect(checkTemplateFiles({ '../evil.js': '1', 'main.js': '1' }).join(' ')).toMatch(/Invalid file path/);
    expect(checkTemplateFiles({ 'main.js': 'function (' }).join(' ')).toMatch(/main.js: syntax error/);
    expect(checkTemplateFiles({ 'main.js': '1', 'data.json': '{bad' }).join(' ')).toMatch(/data.json: invalid JSON/);
    expect(checkTemplateFiles({ 'main.js': 'x'.repeat(301 * 1024) }).join(' ')).toMatch(/limit is 300 KB/);
  });

  it('checks path safety', () => {
    for (const ok of ['index.html', 'scenes/intro.js', 'a b/c.css']) expect(isSafeProjectPath(ok)).toBe(true);
    for (const bad of ['/abs.js', 'a/../b.js', 'a//b.js', 'a\\b.js', './x.js', 'dir/', '']) expect(isSafeProjectPath(bad)).toBe(false);
  });
});

describe('apiBreak', () => {
  it('flags removed methods, form changes and fewer parameters', () => {
    expect(apiBreak('{ a() {}, b() {} }', '{ a() {}, b() {}, c() {} }')).toBeNull();
    expect(apiBreak('{ a() {}, b() {} }', '{ a() {} }')).toMatch(/removes b/);
    expect(apiBreak('function (a, b) {}', '{ a() {} }')).toMatch(/from a function to an object/);
    expect(apiBreak('function (a, b) {}', 'function (opts) {}')).toMatch(/fewer parameters/);
    expect(apiBreak('function (opts) {}', 'function (opts, extra) {}')).toBeNull();
  });
});

describe('runtime check', () => {
  const d = codeDraft('glowText');

  it('builds a project that defines the shortcut then runs the example', () => {
    const p = codeCheckProject(d, 1);
    expect(p.files['main.js'].content).toBe(`CV.lib.define("glowText", (${d.content}\n));\nCV.lib.glowText({});\n`);
  });

  it('fails on runtime errors, warns on console noise', async () => {
    const preview = fakePreview(() =>
      report({
        ok: false,
        errors: [
          { kind: 'error', message: 'TypeError: x is undefined', source: 'main.js', line: 3, t: 0.1 },
          { kind: 'console', message: 'font failed', t: 0 },
        ],
      }),
    );
    const r = await runtimeCheck(preview, d);
    expect(r.status).toBe('failed');
    expect(r.errors).toEqual(['TypeError: x is undefined (main.js:3)']);
    expect(r.warnings).toEqual(['font failed']);
    expect(preview.runs).toHaveLength(1);
  });

  it('passes clean runs and skips when the preview is missing, broken or slow', async () => {
    expect((await runtimeCheck(fakePreview(() => report()), d)).status).toBe('ok');
    expect((await runtimeCheck(undefined, d)).status).toBe('skipped');
    const broken = fakePreview(() => Promise.reject(new Error('Preview not implemented yet')));
    expect(await runtimeCheck(broken, d)).toMatchObject({ status: 'skipped', reason: 'Preview not implemented yet' });
    expect(interpretReport(report({ timedOut: true })).status).toBe('skipped');
    const slow = fakePreview(() => new Promise(() => undefined));
    expect(await runtimeCheck(slow, d, { timeoutMs: 1 })).toMatchObject({ status: 'skipped', reason: 'timed out' });
  }, 10_000);
});
