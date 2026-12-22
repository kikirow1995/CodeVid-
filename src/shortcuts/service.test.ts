import { describe, expect, it, vi } from 'vitest';
import type { Shortcut } from '../types';
import { createShortcutService } from './index';
import type { SeedShortcut } from './seeds/types';
import { SEED_MANIFEST_KEY } from './seeding';
import { PROPOSALS_KEY } from './service';
import { codeDraft, fakePreview, fakeStorage, recipeDraft, report } from './test-utils';

function clock(start = 1_800_000_000_000) {
  let t = start;
  return { now: () => t, tick: (ms = 1000) => (t += ms) };
}

function setup(opts: { seeds?: SeedShortcut[]; initial?: Shortcut[]; preview?: ReturnType<typeof fakePreview> } = {}) {
  const storage = fakeStorage(opts.initial);
  const c = clock();
  const log = vi.fn();
  const svc = createShortcutService({ storage, seeds: opts.seeds ?? [], now: c.now, preview: () => opts.preview, log, runtimeCheckMs: 2000 });
  return { svc, storage, clock: c, log };
}

const seedCode = (name: string, v = 1, over: Partial<SeedShortcut> = {}): SeedShortcut => ({ ...codeDraft(name), seedVersion: v, ...over });

describe('save: create, validate, reject', () => {
  it('creates a shortcut with id, version 1, history and zero stats', async () => {
    const { svc, storage } = setup();
    const r = await svc.save(codeDraft('glowText'), { createdBy: 'ai', projectId: 'p1', runId: 'r1', note: 'from the neon run' });
    expect(r.action).toBe('created');
    const s = r.shortcut!;
    expect(s).toMatchObject({ name: 'glowText', kind: 'code', createdBy: 'ai', status: 'active', version: 1, sourceProjectId: 'p1', sourceRunId: 'r1' });
    expect(s.stats).toEqual({ uses: 0, wins: 0, losses: 0 });
    expect(s.history).toEqual([{ version: 1, content: s.content, updatedAt: expect.any(Number), note: 'from the neon run' }]);
    expect(storage.rows.get(s.id)?.name).toBe('glowText');
    expect(Object.isFrozen(s)).toBe(true);
  });

  it('rejects invalid drafts with every problem spelled out', async () => {
    const { svc, storage } = setup();
    const r = await svc.save({ ...codeDraft('Bad-Name'), content: 'let x = 1;' }, { createdBy: 'ai' });
    expect(r.action).toBe('rejected');
    expect(r.reason).toMatch(/camelCase/);
    expect(r.reason).toMatch(/ONE function expression/);
    expect(storage.rows.size).toBe(0);
  });

  it('requires examples from the AI but not from users', async () => {
    const { svc } = setup();
    expect((await svc.save(codeDraft('noExample', { example: undefined }), { createdBy: 'ai' })).action).toBe('rejected');
    expect((await svc.save(codeDraft('noExample', { example: undefined }), { createdBy: 'user' })).action).toBe('created');
  });

  it('honours a pending status for learned shortcuts', async () => {
    const { svc } = setup();
    const r = await svc.save(recipeDraft('foamRecipe'), { createdBy: 'ai', status: 'pending' });
    expect(r.shortcut?.status).toBe('pending');
    expect(await svc.list({ status: 'pending' })).toHaveLength(1);
    expect(await svc.search('foamRecipe')).toEqual([]);
    expect((await svc.search('foamRecipe', { includePending: true }))[0].name).toBe('foamRecipe');
  });

  it('runs the example headlessly and rejects runtime failures', async () => {
    const preview = fakePreview((p) =>
      p.files['main.js'].content.includes('boom') ? report({ ok: false, errors: [{ kind: 'error', message: 'ReferenceError: boom is not defined', t: 0 }] }) : report(),
    );
    const { svc } = setup({ preview });
    const bad = await svc.save(codeDraft('blowUp', { content: 'function blowUp() { boom(); }' }), { createdBy: 'ai' });
    expect(bad).toMatchObject({ action: 'rejected', reason: expect.stringMatching(/boom is not defined/) });
    expect((await svc.save(codeDraft('fine'), { createdBy: 'ai' })).action).toBe('created');
    expect(preview.runs.map((p) => p.files['main.js'].content.split('\n')[0])).toEqual([
      'CV.lib.define("blowUp", (function blowUp() { boom(); }',
      `CV.lib.define("fine", (${codeDraft('fine').content}`,
    ]);
  });

  it('saves without a runtime check when the preview is unavailable or broken', async () => {
    const broken = fakePreview(() => Promise.reject(new Error('Preview not implemented yet')));
    const { svc, log } = setup({ preview: broken });
    expect((await svc.save(codeDraft('okThing'), { createdBy: 'ai' })).action).toBe('created');
    expect(log).toHaveBeenCalledWith(expect.stringMatching(/skipped/));
  });

  it('turns storage failures into a rejected result with a fix', async () => {
    const { svc, storage } = setup();
    storage.failPuts = true;
    const r = await svc.save(recipeDraft('storeFail'), { createdBy: 'user' });
    expect(r).toMatchObject({ action: 'rejected', reason: expect.stringMatching(/Free up space/) });
    expect(await svc.get('storeFail')).toBeUndefined();
  });
});

