import { describe, expect, it } from 'vitest';
import type { AgentTool, ToolOutput } from '../services';
import { MediaManager } from './media';
import { normalizePath, ownershipError } from './paths';
import type { PreviewCheck } from './qa';
import { FakePreview, FakeProjects, FakeProviders, FakeShortcuts, makeProject, makeShortcut } from './testing/fakes';
import { buildTools, type ToolEnv } from './tools';

const KEY = 'sk-ant-secret-key-1234567890';

function setup(o: { owned?: string[]; files?: Record<string, string>; media?: string[] } = {}) {
  const now = Date.now();
  const project = makeProject({
    files: Object.fromEntries(Object.entries(o.files ?? {}).map(([path, content]) => [path, { path, content, updatedAt: now }])),
  });
  const projects = new FakeProjects(project);
  const shortcuts = new FakeShortcuts();
  const providers = new FakeProviders();
  for (const cap of o.media ?? []) providers.available.add(cap as never);
  const controller = new AbortController();
  const changed: string[] = [];
  const used: string[] = [];
  const saved: string[] = [];
  const media = new MediaManager({ projects, providers, projectId: project.id, signal: controller.signal, defaults: { aspect: '16:9', style: 'auto' } });
  const check: PreviewCheck = { ran: true, errors: [], warnings: [], logs: [], frames: [], timedOut: false, blankRatio: 0, duration: 8, lint: [] };
  const env: ToolEnv = {
    projectId: project.id,
    runId: 'run_1',
    role: 'builder',
    projects,
    preview: new FakePreview(),
    shortcuts,
    media,
    owned: o.owned ? new Set(o.owned) : null,
    vision: false,
    readLimit: 200,
    shortcutStatus: () => 'pending',
    learning: () => true,
    secrets: () => [KEY],
    defaultStyle: 'auto',
    hooks: {
      fileChanged: (p) => changed.push(p),
      shortcutUsed: (n) => used.push(n),
      shortcutSaved: (s) => saved.push(s.name),
      log: () => {},
      runPreview: async () => check,
    },
  };
  const tools = buildTools(env, { mode: 'full', allowMeta: true });
  const tool = (name: string) => tools.find((t) => t.name === name) as AgentTool;
  const run = async (name: string, input: Record<string, unknown>): Promise<{ ok: boolean; text: string; out?: ToolOutput }> => {
    try {
      const out = await tool(name).execute(input, { agentId: 'a', toolUseId: 't', signal: controller.signal, progress: () => {} });
      return { ok: true, text: typeof out === 'string' ? out : out.text, out };
    } catch (e) {
      return { ok: false, text: (e as Error).message };
    }
  };
  return { project, projects, shortcuts, providers, env, tools, tool, run, changed, used, saved, controller, check };
}