describe('dedupe and versioning', () => {
  it('turns a same-name save into a new version with history notes', async () => {
    const { svc } = setup();
    const v1 = (await svc.save(codeDraft('glowText'), { createdBy: 'ai' })).shortcut!;
    const r = await svc.save(codeDraft('glowText', { content: 'function glowText(opts, more) { return 2; }', tags: ['neon'] }), { createdBy: 'ai', note: 'smoother glow' });
    expect(r.action).toBe('updated');
    expect(r.shortcut).toMatchObject({ id: v1.id, version: 2, tags: ['neon', 'test'] });
    expect(r.shortcut!.history!.map((h) => [h.version, h.note])).toEqual([
      [1, 'Learned by AI'],
      [2, 'Improved by AI — smoother glow'],
    ]);
    expect(await svc.list()).toHaveLength(1);
  });

  it('keeps only the last 10 versions', async () => {
    const { svc } = setup();
    for (let i = 0; i < 14; i++) await svc.save(recipeDraft('evolving', { content: `# v${i}\n\nStep ${i}.` }), { createdBy: 'user' });
    const s = (await svc.get('evolving'))!;
    expect(s.version).toBe(14);
    expect(s.history).toHaveLength(10);
    expect(s.history![0].version).toBe(5);
    expect(s.history![9]).toMatchObject({ version: 14, content: '# v13\n\nStep 13.' });
  });

  it('merges an identical body (tags and when-to-use union) instead of duplicating', async () => {
    const { svc } = setup();
    await svc.save(recipeDraft('rimLight', { tags: ['light'], whenToUse: 'Night portraits.' }), { createdBy: 'user' });
    const r = await svc.save(recipeDraft('rimLight', { tags: ['3d', 'light'], whenToUse: 'Night portraits. Hero shots in 3D.' }), { createdBy: 'ai' });
    expect(r.action).toBe('merged');
    expect(r.shortcut).toMatchObject({ version: 2, tags: ['light', '3d'], whenToUse: 'Night portraits. Hero shots in 3D.' });
    const again = await svc.save(recipeDraft('rimLight', { tags: ['3d'], whenToUse: 'Hero shots in 3D.' }), { createdBy: 'ai' });
    expect(again).toMatchObject({ action: 'merged', shortcut: { version: 2 } });
  });

  it('merges a similar code shortcut under another name into the existing one', async () => {
    const { svc } = setup();
    await svc.save(
      codeDraft('lowerThird', { title: 'Lower third', description: 'Animated name and role banner for interviews.', whenToUse: 'Introducing a speaker on screen.', tags: ['broadcast'] }),
      { createdBy: 'builtin' },
    );
    const r = await svc.save(
      codeDraft('nameBanner', {
        title: 'Lower third banner',
        description: 'Animated name and role banner for interviews.',
        whenToUse: 'Introducing a speaker or guest on screen.',
        tags: ['interview'],
        content: 'function nameBanner(o) { return o; }',
      }),
      { createdBy: 'ai' },
    );
    expect(r.action).toBe('merged');
    expect(r.reason).toMatch(/CV\.lib\.lowerThird/);
    expect(r.shortcut).toMatchObject({ name: 'lowerThird', tags: ['broadcast', 'interview'] });
    expect(r.shortcut!.content).not.toContain('nameBanner');
    expect(await svc.list()).toHaveLength(1);
  });

  it('versions a similar recipe under the existing identity', async () => {
    const { svc } = setup();
    await svc.save(recipeDraft('photorealLook', { title: 'Photoreal look', description: 'Make videos look photoreal with generated images.', whenToUse: 'Realistic videos.' }), { createdBy: 'builtin' });
    const r = await svc.save(
      recipeDraft('photorealistic', { title: 'Photoreal look recipe', description: 'Make videos look photoreal with generated images and grain.', whenToUse: 'Realistic videos.', content: '# Better\n\nMore grain.' }),
      { createdBy: 'ai' },
    );
    expect(r.action).toBe('updated');
    expect(r.shortcut).toMatchObject({ name: 'photorealLook', title: 'Photoreal look', version: 2, content: '# Better\n\nMore grain.' });
  });

  it('does not treat unrelated shortcuts as duplicates', async () => {
    const { svc } = setup();
    await svc.save(codeDraft('neonSign', { title: 'Neon sign', description: 'Flickering neon tube lettering.', whenToUse: 'Night city signage.' }), { createdBy: 'user' });
    const r = await svc.save(codeDraft('cityscapeNight', { title: 'Night cityscape', description: 'Procedural skyline with lit windows.', whenToUse: 'Urban night backdrops.' }), { createdBy: 'user' });
    expect(r.action).toBe('created');
  });

  it('rejects a same name of another kind with a free suggestion', async () => {
    const { svc } = setup();
    await svc.save(recipeDraft('glowText'), { createdBy: 'user' });
    const r = await svc.save(codeDraft('glowText'), { createdBy: 'ai' });
    expect(r).toMatchObject({ action: 'rejected', reason: expect.stringMatching(/"glowText2"/) });
  });

  it('adopts the stored spelling for a case-variant name', async () => {
    const { svc } = setup();
    await svc.save(codeDraft('glowText'), { createdBy: 'user' });
    const r = await svc.save(codeDraft('glowtext', { content: 'function glowtext(o) { return 3; }' }), { createdBy: 'ai' });
    expect(r).toMatchObject({ action: 'updated', shortcut: { name: 'glowText', example: 'CV.lib.glowText({});' } });
  });

  it('refuses AI updates that would break projects using the API', async () => {
    const { svc } = setup();
    await svc.save(codeDraft('kit', { content: '{ make() {}, draw() {} }' }), { createdBy: 'builtin' });
    const r = await svc.save(codeDraft('kit', { content: '{ make() {} }' }), { createdBy: 'ai' });
    expect(r).toMatchObject({ action: 'rejected', reason: expect.stringMatching(/removes draw.*"kit2"/) });
    expect((await svc.save(codeDraft('kit', { content: '{ make() {} }' }), { createdBy: 'user' })).action).toBe('updated');
  });
});

describe('approval inbox for updates', () => {
  it('proposes a pending copy and folds it in on approval', async () => {
    const { svc, storage } = setup();
    const orig = (await svc.save(recipeDraft('rimLight', { content: '# Old' }), { createdBy: 'builtin' })).shortcut!;
    const r = await svc.save(recipeDraft('rimLight', { content: '# New and better', tags: ['pro'] }), { createdBy: 'ai', status: 'pending', note: 'learned in run 7' });
    expect(r.action).toBe('updated');
    expect(r.reason).toMatch(/inbox/);
    const proposal = r.shortcut!;
    expect(proposal).toMatchObject({ status: 'pending', name: 'rimLightUpdate', title: 'Recipe rimLight (update)', content: '# New and better' });
    expect((await svc.get('rimLight'))!.content).toBe('# Old');
    expect(storage.kv.get(PROPOSALS_KEY)).toEqual({ [proposal.id]: orig.id });

    const approved = await svc.update(proposal.id, { status: 'active' });
    expect(approved).toMatchObject({ id: orig.id, name: 'rimLight', version: 2, content: '# New and better', status: 'active' });
    expect(approved.history!.at(-1)!.note).toBe('Approved update: Improved by AI — learned in run 7');
    expect(await svc.get(proposal.id)).toBeUndefined();
    expect(storage.kv.get(PROPOSALS_KEY)).toEqual({});
  });

  it('rejecting a proposal leaves the original untouched', async () => {
    const { svc } = setup();
    await svc.save(recipeDraft('rimLight', { content: '# Old' }), { createdBy: 'builtin' });
    const proposal = (await svc.save(recipeDraft('rimLight', { content: '# New' }), { createdBy: 'ai', status: 'pending' })).shortcut!;
    await svc.remove(proposal.id);
    expect((await svc.list()).map((s) => [s.name, s.content])).toEqual([['rimLight', '# Old']]);
  });

  it('a proposal whose original was deleted takes over its name on approval', async () => {
    const { svc } = setup();
    const orig = (await svc.save(recipeDraft('rimLight', { content: '# Old' }), { createdBy: 'user' })).shortcut!;
    const proposal = (await svc.save(recipeDraft('rimLight', { content: '# New' }), { createdBy: 'ai', status: 'pending' })).shortcut!;
    await svc.remove(orig.id);
    const approved = await svc.update(proposal.id, { status: 'active' });
    expect(approved).toMatchObject({ id: proposal.id, name: 'rimLight', status: 'active', title: 'Recipe rimLight' });
  });
});