describe('normalizePath', () => {
  it('normalizes relative POSIX paths', () => {
    expect(normalizePath('./scenes\\intro.js')).toEqual({ ok: true, path: 'scenes/intro.js' });
    expect(normalizePath('/main.js')).toEqual({ ok: true, path: 'main.js' });
    expect(normalizePath('a//b/./c.css')).toEqual({ ok: true, path: 'a/b/c.css' });
  });

  it('rejects escapes, odd characters, binary extensions and deep nesting', () => {
    expect(normalizePath('../secrets.js')).toMatchObject({ ok: false, error: expect.stringMatching(/outside the project/) });
    expect(normalizePath('a/../../b.js')).toMatchObject({ ok: false });
    expect(normalizePath('my file.js')).toMatchObject({ ok: false, error: expect.stringMatching(/no spaces/) });
    expect(normalizePath('hero.png')).toMatchObject({ ok: false, error: expect.stringMatching(/assets/) });
    expect(normalizePath('Makefile')).toMatchObject({ ok: false });
    expect(normalizePath('a/b/c/d/e/f.js')).toMatchObject({ ok: false, error: expect.stringMatching(/nested/) });
    expect(normalizePath('')).toMatchObject({ ok: false });
    expect(normalizePath(42)).toMatchObject({ ok: false });
  });

  it('explains ownership for team members', () => {
    expect(ownershipError('a.js', null)).toBeNull();
    expect(ownershipError('a.js', new Set(['a.js']))).toBeNull();
    expect(ownershipError('main.js', new Set(['audio.js']))).toMatch(/You don't own main.js.*audio.js/);
  });
});

describe('file tools', () => {
  it('writes, reports syntax errors, and records the change', async () => {
    const s = setup();
    const ok = await s.run('write_file', { path: './main.js', content: 'CV.start(() => {});\n' });
    expect(ok).toMatchObject({ ok: true, text: 'Created main.js (1 lines).' });
    expect(s.projects.get(s.project.id)?.files['main.js']?.content).toBe('CV.start(() => {});\n');
    expect(s.changed).toEqual(['main.js']);

    const bad = await s.run('write_file', { path: 'scene.js', content: 'const a = ;\n' });
    expect(bad.ok).toBe(true);
    expect(bad.text).toMatch(/Fix now:\n- scene\.js:1:\d+ error/);
    expect(s.tool('write_file').summarize?.({ path: 'scene.js', content: 'x\n' }, bad.out)).toBe('Wrote scene.js (1 lines) — has errors');
  });

  it('rejects invalid paths, oversize files and API keys', async () => {
    const s = setup();
    expect(await s.run('write_file', { path: '../x.js', content: '' })).toMatchObject({ ok: false, text: expect.stringMatching(/outside the project/) });
    expect(await s.run('write_file', { path: 'big.js', content: 'x'.repeat(401 * 1024) })).toMatchObject({ ok: false, text: expect.stringMatching(/limit is 400 KB/) });
    const leak = await s.run('write_file', { path: 'a.js', content: `const key = "${KEY}";` });
    expect(leak).toMatchObject({ ok: false, text: expect.stringMatching(/API key/) });
    expect(leak.text).not.toContain(KEY);
    expect(s.projects.writes).toEqual([]);
  });

  it('enforces file ownership for writes, edits and deletes but allows reads', async () => {
    const s = setup({ owned: ['audio.js'], files: { 'main.js': 'main();\n', 'audio.js': 'old();\n' } });
    expect(await s.run('write_file', { path: 'main.js', content: 'x' })).toMatchObject({ ok: false, text: expect.stringMatching(/You don't own main\.js/) });
    expect(await s.run('edit_file', { path: 'main.js', find: 'main', replace: 'x' })).toMatchObject({ ok: false, text: expect.stringMatching(/don't own/) });
    expect(await s.run('delete_file', { path: 'main.js' })).toMatchObject({ ok: false, text: expect.stringMatching(/don't own/) });
    expect(await s.run('read_file', { path: 'main.js' })).toMatchObject({ ok: true, text: 'main.js — 1 lines\nmain();\n' });
    expect(await s.run('edit_file', { path: 'audio.js', find: 'old', replace: 'neu' })).toMatchObject({ ok: true });
    expect(s.projects.get(s.project.id)?.files['audio.js']?.content).toBe('neu();\n');
  });

  it('edit_file needs an exact unique match and helps when it is not found', async () => {
    const s = setup({ files: { 'main.js': 'const a = 1;\nconst b = 1;\nfunction draw() {\n  ctx.fill();\n}\n' } });
    expect(await s.run('edit_file', { path: 'main.js', find: '= 1;', replace: '= 2;' })).toMatchObject({ ok: false, text: expect.stringMatching(/matches 2 places/) });
    expect(await s.run('edit_file', { path: 'main.js', find: '= 1;', replace: '= 2;', replaceAll: true })).toMatchObject({ ok: true, text: expect.stringMatching(/2 replacements/) });
    const miss = await s.run('edit_file', { path: 'main.js', find: 'function draw() {\n ctx.fill();', replace: 'x' });
    expect(miss.ok).toBe(false);
    expect(miss.text).toMatch(/different whitespace or indentation at lines 3-4/);
    expect(await s.run('edit_file', { path: 'nope.js', find: 'a', replace: 'b' })).toMatchObject({ ok: false, text: expect.stringMatching(/doesn't exist yet/) });
  });

  it('read_file supports line ranges and stops at the read limit', async () => {
    const lines = Array.from({ length: 40 }, (_, i) => `line ${i + 1} ${'x'.repeat(10)}`).join('\n') + '\n';
    const s = setup({ files: { 'data.js': lines } });
    const r = await s.run('read_file', { path: 'data.js', startLine: 3, endLine: 4 });
    expect(r.text).toBe('data.js — lines 3-4 of 40\nline 3 xxxxxxxxxx\nline 4 xxxxxxxxxx\n');
    const big = await s.run('read_file', { path: 'data.js' });
    expect(big.text).toMatch(/\[Stopped at line 11 to keep the output small; read on with startLine 12\.\]$/);
    expect(await s.run('read_file', { path: 'missing.js' })).toMatchObject({ ok: false, text: expect.stringMatching(/Files: data\.js/) });
  });

  it('delete_file and list_files', async () => {
    const s = setup({ files: { 'a.js': 'a\n', 'b.css': 'b {}\n' } });
    expect((await s.run('list_files', {})).text).toBe('a.js — 1 lines, 0.0 KB\nb.css — 1 lines, 0.0 KB\nNo assets.');
    expect(await s.run('delete_file', { path: 'a.js' })).toMatchObject({ ok: true, text: 'Deleted a.js.' });
    expect(Object.keys(s.projects.get(s.project.id)?.files ?? {})).toEqual(['b.css']);
  });

  it('light mode offers only read tools', () => {
    const s = setup();
    expect(buildTools(s.env, { mode: 'light' }).map((t) => t.name)).toEqual(['list_files', 'read_file', 'search_shortcuts', 'get_shortcut']);
    expect(buildTools(s.env, { mode: 'full' }).map((t) => t.name)).not.toContain('set_project_meta');
  });
});

describe('media tools', () => {
  it('only offers available capabilities and returns before the generation finishes', async () => {
    const s = setup({ media: ['image'] });
    expect(s.tools.map((t) => t.name).filter((n) => n.startsWith('generate_') || n === 'check_media_jobs')).toEqual(['generate_image', 'check_media_jobs']);
    s.providers.autoResolve = false;
    const r = await s.run('generate_image', { name: 'city at night', prompt: 'neon city, rain, 35mm' });
    expect(r.ok).toBe(true);
    expect(r.text).toMatch(/^Started generating image "city-at-night\.png"/);
    const asset = s.projects.get(s.project.id)?.assets[0];
    expect(asset).toMatchObject({ name: 'city-at-night.png', status: 'pending', kind: 'image', mime: 'image/png' });
    expect((await s.run('check_media_jobs', {})).text).toMatch(/city-at-night\.png — image, generating/);
    s.providers.jobs[0].resolve(s.providers.output('image'));
    await new Promise((r) => setTimeout(r, 0));
    expect(s.projects.get(s.project.id)?.assets[0]).toMatchObject({ status: 'ready' });
    expect((await s.run('check_media_jobs', {})).text).toMatch(/ready/);
  });

  it('validates media requests', async () => {
    const s = setup({ media: ['speech'] });
    expect(await s.run('generate_speech', { name: 'line.mp3' })).toMatchObject({ ok: false, text: expect.stringMatching(/needs `text`/) });
  });
});

describe('library and project tools', () => {
  it('search_shortcuts, get_shortcut (records use) and save_shortcut (validated, pending status)', async () => {
    const s = setup();
    s.shortcuts.items = [makeShortcut({ name: 'neonTitle', kind: 'code', title: 'Neon title', tags: ['neon', 'title'], params: 'text: string', example: 'CV.lib.neonTitle("Hi")' })];
    expect((await s.run('search_shortcuts', { query: 'neon title' })).text).toMatch(/^- \[code\] neonTitle — Neon title/);
    const got = await s.run('get_shortcut', { name: 'neonTitle' });
    expect(got.text).toMatch(/CV\.lib\.neonTitle/);
    expect(got.text).toMatch(/Parameters:\ntext: string/);
    expect(s.used).toEqual(['neonTitle']);
    expect(await s.run('get_shortcut', { name: 'nothing' })).toMatchObject({ ok: false });

    const bad = await s.run('save_shortcut', { name: 'Glow Ring', kind: 'code', title: 't', description: 'd', whenToUse: 'w', tags: [], content: 'const x = 1;' });
    expect(bad).toMatchObject({ ok: false, text: expect.stringMatching(/function expression/) });
    const good = await s.run('save_shortcut', { name: 'Glow Ring', kind: 'code', title: 'Glow ring', description: 'A ring.', whenToUse: 'Halos.', tags: ['FX'], content: 'function (opts = {}) { return CV; }' });
    expect(good).toMatchObject({ ok: true, text: expect.stringMatching(/Saved code shortcut "glowRing" \(it waits/) });
    expect(s.shortcuts.saved[0]).toMatchObject({ draft: { name: 'glowRing', tags: ['fx'] }, origin: { createdBy: 'ai', status: 'pending', runId: 'run_1' } });
    expect(s.saved).toEqual(['glowRing']);
  });

  it('set_project_meta validates fields', async () => {
    const s = setup();
    expect(await s.run('set_project_meta', { title: '  Neon   Nights ', durationSec: 12 })).toMatchObject({ ok: true });
    expect(s.projects.get(s.project.id)).toMatchObject({ title: 'Neon Nights', durationSec: 12 });
    expect(await s.run('set_project_meta', { aspect: '3:2' })).toMatchObject({ ok: false, text: expect.stringMatching(/aspect must be one of/) });
    expect(await s.run('set_project_meta', {})).toMatchObject({ ok: false });
  });

  it('run_preview returns the shared check', async () => {
    const s = setup();
    s.check.errors.push('main.js:3 ReferenceError: foo is not defined');
    const r = await s.run('run_preview', {});
    expect(r.text).toMatch(/^1 problem\(s\) to fix:\n- main\.js:3 ReferenceError/);
    expect(s.tool('run_preview').summarize?.({}, r.out)).toBe('Preview found 1 problem');
  });
});