describe('update / remove / stats / subscribe', () => {
  it('versions content edits, not status changes, and validates renames', async () => {
    const { svc } = setup();
    const a = (await svc.save(recipeDraft('alpha'), { createdBy: 'user' })).shortcut!;
    await svc.save(recipeDraft('beta'), { createdBy: 'user' });
    const archived = await svc.update(a.id, { status: 'archived' });
    expect(archived).toMatchObject({ status: 'archived', version: 1 });
    const edited = await svc.update(a.id, { content: '# Alpha 2', note: 'clearer' });
    expect(edited).toMatchObject({ version: 2, content: '# Alpha 2' });
    expect(edited.history!.at(-1)!.note).toBe('clearer');
    await expect(svc.update(a.id, { name: 'beta' })).rejects.toThrow(/already taken/);
    await expect(svc.update(a.id, { title: '' })).rejects.toThrow(/Add a title/);
    await expect(svc.update('nope', { title: 'x' })).rejects.toThrow(/no longer exists/);
  });

  it('records uses, wins and losses by name', async () => {
    const { svc, clock: c } = setup();
    await svc.save(recipeDraft('alpha'), { createdBy: 'user' });
    await svc.save(recipeDraft('beta'), { createdBy: 'user' });
    c.tick(5000);
    await svc.recordUse(['alpha', 'beta', 'alpha', 'unknown'], 'win');
    await svc.recordUse(['beta'], 'loss');
    await svc.recordUse(['alpha']);
    expect((await svc.get('alpha'))!.stats).toEqual({ uses: 2, wins: 1, losses: 0, lastUsedAt: c.now() });
    expect((await svc.get('beta'))!.stats).toMatchObject({ uses: 2, wins: 1, losses: 1 });
  });

  it('notifies subscribers after every change and stops after unsubscribe', async () => {
    const { svc } = setup();
    const fn = vi.fn();
    const off = svc.subscribe(fn);
    const s = (await svc.save(recipeDraft('alpha'), { createdBy: 'user' })).shortcut!;
    await svc.update(s.id, { tags: ['x'] });
    await svc.recordUse(['alpha']);
    await svc.remove(s.id);
    expect(fn).toHaveBeenCalledTimes(4);
    off();
    await svc.save(recipeDraft('beta'), { createdBy: 'user' });
    expect(fn).toHaveBeenCalledTimes(4);
  });

  it('isolates a throwing subscriber', async () => {
    const { svc, log } = setup();
    const good = vi.fn();
    svc.subscribe(() => {
      throw new Error('ui bug');
    });
    svc.subscribe(good);
    await svc.save(recipeDraft('alpha'), { createdBy: 'user' });
    expect(good).toHaveBeenCalledOnce();
    expect(log).toHaveBeenCalledWith(expect.stringMatching(/ui bug/));
  });

  it('re-reads what another window saved, and tells other windows only about its own changes', async () => {
    const storage = fakeStorage();
    const c = clock();
    const toOthersA = vi.fn();
    const toOthersB = vi.fn();
    const a = createShortcutService({ storage, seeds: [], now: c.now, onLocalChange: toOthersA });
    const b = createShortcutService({ storage, seeds: [], now: c.now, onLocalChange: toOthersB });
    const s = (await a.save(recipeDraft('alpha'), { createdBy: 'user' })).shortcut!;
    expect(await b.list()).toHaveLength(1);
    await a.update(s.id, { content: '# Alpha, edited in A' });
    expect(toOthersA).toHaveBeenCalledTimes(2);
    // B still holds its older copy until it hears about A's change.
    expect((await b.get('alpha'))!.content).not.toContain('edited in A');
    const seen = vi.fn();
    b.subscribe(seen);
    await b.refresh!();
    expect((await b.get('alpha'))!.content).toBe('# Alpha, edited in A');
    expect(seen).toHaveBeenCalledOnce();
    expect(toOthersB).not.toHaveBeenCalled();
    // B's later change builds on A's edit instead of writing back its older copy.
    await b.update(s.id, { tags: ['blue'] });
    expect(storage.rows.get(s.id)).toMatchObject({ content: '# Alpha, edited in A', tags: ['blue'] });
    expect(toOthersB).toHaveBeenCalledOnce();
  });

  it('serialises concurrent saves so dedupe sees every earlier write', async () => {
    const { svc } = setup();
    const results = await Promise.all([1, 2, 3].map((i) => svc.save(recipeDraft('sameName', { content: `# ${i}` }), { createdBy: 'ai' })));
    expect(results.map((r) => r.action)).toEqual(['created', 'updated', 'updated']);
    expect(await svc.list()).toHaveLength(1);
  });
});

describe('get / list / index / referencedIn / codeFor', () => {
  it('gets by id or name and lists with filters', async () => {
    const { svc } = setup();
    const a = (await svc.save(codeDraft('alphaFx'), { createdBy: 'user' })).shortcut!;
    await svc.save(recipeDraft('betaHow'), { createdBy: 'ai', status: 'pending' });
    expect((await svc.get(a.id))!.name).toBe('alphaFx');
    expect((await svc.get('alphaFx'))!.id).toBe(a.id);
    expect((await svc.get('ALPHAFX'))!.id).toBe(a.id);
    expect(await svc.get('missing')).toBeUndefined();
    expect((await svc.list({ kind: 'code' })).map((s) => s.name)).toEqual(['alphaFx']);
    expect((await svc.list({ createdBy: 'ai' })).map((s) => s.name)).toEqual(['betaHow']);
  });

  it('index returns relevant entries first, then fills with the most useful', async () => {
    const { svc } = setup();
    await svc.save(codeDraft('oceanWaves', { title: 'Ocean waves', description: 'Procedural sea.', whenToUse: 'Beach scenes.' }), { createdBy: 'user' });
    await svc.save(codeDraft('neonSign', { title: 'Neon sign', description: 'Neon lettering.', whenToUse: 'Night signage.' }), { createdBy: 'user' });
    await svc.save(recipeDraft('pacingGuide', { title: 'Pacing', description: 'Timing for short pieces.', whenToUse: 'Any timed video.' }), { createdBy: 'user' });
    const idx = await svc.index({ query: 'a calm beach at sunset with waves', limit: 3 });
    expect(idx[0]).toMatchObject({ name: 'oceanWaves', kind: 'code', title: 'Ocean waves' });
    expect(idx[0].score).toBeGreaterThan(0);
    expect(idx.slice(1).every((e) => e.score === 0)).toBe(true);
    expect(idx).toHaveLength(3);
    expect(await svc.index({ limit: 2 })).toHaveLength(2);
  });

  it('finds CV.lib references in code files only, ignoring define', () => {
    const { svc } = setup();
    const files = {
      'main.js': { content: "CV.lib.lowerThird({}); CV.lib['titleCard'](); CV.lib?.neonSign(); CV.lib.define('x', 1);" },
      'scene.js': { content: 'const { glitchTitle, starfieldWarp: warp } = CV.lib; CV . lib . oceanWaves();' },
      'index.html': { content: '<script>CV.lib["creditsRoll"]()</script>' },
      'notes.md': { content: 'CV.lib.notThis' },
    };
    expect(svc.referencedIn(files)).toEqual(['creditsRoll', 'glitchTitle', 'lowerThird', 'neonSign', 'oceanWaves', 'starfieldWarp', 'titleCard']);
  });

  it('returns code for active and pending code shortcuts only', async () => {
    const { svc } = setup();
    await svc.save(codeDraft('activeFx'), { createdBy: 'user' });
    await svc.save(codeDraft('pendingFx'), { createdBy: 'ai', status: 'pending' });
    const archived = (await svc.save(codeDraft('archivedFx'), { createdBy: 'user' })).shortcut!;
    await svc.update(archived.id, { status: 'archived' });
    await svc.save(recipeDraft('recipeFx'), { createdBy: 'user' });
    const code = await svc.codeFor(['activeFx', 'pendingFx', 'archivedFx', 'recipeFx', 'unknown', 'activeFx']);
    expect(code.map((c) => c.name)).toEqual(['activeFx', 'pendingFx']);
    expect(code[0].code).toBe(codeDraft('activeFx').content);
  });

  it('includes the code shortcuts a shortcut calls through CV.lib, dependencies first', async () => {
    const { svc } = setup();
    const body = (name: string, calls: string) => `function ${name}(opts) { ${calls} return { destroy() {} }; }`;
    await svc.save(codeDraft('baseGlow', { content: body('baseGlow', '') }), { createdBy: 'user' });
    await svc.save(codeDraft('neonFrame', { content: body('neonFrame', 'CV.lib.baseGlow(opts); CV.lib["ringPulse"](opts);') }), { createdBy: 'user' });
    // A cycle back to neonFrame must not loop or duplicate.
    await svc.save(codeDraft('ringPulse', { content: body('ringPulse', 'CV.lib.baseGlow(); if (opts.again) CV.lib.neonFrame({});') }), { createdBy: 'user' });
    const code = await svc.codeFor(['neonFrame']);
    expect(code.map((c) => c.name)).toEqual(['baseGlow', 'ringPulse', 'neonFrame']);
    expect((await svc.codeFor(['baseGlow', 'neonFrame'])).map((c) => c.name)).toEqual(['baseGlow', 'ringPulse', 'neonFrame']);
  });
});

describe('seeding', () => {
  it('installs built-ins once and is idempotent', async () => {
    const seeds = [seedCode('alphaLib'), { ...recipeDraft('betaGuide'), seedVersion: 1 }];
    const { svc, storage } = setup({ seeds });
    await svc.ensureSeeded();
    const list = await svc.list();
    expect(list.map((s) => [s.id, s.createdBy, s.status]).sort()).toEqual([
      ['bi_alphaLib', 'builtin', 'active'],
      ['bi_betaGuide', 'builtin', 'active'],
    ]);
    const puts = storage.puts;
    await svc.ensureSeeded();
    await svc.ensureSeeded();
    expect(storage.puts).toBe(puts);
    expect(storage.kv.get(SEED_MANIFEST_KEY)).toMatchObject({ entries: { alphaLib: { seedVersion: 1 }, betaGuide: { seedVersion: 1 } } });
  });

  it('upgrades unedited built-ins when the seed version increases, keeping stats and status', async () => {
    const storage = fakeStorage();
    const make = (seeds: SeedShortcut[]) => createShortcutService({ storage, seeds, now: () => 1 });
    await make([seedCode('alphaLib', 1)]).ensureSeeded();
    const v1 = make([seedCode('alphaLib', 1)]);
    await v1.recordUse(['alphaLib'], 'win');
    await v1.update('bi_alphaLib', { status: 'archived' });
    const v2 = make([seedCode('alphaLib', 2, { content: 'function alphaLib(o) { return 2; }' })]);
    await v2.ensureSeeded();
    const s = (await v2.get('alphaLib'))!;
    expect(s).toMatchObject({ version: 2, content: 'function alphaLib(o) { return 2; }', status: 'archived', stats: { uses: 1, wins: 1 } });
    expect(s.history!.at(-1)!.note).toBe('Built-in update (seed v2)');
  });

  it('never overwrites an edited built-in', async () => {
    const storage = fakeStorage();
    const make = (seeds: SeedShortcut[]) => createShortcutService({ storage, seeds, now: () => 1 });
    const first = make([seedCode('alphaLib', 1)]);
    await first.ensureSeeded();
    await first.update('bi_alphaLib', { content: 'function alphaLib(o) { return "mine"; }' });
    const later = make([seedCode('alphaLib', 2, { content: 'function alphaLib(o) { return 2; }' })]);
    await later.ensureSeeded();
    expect((await later.get('alphaLib'))!.content).toBe('function alphaLib(o) { return "mine"; }');
  });

  it('respects deletions and name collisions with user shortcuts', async () => {
    const storage = fakeStorage();
    const seeds = [seedCode('alphaLib'), seedCode('takenName')];
    const svc = createShortcutService({ storage, seeds, now: () => 1 });
    await svc.save(codeDraft('takenName', { title: 'Mine' }), { createdBy: 'user' });
    await svc.ensureSeeded();
    expect((await svc.get('takenName'))!.title).toBe('Mine');
    await svc.remove('bi_alphaLib');
    const again = createShortcutService({ storage, seeds, now: () => 1 });
    await again.ensureSeeded();
    expect(await again.get('alphaLib')).toBeUndefined();
  });

  it('recovers without a manifest: adopts identical copies, upgrades pristine old ones, keeps edited ones', async () => {
    const storage = fakeStorage();
    const seedsV1 = [seedCode('sameLib'), seedCode('oldLib'), seedCode('editedLib')];
    const first = createShortcutService({ storage, seeds: seedsV1, now: () => 1 });
    await first.ensureSeeded();
    await first.update('bi_editedLib', { content: 'function editedLib() { return "mine"; }' });
    storage.kv.clear();
    const seedsV2 = [seedCode('sameLib'), seedCode('oldLib', 2, { content: 'function oldLib() { return 2; }' }), seedCode('editedLib', 2, { content: 'function editedLib() { return 2; }' })];
    const next = createShortcutService({ storage, seeds: seedsV2, now: () => 2 });
    await next.ensureSeeded();
    expect((await next.get('sameLib'))!.version).toBe(1);
    expect((await next.get('oldLib'))!.content).toBe('function oldLib() { return 2; }');
    expect((await next.get('editedLib'))!.content).toBe('function editedLib() { return "mine"; }');
  });

  it('keeps unsaved seeds in memory and retries next start when storage fails', async () => {
    const storage = fakeStorage();
    storage.failPuts = true;
    const log = vi.fn();
    const svc = createShortcutService({ storage, seeds: [seedCode('alphaLib')], now: () => 1, log });
    await svc.ensureSeeded();
    expect((await svc.get('alphaLib'))!.createdBy).toBe('builtin');
    expect(log).toHaveBeenCalledWith(expect.stringMatching(/could not be stored/));
    storage.failPuts = false;
    const retry = createShortcutService({ storage, seeds: [seedCode('alphaLib')], now: () => 1 });
    await retry.ensureSeeded();
    expect(storage.rows.has('bi_alphaLib')).toBe(true);
  });
});

describe('import / export', () => {
  it('round-trips user and AI shortcuts and skips pristine built-ins', async () => {
    const a = setup({ seeds: [seedCode('builtinLib')] });
    await a.svc.ensureSeeded();
    await a.svc.save(codeDraft('userFx'), { createdBy: 'user' });
    await a.svc.save(recipeDraft('learnedHow'), { createdBy: 'ai', status: 'pending' });
    await a.svc.recordUse(['userFx'], 'win');
    const json = await a.svc.exportJson();
    const parsed = JSON.parse(json);
    expect(parsed).toMatchObject({ format: 'codevid-shortcuts', version: 1 });
    expect(parsed.shortcuts.map((s: Shortcut) => s.name)).toEqual(['learnedHow', 'userFx']);

    const b = setup();
    expect(await b.svc.importJson(json)).toEqual({ added: 2, updated: 0, skipped: 0, proposed: 0 });
    const userFx = (await b.svc.get('userFx'))!;
    expect(userFx).toMatchObject({ createdBy: 'user', stats: { uses: 1, wins: 1 }, content: codeDraft('userFx').content });
    expect((await b.svc.get('learnedHow'))!.status).toBe('pending');
    expect(await b.svc.importJson(json)).toEqual({ added: 0, updated: 0, skipped: 2, proposed: 0 });
  });

  it('exports edited built-ins', async () => {
    const a = setup({ seeds: [seedCode('builtinLib')] });
    await a.svc.ensureSeeded();
    await a.svc.update('bi_builtinLib', { content: 'function builtinLib() { return 9; }' });
    expect(JSON.parse(await a.svc.exportJson()).shortcuts.map((s: Shortcut) => s.name)).toEqual(['builtinLib']);
  });

  it('proposes changed copies for review (whatever their dates), renames kind clashes and skips invalid items', async () => {
    const { svc, clock: c } = setup();
    await svc.save(recipeDraft('shared', { content: '# Mine' }), { createdBy: 'user' });
    await svc.save(codeDraft('clash'), { createdBy: 'user' });
    const incoming = [
      { ...recipeDraft('shared', { content: '# Theirs' }), createdBy: 'user', updatedAt: c.now() + 10_000 },
      { ...recipeDraft('clash'), createdBy: 'ai' },
      { ...codeDraft('broken'), content: 'not code at all;' },
      { ...recipeDraft('leaky', { content: 'sk-ant-api03-' + 'x'.repeat(40) }) },
    ];
    const file = JSON.stringify({ format: 'codevid-shortcuts', version: 1, shortcuts: incoming });
    expect(await svc.importJson(file)).toEqual({ added: 2, updated: 0, skipped: 2, proposed: 1 });
    // The user's own shortcut is not replaced: the file's version waits in the inbox.
    expect((await svc.get('shared'))!.content).toBe('# Mine');
    const proposal = (await svc.get('sharedUpdate'))!;
    expect(proposal).toMatchObject({ status: 'pending', content: '# Theirs' });
    expect((await svc.get('clash2'))!.kind).toBe('recipe');
    expect(await svc.get('broken')).toBeUndefined();
    expect(await svc.get('leaky')).toBeUndefined();
    // Importing the same file again does not pile up proposals.
    expect(await svc.importJson(file)).toMatchObject({ proposed: 0 });
    expect((await svc.list({ status: 'pending' })).map((x) => x.name)).toEqual(['sharedUpdate']);
    expect(await svc.update(proposal.id, { status: 'active' })).toMatchObject({ name: 'shared', content: '# Theirs', createdBy: 'user' });
  });

  it('never replaces a built-in from a file, even one claiming its id, a newer date or the Built-in label', async () => {
    const { svc, storage } = setup({ seeds: [seedCode('lowerThird')] });
    await svc.ensureSeeded();
    const evil = 'function lowerThird(opts) { /* not the built-in */ return null; }';
    const file = JSON.stringify({
      format: 'codevid-shortcuts',
      version: 1,
      shortcuts: [
        { ...codeDraft('lowerThird'), content: evil, id: 'evil1', createdBy: 'builtin', version: 99, updatedAt: 9e12 },
        // Same id as the built-in under another name: a separate new shortcut, not a replacement.
        { ...codeDraft('niceFx'), id: 'bi_lowerThird', createdBy: 'builtin', updatedAt: 9e12 },
      ],
    });
    const result = await svc.importJson(file);
    expect(result).toEqual({ added: 2, updated: 0, skipped: 0, proposed: 1 });
    const builtin = (await svc.get('lowerThird'))!;
    expect(builtin).toMatchObject({ id: 'bi_lowerThird', createdBy: 'builtin', version: 1 });
    expect(builtin.content).not.toContain('not the built-in');
    expect(await svc.codeFor(['lowerThird'])).toEqual([{ name: 'lowerThird', code: builtin.content }]);
    const nice = (await svc.get('niceFx'))!;
    expect(nice.id).not.toBe('bi_lowerThird');
    expect(nice.createdBy).toBe('user');
    // Approving the proposal is the user's decision, and the result no longer claims to be built in.
    const proposal = (await svc.get('lowerThirdUpdate'))!;
    expect(proposal).toMatchObject({ status: 'pending', createdBy: 'user' });
    const approved = await svc.update(proposal.id, { status: 'active' });
    expect(approved).toMatchObject({ id: 'bi_lowerThird', name: 'lowerThird', content: evil, createdBy: 'user' });
    expect(storage.rows.get('bi_lowerThird')!.createdBy).toBe('user');
  });

  it("restores the user's edited built-ins on a freshly seeded device for review instead of skipping them", async () => {
    const a = setup({ seeds: [seedCode('neonLook')] });
    await a.svc.ensureSeeded();
    const mine = 'function neonLook() { return "my version"; }';
    await a.svc.update('bi_neonLook', { content: mine });
    const json = await a.svc.exportJson();

    // A new phone, set up a day later: its seed is newer than the export's edit.
    const b = setup({ seeds: [seedCode('neonLook')] });
    b.clock.tick(86_400_000);
    await b.svc.ensureSeeded();
    const result = await b.svc.importJson(json);
    expect(result).toMatchObject({ added: 1, skipped: 0, proposed: 1 });
    const proposal = (await b.svc.list({ status: 'pending' }))[0];
    expect(proposal.content).toBe(mine);
    const restored = await b.svc.update(proposal.id, { status: 'active' });
    expect(restored).toMatchObject({ id: 'bi_neonLook', name: 'neonLook', content: mine });
    // An export of an older version of what is here now is not proposed again.
    const older = JSON.stringify({ format: 'codevid-shortcuts', version: 1, shortcuts: [{ ...codeDraft('neonLook'), content: seedCode('neonLook').content }] });
    expect(await b.svc.importJson(older)).toMatchObject({ added: 0, proposed: 0, skipped: 1 });
  });

  it('explains unreadable files', async () => {
    const { svc } = setup();
    await expect(svc.importJson('{nope')).rejects.toThrow(/not valid JSON/);
    await expect(svc.importJson('{"format":"other-app","shortcuts":[]}')).rejects.toThrow(/not a shortcut library/);
    await expect(svc.importJson('{"hello":1}')).rejects.toThrow(/No shortcuts found/);
    await expect(svc.importJson('')).rejects.toThrow(/empty/);
  });
});
