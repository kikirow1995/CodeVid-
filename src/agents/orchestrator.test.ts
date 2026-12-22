import { describe, expect, it } from 'vitest';
import type { AgentRunSpec, CompleteRequest, CompleteResult } from '../services';
import type { ChatMessage, ProjectFile, RunState } from '../types';
import { createOrchestrator } from './orchestrator';
import {
  API_CAPS,
  APP_CAPS,
  FakeConnection,
  type Step,
  agentResult,
  completeResult,
  headlessReport,
  makeHarness,
  makeProject,
  makeRequest,
  makeSettings,
  playAgent,
  playInline,
  schemaKind,
} from './testing/fakes';
import { utf8Bytes } from './util';

const INDEX_HTML = '<!doctype html>\n<html>\n<head><meta charset="utf-8"></head>\n<body>\n<script src="main.js"></script>\n</body>\n</html>\n';
const MAIN_JS = "CV.start(async () => {\n  const title = CV.text.create('NEON DRIVE', { size: 160 });\n  title.alpha = 1;\n});\n";
const NEEDS = { threeD: false, game: false, voice: false, music: true, sfx: true, realisticMedia: false };
const API_KEY = 'sk-ant-test-key-0123456789';

/** Structured answers for the one-shot calls (router, plan, review, librarian, title). */
function answers(o: { router?: object; plan?: object; review?: object; librarian?: object; title?: string } = {}) {
  return (req: CompleteRequest): CompleteResult => {
    switch (schemaKind(req)) {
      case 'router':
        return completeResult(o.router ?? { kind: 'graphic', complexity: 'simple', agents: 1, needs: NEEDS, explanation: 'A neon synthwave title animation.' });
      case 'plan':
        return completeResult(o.plan ?? {}, 'claude-opus-5-5');
      case 'review':
        return completeResult(o.review ?? { pass: true, score: 8, issues: [], summary: 'Bold and readable.' }, 'claude-opus-5-5');
      case 'librarian':
        return completeResult(o.librarian ?? { shortcuts: [] }, 'claude-sonnet-5-5');
      case 'title':
        return { text: o.title ?? 'Neon Drive', usage: { input: 50, output: 5, cacheRead: 0, cacheWrite: 0 }, modelUsed: 'claude-haiku-5-5', stopReason: 'end_turn' };
      default:
        return completeResult({});
    }
  };
}

async function waitFor(cond: () => boolean, ms = 3000): Promise<void> {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > ms) throw new Error('timed out waiting for a condition');
    await new Promise((r) => setTimeout(r, 5));
  }
}

function textOf(spec: AgentRunSpec): string {
  return spec.messages.map((m) => (typeof m.content === 'string' ? m.content : m.content.map((b) => (b.type === 'text' ? b.text : '')).join('\n'))).join('\n');
}

const BUILD_STEPS: Step[] = [
  { text: 'Setting up the title card.' },
  { tool: 'write_file', input: { path: 'index.html', content: INDEX_HTML } },
  { tool: 'write_file', input: { path: 'main.js', content: MAIN_JS } },
];

describe('orchestrator: single agent (API)', () => {
  it('builds, tests, learns and finishes with one reply, a version and usage', async () => {
    const project = makeProject();
    const librarian = {
      shortcuts: [
        {
          name: 'neonGlowTitle',
          kind: 'recipe',
          title: 'Neon glow title',
          description: 'Layered glow for neon titles.',
          whenToUse: 'Neon or synthwave titles.',
          tags: ['Neon', 'text'],
          content: '# Neon glow\nStack three copies of the text with growing blur.',
        },
      ],
    };
    const connection = new FakeConnection(API_CAPS, (spec) => playAgent(spec, [...BUILD_STEPS, { tool: 'run_preview', input: {} }], 'Your neon title is ready — press play.'), answers({ librarian }));
    const h = makeHarness({ project, connection });
    const updates: RunState[] = [];
    const orchestrator = createOrchestrator(h.deps);
    const handle = orchestrator.start(makeRequest(project), { onUpdate: (r) => updates.push(r) });
    expect(orchestrator.active()).toEqual([handle.id]);
    const final = await handle.done;

    expect(final.status).toBe('done');
    expect(final.error).toBeUndefined();
    const p = h.projects.get(project.id)!;
    expect(Object.keys(p.files).sort()).toEqual(['index.html', 'main.js']);

    // One builder session with the full tool set; the API key never reaches a prompt.
    expect(connection.agentCalls).toHaveLength(1);
    const spec = connection.agentCalls[0];
    expect(spec.role).toBe('builder');
    expect(spec.maxTurns).toBe(40);
    expect(spec.tools.map((t) => t.name)).toEqual(expect.arrayContaining(['write_file', 'edit_file', 'read_file', 'list_files', 'run_preview', 'set_project_meta', 'search_shortcuts', 'get_shortcut', 'save_shortcut']));
    expect(spec.tools.some((t) => t.name.startsWith('generate_'))).toBe(false);
    expect(`${spec.system}${textOf(spec)}`).not.toContain(API_KEY);
    for (const req of connection.completeCalls) expect(JSON.stringify(req.prompt)).not.toContain(API_KEY);

    // QA: headless check, screenshots and a passing vision review.
    expect(h.preview.calls.length).toBeGreaterThanOrEqual(2); // the agent's run_preview + QA
    expect(final.qa?.ok).toBe(true);
    expect(final.qa?.screenshots.length).toBeGreaterThan(0);
    expect(final.qa?.screenshots[0]).toMatch(/^data:image\/jpeg;base64,/);
    expect(final.qa?.review?.pass).toBe(true);
    expect(connection.completeCalls.some((r) => schemaKind(r) === 'review')).toBe(true);

    // Learning: the librarian's entry is cleaned and saved as active.
    expect(h.shortcuts.saved).toHaveLength(1);
    expect(h.shortcuts.saved[0].origin).toMatchObject({ createdBy: 'ai', projectId: project.id, runId: handle.id, status: 'active' });
    expect(h.shortcuts.saved[0].draft.tags).toEqual(['neon', 'text']);
    expect(final.learnedShortcuts).toHaveLength(1);

    // Finish: version, thumbnail, title, exactly one assistant reply.
    expect(p.versions).toHaveLength(1);
    expect(p.versions[0].runId).toBe(handle.id);
    expect(p.thumbnail).toMatch(/^data:image\//);
    expect(p.title).toBe('Neon Drive');
    const replies = p.messages.filter((m) => m.role === 'assistant');
    expect(replies).toHaveLength(1);
    expect(replies[0]).toMatchObject({ runId: handle.id, text: 'Your neon title is ready — press play.' });
    expect(final.summary).toBe(replies[0].text);

    // Usage and cost (all models priced, usage reported).
    expect(final.usage.input).toBeGreaterThan(0);
    expect(final.costUsd).toBeGreaterThan(0);

    // Bookkeeping.
    expect(h.projects.runs.at(-1)?.status).toBe('done');
    expect(h.activeChanges).toEqual([true, false]);
    expect(orchestrator.active()).toEqual([]);
    expect(updates[0].status).toBe('routing');
    expect(updates.at(-1)?.status).toBe('done');
    expect(final.decision?.kind).toBe('graphic');
    expect(final.agents.map((a) => a.role)).toEqual(expect.arrayContaining(['router', 'builder', 'qa', 'librarian']));
    expect(final.agents.every((a) => a.status === 'done')).toBe(true);
    // Snapshots handed to onUpdate are never mutated afterwards.
    const frozen = JSON.stringify(updates[0]);
    expect(JSON.stringify(updates[0])).toBe(frozen);
    expect(updates[0]).not.toBe(updates.at(-1));
  });

  it('keeps a version of hand-edited files before changing them', async () => {
    const edited = { 'main.js': { path: 'main.js', content: '// my own edit\n', updatedAt: 2 } };
    const project = makeProject({ title: 'Mine', files: edited, versions: [{ id: 'v0', createdAt: 1, label: 'First run', files: { 'main.js': { path: 'main.js', content: '// generated\n', updatedAt: 1 } } }] });
    const connection = new FakeConnection(API_CAPS, (spec) => playAgent(spec, BUILD_STEPS, 'Updated.'), answers());
    const h = makeHarness({ project, connection });
    const final = await createOrchestrator(h.deps).start(makeRequest(project, { prompt: 'Make it purple' })).done;
    expect(final.status).toBe('done');
    const versions = h.projects.get(project.id)!.versions;
    expect(versions.map((v) => v.label)).toEqual(['First run', 'Before: Make it purple', 'Make it purple']);
    expect(versions[1].files['main.js'].content).toBe('// my own edit\n');
    // Nothing to keep when the latest version already holds the files.
    const again = await createOrchestrator(h.deps).start(makeRequest(project, { prompt: 'Again' })).done;
    expect(again.status).toBe('done');
    expect(h.projects.get(project.id)!.versions.map((v) => v.label).slice(3)).toEqual(['Again']);
  });

  it('fails with a friendly, key-free error when the builder cannot start', async () => {
    const project = makeProject();
    const connection = new FakeConnection(
      API_CAPS,
      (spec) => agentResult(spec, { stopReason: 'error', text: '', fullText: '', error: `Invalid x-api-key ${API_KEY}. Check your API key in Settings.` }),
      answers(),
    );
    const h = makeHarness({ project, connection });
    const final = await createOrchestrator(h.deps).start(makeRequest(project)).done;
    expect(final.status).toBe('error');
    expect(final.error).toContain('Check your API key in Settings');
    expect(JSON.stringify(final)).not.toContain(API_KEY);
    expect(h.projects.runs.at(-1)?.status).toBe('error');
    expect(h.projects.get(project.id)!.messages.filter((m) => m.role === 'assistant')).toHaveLength(0);
  });

  it('saves no shortcuts when learning from builds is off', async () => {
    const project = makeProject();
    const connection = new FakeConnection(API_CAPS, (spec) => playAgent(spec, BUILD_STEPS, 'Done.'), answers());
    const h = makeHarness({ project, connection, settings: makeSettings({ learning: { autoLearn: false } }) });
    const final = await createOrchestrator(h.deps).start(makeRequest(project)).done;
    expect(final.status).toBe('done');
    const spec = connection.agentCalls[0];
    expect(spec.tools.map((t) => t.name)).toEqual(expect.arrayContaining(['search_shortcuts', 'get_shortcut']));
    expect(spec.tools.map((t) => t.name)).not.toContain('save_shortcut');
    expect(spec.system).not.toContain('save_shortcut');
    expect(h.shortcuts.saved).toHaveLength(0);
    expect(final.learnedShortcuts).toHaveLength(0);
  });

  it('asks to connect Claude when there is no connection', async () => {
    const project = makeProject();
    const h = makeHarness({ project, connection: new FakeConnection(API_CAPS, (spec) => agentResult(spec)) });
    h.deps.getConnection = () => null;
    const orchestrator = createOrchestrator(h.deps);
    const a = orchestrator.start(makeRequest(project));
    const b = orchestrator.start(makeRequest(project));
    const [ra, rb] = await Promise.all([a.done, b.done]);
    for (const r of [ra, rb]) {
      expect(r.status).toBe('error');
      expect(r.error).toMatch(/Connect Claude in Settings/);
    }
    // Two overlapping runs: active once, inactive once.
    expect(h.activeChanges).toEqual([true, false]);
  });
});

describe('orchestrator: team (API)', () => {
  it('plans, runs workers in parallel on their own files respecting dependencies, then integrates', async () => {
    const project = makeProject();
    const plan = {
      title: 'Neon Nights',
      summary: 'Three parts wired together by the integrator.',
      contract: 'window.APP = { scenes, audio, captions }',
      tasks: [
        { id: 'scenes', role: 'visual', title: 'Scenes', instructions: 'Build the scenes in scenes.js.', files: ['scenes.js'], dependsOn: [] },
        { id: 'sound', role: 'audio', title: 'Sound', instructions: 'Music and effects in audio.js.', files: ['audio.js'], dependsOn: [] },
        { id: 'words', role: 'writer', title: 'Captions', instructions: 'Captions in captions.js.', files: ['captions.js'], dependsOn: ['scenes'] },
      ],
    };
    let running = 0;
    let peak = 0;
    const order: string[] = [];
    let scenesExistedForWriter = false;
    const files = () => h.projects.get(project.id)!.files;
    const connection = new FakeConnection(
      API_CAPS,
      async (spec) => {
        order.push(`start:${spec.role}`);
        running++;
        peak = Math.max(peak, running);
        await new Promise((r) => setTimeout(r, 15));
        try {
          switch (spec.role) {
            case 'visual':
              return await playAgent(
                spec,
                [
                  { tool: 'write_file', input: { path: 'scenes.js', content: 'window.APP = window.APP || {};\nAPP.scenes = [];\n' } },
                  { tool: 'write_file', input: { path: 'main.js', content: '// not my file\n' } },
                ],
                'Scenes ready as APP.scenes.',
              );
            case 'audio':
              return await playAgent(spec, [{ tool: 'write_file', input: { path: 'audio.js', content: 'window.APP = window.APP || {};\nAPP.audio = {};\n' } }], 'Audio ready as APP.audio.');
            case 'writer':
              scenesExistedForWriter = !!files()['scenes.js'];
              return await playAgent(spec, [{ tool: 'write_file', input: { path: 'captions.js', content: 'window.APP = window.APP || {};\nAPP.captions = [];\n' } }], 'Captions ready.');
            default:
              return await playAgent(
                spec,
                [
                  { tool: 'write_file', input: { path: 'index.html', content: INDEX_HTML.replace('<script src="main.js">', '<script src="scenes.js"></script>\n<script src="audio.js"></script>\n<script src="captions.js"></script>\n<script src="main.js">') } },
                  { tool: 'write_file', input: { path: 'main.js', content: MAIN_JS } },
                ],
                'All three parts are wired together.',
              );
          }
        } finally {
          running--;
          order.push(`end:${spec.role}`);
        }
      },
      answers({ router: { kind: 'video', complexity: 'moderate', agents: 3, needs: NEEDS, explanation: 'A three-part neon promo.' }, plan }),
    );
    const h = makeHarness({ project, connection });
    const final = await createOrchestrator(h.deps).start(makeRequest(project)).done;

    expect(final.status).toBe('done');
    expect(final.decision?.agents).toBe(3);
    expect(final.plan?.tasks.map((t) => t.id)).toEqual(['scenes', 'sound', 'words']);
    expect(Object.keys(files()).sort()).toEqual(['audio.js', 'captions.js', 'index.html', 'main.js', 'scenes.js']);
    expect(files()['main.js'].content).toBe(MAIN_JS);

    // Ownership: the visual worker could not write main.js.
    const visual = final.agents.find((a) => a.role === 'visual')!;
    const denied = visual.toolCalls.find((c) => c.name === 'write_file' && c.status === 'error');
    expect(denied?.inputPreview).toContain('main.js');

    // Scheduling: independent workers overlapped, the writer waited for the scenes, the integrator for everyone.
    expect(peak).toBeGreaterThanOrEqual(2);
    expect(scenesExistedForWriter).toBe(true);
    expect(order.indexOf('start:writer')).toBeGreaterThan(order.indexOf('end:visual'));
    const integratorStart = order.indexOf('start:integrator');
    for (const role of ['visual', 'audio', 'writer']) expect(integratorStart).toBeGreaterThan(order.indexOf(`end:${role}`));

    // Sessions: workers get 25 turns and no project-meta tool; the integrator sees the reports.
    const workerSpecs = connection.agentCalls.filter((s) => ['visual', 'audio', 'writer'].includes(s.role));
    expect(workerSpecs).toHaveLength(3);
    for (const s of workerSpecs) {
      expect(s.maxTurns).toBe(25);
      expect(s.tools.some((t) => t.name === 'set_project_meta' || t.name === 'run_preview')).toBe(false);
      expect(s.system).toContain('the integrator runs the whole piece');
    }
    const integrator = connection.agentCalls.find((s) => s.role === 'integrator')!;
    expect(integrator.maxTurns).toBe(25);
    expect(textOf(integrator)).toContain('Scenes ready as APP.scenes.');
    expect(final.agents.find((a) => a.role === 'director')?.status).toBe('done');
    expect(h.projects.get(project.id)!.title).toBe('Neon Nights');
  });

  it('shows workers stopped with the run as stopped, not failed', async () => {
    const project = makeProject();
    const plan = {
      title: 'Neon Nights',
      summary: 'Two parts.',
      contract: 'window.APP = { scenes, audio }',
      tasks: [
        { id: 'scenes', role: 'visual', title: 'Scenes', instructions: 'Scenes in scenes.js.', files: ['scenes.js'], dependsOn: [] },
        { id: 'sound', role: 'audio', title: 'Sound', instructions: 'Audio in audio.js.', files: ['audio.js'], dependsOn: [] },
      ],
    };
    const connection = new FakeConnection(
      API_CAPS,
      (spec) => new Promise((resolve) => spec.signal.addEventListener('abort', () => resolve(agentResult(spec, { stopReason: 'cancelled', text: '' })), { once: true })),
      answers({ router: { kind: 'video', complexity: 'moderate', agents: 2, needs: NEEDS, explanation: 'A two-part promo.' }, plan }),
    );
    const h = makeHarness({ project, connection });
    const handle = createOrchestrator(h.deps).start(makeRequest(project));
    await waitFor(() => connection.agentCalls.length === 2);
    handle.cancel();
    const final = await handle.done;
    expect(final.status).toBe('cancelled');
    const workers = final.agents.filter((a) => a.role === 'visual' || a.role === 'audio');
    expect(workers.map((a) => [a.role, a.status, a.error])).toEqual([
      ['visual', 'cancelled', undefined],
      ['audio', 'cancelled', undefined],
    ]);
  });

  it('falls back to a single builder when the plan is unusable', async () => {
    const project = makeProject();
    const connection = new FakeConnection(
      API_CAPS,
      (spec) => playAgent(spec, BUILD_STEPS, 'Built it.'),
      answers({ router: { kind: 'video', complexity: 'moderate', agents: 3, needs: NEEDS, explanation: 'A promo.' }, plan: { title: 'x', summary: '', contract: '', tasks: [] } }),
    );
    const h = makeHarness({ project, connection });
    const final = await createOrchestrator(h.deps).start(makeRequest(project)).done;
    expect(final.status).toBe('done');
    expect(connection.agentCalls.map((s) => s.role)).toEqual(['builder']);
    expect(final.agents.find((a) => a.role === 'director')?.status).toBe('error');
  });
});

describe('orchestrator: QA fix rounds', () => {
  const BUGGY = "CV.start(async () => {\n  const label = 'BUG';\n});\n";

  it('sends errors back to the builder, resuming its transcript, until the check passes', async () => {
    const project = makeProject();
    const connection = new FakeConnection(
      API_CAPS,
      (spec, n) =>
        n === 1
          ? playAgent(spec, [BUILD_STEPS[1], { tool: 'write_file', input: { path: 'main.js', content: BUGGY } }], 'First pass done.')
          : playAgent(spec, [{ tool: 'edit_file', input: { path: 'main.js', find: "'BUG'", replace: "'FIXED'" } }], 'Fixed the crash at t=1.5 s.'),
      answers(),
    );
    const h = makeHarness({ project, connection });
    h.preview.reports = [headlessReport({ errorMessages: ["TypeError: Cannot read properties of undefined (reading 'x')"] }), headlessReport()];
    const final = await createOrchestrator(h.deps).start(makeRequest(project)).done;

    expect(final.status).toBe('done');
    expect(connection.agentCalls).toHaveLength(2);
    const fix = connection.agentCalls[1];
    expect(fix.role).toBe('builder');
    expect(fix.maxTurns).toBe(20);
    expect(fix.resume?.adapter).toBe('api');
    expect(fix.resume?.data).toHaveProperty('outputs');
    expect(textOf(fix)).toContain('TypeError');
    expect(textOf(fix)).toContain('fix round 1 of 2');
    expect(h.preview.calls).toHaveLength(2);
    expect(h.projects.get(project.id)!.files['main.js'].content).toContain("'FIXED'");
    expect(final.qa?.ok).toBe(true);
    expect(final.log.some((l) => /Fix round 1 of 2/.test(l.message))).toBe(true);
    expect(final.summary).toBe('Fixed the crash at t=1.5 s.');
  });

  it('stops after maxFixRounds, says so in the reply and skips learning', async () => {
    const project = makeProject();
    const connection = new FakeConnection(API_CAPS, (spec, n) => playAgent(spec, n === 1 ? BUILD_STEPS : [], n === 1 ? 'Built.' : 'Tried a fix.'), answers({ librarian: { shortcuts: [] } }));
    const h = makeHarness({ project, connection, settings: makeSettings({ qa: { maxFixRounds: 1 } }) });
    h.preview.reports = [headlessReport({ errorMessages: ['ReferenceError: foo is not defined'] })];
    const final = await createOrchestrator(h.deps).start(makeRequest(project)).done;
    expect(final.status).toBe('done');
    expect(connection.agentCalls).toHaveLength(2);
    expect(final.qa?.ok).toBe(false);
    expect(final.summary).toContain('Heads-up');
    expect(connection.completeCalls.some((r) => schemaKind(r) === 'librarian')).toBe(false);
    // No vision review for a piece with runtime errors.
    expect(connection.completeCalls.some((r) => schemaKind(r) === 'review')).toBe(false);
  });

  it('shows a review without a verdict as a failed review, not a passing one', async () => {
    const project = makeProject();
    const connection = new FakeConnection(API_CAPS, (spec) => playAgent(spec, BUILD_STEPS, 'Built.'), answers({ review: { summary: 'Thinking took all the room' } }));
    const h = makeHarness({ project, connection });
    const final = await createOrchestrator(h.deps).start(makeRequest(project)).done;
    expect(final.status).toBe('done');
    const call = final.agents.find((a) => a.role === 'qa')?.toolCalls.find((c) => c.name === 'visual_review');
    expect(call?.status).toBe('error');
    expect(call?.summary).toMatch(/no usable verdict/);
    expect(final.log.some((l) => l.level === 'warn' && /visual review failed/.test(l.message))).toBe(true);
    expect(final.qa?.review).toBeUndefined();
  });

  it('reports a preview that cannot run instead of "fixing" it', async () => {
    const project = makeProject();
    const connection = new FakeConnection(API_CAPS, (spec) => playAgent(spec, BUILD_STEPS, 'Built.'), answers());
    const h = makeHarness({ project, connection });
    h.preview.reports = [new Error('The preview frame did not load')];
    const final = await createOrchestrator(h.deps).start(makeRequest(project)).done;
    expect(final.status).toBe('done');
    expect(connection.agentCalls).toHaveLength(1);
    expect(final.qa?.ok).toBe(false);
    expect(final.qa?.warnings[0]).toContain('did not load');
    expect(final.summary).toContain("couldn't run the automatic check");
  });
});

describe('orchestrator: shortcut stats', () => {
  const OLD_JS = { path: 'old.js', content: 'CV.lib.oldThing();\n', updatedAt: 1 };
  const USES_RING = "CV.start(async () => {\n  CV.lib.glowRing({ radius: 200 });\n});\n";

  it('credits only the shortcuts used in the files this run wrote, with a win when the check passed', async () => {
    const project = makeProject({ files: { 'old.js': OLD_JS } });
    const connection = new FakeConnection(API_CAPS, (spec) => playAgent(spec, [BUILD_STEPS[1], { tool: 'write_file', input: { path: 'main.js', content: USES_RING } }], 'Done.'), answers());
    const h = makeHarness({ project, connection });
    const final = await createOrchestrator(h.deps).start(makeRequest(project)).done;
    expect(final.qa?.ok).toBe(true);
    expect(h.shortcuts.uses).toEqual([{ names: ['glowRing'], outcome: 'win' }]);
  });

  it('records a loss when the final check still fails', async () => {
    const project = makeProject({ files: { 'old.js': OLD_JS } });
    const connection = new FakeConnection(API_CAPS, (spec, n) => playAgent(spec, n === 1 ? [BUILD_STEPS[1], { tool: 'write_file', input: { path: 'main.js', content: USES_RING } }] : [], 'Done.'), answers());
    const h = makeHarness({ project, connection, settings: makeSettings({ qa: { maxFixRounds: 1 } }) });
    h.preview.reports = [headlessReport({ errorMessages: ['TypeError: CV.lib.glowRing is not a function'] })];
    const final = await createOrchestrator(h.deps).start(makeRequest(project)).done;
    expect(final.qa?.ok).toBe(false);
    expect(h.shortcuts.uses).toEqual([{ names: ['glowRing'], outcome: 'loss' }]);
  });

  it('records no outcome when the check could not run', async () => {
    const project = makeProject();
    const connection = new FakeConnection(API_CAPS, (spec) => playAgent(spec, [BUILD_STEPS[1], { tool: 'write_file', input: { path: 'main.js', content: USES_RING } }], 'Done.'), answers());
    const h = makeHarness({ project, connection });
    h.preview.reports = [new Error('The preview frame did not load')];
    await createOrchestrator(h.deps).start(makeRequest(project)).done;
    expect(h.shortcuts.uses).toEqual([{ names: ['glowRing'], outcome: undefined }]);
  });
});

describe('orchestrator: cancellation', () => {
  it('stops mid-build: status cancelled, files kept, a "(stopped)" version, done resolves', async () => {
    const project = makeProject();
    const connection = new FakeConnection(
      API_CAPS,
      async (spec) => {
        const write = spec.tools.find((t) => t.name === 'write_file')!;
        await write.execute({ path: 'index.html', content: INDEX_HTML }, { agentId: spec.agentId, toolUseId: 'tu-1', signal: spec.signal, progress: () => {} });
        await new Promise<void>((resolve) => spec.signal.addEventListener('abort', () => resolve(), { once: true }));
        return agentResult(spec, { stopReason: 'cancelled', text: '' });
      },
      answers(),
    );
    const h = makeHarness({ project, connection });
    const orchestrator = createOrchestrator(h.deps);
    const handle = orchestrator.start(makeRequest(project));
    await waitFor(() => h.projects.writes.includes('index.html'));
    handle.cancel();
    const final = await handle.done;

    expect(final.status).toBe('cancelled');
    const p = h.projects.get(project.id)!;
    expect(p.files['index.html']?.content).toBe(INDEX_HTML);
    expect(p.versions.at(-1)?.label).toMatch(/\(stopped\)$/);
    expect(p.messages.filter((m) => m.role === 'assistant')).toHaveLength(0);
    expect(h.preview.calls).toHaveLength(0);
    expect(final.agents.find((a) => a.role === 'builder')?.status).toBe('cancelled');
    expect(h.projects.runs.at(-1)?.status).toBe('cancelled');
    expect(h.activeChanges).toEqual([true, false]);
    expect(orchestrator.active()).toEqual([]);
    handle.cancel(); // a no-op once the run has ended
  });

  it('stops promptly even when the connection ignores the abort signal', async () => {
    const project = makeProject();
    const connection = new FakeConnection(API_CAPS, () => new Promise(() => {}), answers());
    const h = makeHarness({ project, connection });
    const handle = createOrchestrator(h.deps).start(makeRequest(project));
    await waitFor(() => connection.agentCalls.length === 1);
    handle.cancel();
    const final = await handle.done;
    expect(final.status).toBe('cancelled');
    expect(final.agents.every((a) => a.status !== 'running')).toBe(true);
  });

  it('a Stop while the finished build is being named keeps its version and reply', async () => {
    const project = makeProject();
    const reply = answers();
    const connection = new FakeConnection(API_CAPS, (spec) => playAgent(spec, BUILD_STEPS, 'Your neon title is ready.'), (req) => (schemaKind(req) === 'title' ? new Promise<CompleteResult>(() => {}) : reply(req)));
    const h = makeHarness({ project, connection });
    const handle = createOrchestrator(h.deps).start(makeRequest(project));
    await waitFor(() => connection.completeCalls.some((r) => schemaKind(r) === 'title'));
    handle.cancel();
    const final = await handle.done;

    expect(final.status).toBe('done');
    const p = h.projects.get(project.id)!;
    expect(p.versions).toHaveLength(1);
    expect(p.versions[0].label).not.toMatch(/stopped/);
    expect(p.title).not.toBe(project.title); // the heuristic title
    expect(p.messages.filter((m) => m.role === 'assistant').map((m) => m.text)).toEqual(['Your neon title is ready.']);
    expect(final.summary).toBe('Your neon title is ready.');
  });

  it('cancels while routing', async () => {
    const project = makeProject();
    let release: (() => void) | undefined;
    const connection = new FakeConnection(
      API_CAPS,
      (spec) => agentResult(spec),
      (req) =>
        new Promise<CompleteResult>((resolve) => {
          release = () => resolve(answers()(req));
        }),
    );
    const h = makeHarness({ project, connection });
    const handle = createOrchestrator(h.deps).start(makeRequest(project));
    await waitFor(() => connection.completeCalls.length === 1);
    handle.cancel();
    const final = await handle.done;
    release?.();
    expect(final.status).toBe('cancelled');
    expect(connection.agentCalls).toHaveLength(0);
  });
});

describe('orchestrator: media jobs', () => {
  const MAIN_WITH_ASSET = "CV.start(async () => {\n  CV.draw.image('neon-city.png', 0, 0, 1920, 1080, { fit: 'cover' });\n});\n";

  it('starts generation in the background, waits for it before testing and finishes the asset', async () => {
    const project = makeProject();
    const connection = new FakeConnection(
      API_CAPS,
      (spec) =>
        playAgent(
          spec,
          [
            { tool: 'generate_image', input: { name: 'neon city.png', prompt: 'A rain-soaked neon city street at night, 35mm, cinematic' } },
            BUILD_STEPS[1],
            { tool: 'write_file', input: { path: 'main.js', content: MAIN_WITH_ASSET } },
          ],
          'Done — the city backdrop is generated.',
        ),
      answers(),
    );
    const h = makeHarness({ project, connection });
    h.providers.available.add('image');
    h.providers.autoResolve = false;
    const assetStateAtQa: string[] = [];
    const runHeadless = h.preview.runHeadless.bind(h.preview);
    h.preview.runHeadless = async (proj, opts) => {
      assetStateAtQa.push(h.projects.get(project.id)!.assets.map((a) => `${a.name}:${a.status}`).join(','));
      return runHeadless(proj, opts);
    };
    const updates: RunState[] = [];
    const handle = createOrchestrator(h.deps).start(makeRequest(project), { onUpdate: (r) => updates.push(r) });

    await waitFor(() => updates.some((u) => u.log.some((l) => /Waiting for 1 media generation/.test(l.message))));
    expect(h.providers.jobs).toHaveLength(1);
    expect(h.providers.jobs[0].request.name).toBe('neon-city.png');
    expect(h.projects.get(project.id)!.assets[0]).toMatchObject({ name: 'neon-city.png', status: 'pending', source: 'generated' });
    expect(h.preview.calls).toHaveLength(0);
    expect(updates.some((u) => u.pendingMedia === 1)).toBe(true);

    h.providers.jobs[0].resolve(h.providers.output('image'));
    const final = await handle.done;
    expect(final.status).toBe('done');
    expect(assetStateAtQa).toEqual(['neon-city.png:ready']);
    expect(final.pendingMedia).toBe(0);
    const spec = connection.agentCalls[0];
    expect(spec.tools.some((t) => t.name === 'generate_image')).toBe(true);
    expect(spec.tools.some((t) => t.name === 'check_media_jobs')).toBe(true);
    expect(spec.tools.some((t) => t.name === 'generate_video')).toBe(false);
    const call = final.agents.find((a) => a.role === 'builder')!.toolCalls.find((c) => c.name === 'generate_image');
    expect(call?.status).toBe('done');
    expect(final.summary).not.toMatch(/still generating|couldn't generate/);
  });

  it('ends with no pending count while a generation from a fix round is still running', async () => {
    const project = makeProject();
    const BUGGY = "CV.start(async () => {\n  const label = 'BUG';\n});\n";
    const connection = new FakeConnection(
      API_CAPS,
      (spec, n) =>
        n === 1
          ? playAgent(spec, [BUILD_STEPS[1], { tool: 'write_file', input: { path: 'main.js', content: BUGGY } }], 'First pass done.')
          : playAgent(spec, [{ tool: 'generate_image', input: { name: 'neon-city.png', prompt: 'A neon city at night' } }, { tool: 'edit_file', input: { path: 'main.js', find: "'BUG'", replace: "'FIXED'" } }], 'Fixed it.'),
      answers(),
    );
    const h = makeHarness({ project, connection });
    h.providers.available.add('image');
    h.providers.autoResolve = false;
    h.preview.reports = [headlessReport({ errorMessages: ['ReferenceError: foo is not defined'] }), headlessReport()];
    const updates: RunState[] = [];
    const final = await createOrchestrator(h.deps).start(makeRequest(project), { onUpdate: (r) => updates.push(r) }).done;

    expect(final.status).toBe('done');
    expect(h.projects.get(project.id)!.assets[0]).toMatchObject({ name: 'neon-city.png', status: 'pending' });
    expect(final.pendingMedia).toBe(0);
    expect(h.projects.runs.at(-1)).toMatchObject({ status: 'done', pendingMedia: 0 });
    expect(updates.at(-1)?.pendingMedia).toBe(0);
    expect(final.summary).toMatch(/neon-city\.png is still generating/);

    // The generation still finishes after the run.
    h.providers.jobs[0].resolve(h.providers.output('image'));
    await waitFor(() => h.projects.get(project.id)!.assets[0].status === 'ready');
  });

  it('mentions a failed generation in the reply', async () => {
    const project = makeProject();
    const connection = new FakeConnection(
      API_CAPS,
      (spec) => playAgent(spec, [{ tool: 'generate_image', input: { name: 'hero.png', prompt: 'A hero shot' } }, ...BUILD_STEPS.slice(1)], 'Built with a hero image.'),
      answers(),
    );
    const h = makeHarness({ project, connection });
    h.providers.available.add('image');
    h.providers.autoResolve = false;
    const handle = createOrchestrator(h.deps).start(makeRequest(project));
    await waitFor(() => h.providers.jobs.length === 1);
    h.providers.jobs[0].reject(new Error('Provider quota exceeded'));
    const final = await handle.done;
    expect(final.status).toBe('done');
    expect(h.projects.get(project.id)!.assets[0].status).toBe('failed');
    expect(final.summary).toContain("couldn't generate hero.png");
  });
});

describe('orchestrator: Claude-account mode (inline protocol)', () => {
  it('applies streamed FILE blocks and continues a cut-off answer', async () => {
    const project = makeProject();
    const part1 = `I'll build a neon title.\n=====FILE: index.html=====\n${INDEX_HTML}=====END FILE=====\n=====FILE: main.js=====\nCV.start(async () => {\n  const t = CV.text.create('NEON`;
    const part2 = `Continuing.\n=====FILE: main.js=====\n${MAIN_JS}=====END FILE=====\nYour neon title is ready.`;
    const connection = new FakeConnection(APP_CAPS, (spec, n) => playInline(spec, n === 1 ? part1 : part2, n === 1 ? { stopReason: 'max_tokens' } : {}), answers());
    const h = makeHarness({ project, connection });
    const final = await createOrchestrator(h.deps).start(makeRequest(project)).done;

    expect(final.status).toBe('done');
    const p = h.projects.get(project.id)!;
    expect(p.files['index.html'].content).toBe(INDEX_HTML);
    expect(p.files['main.js'].content).toBe(MAIN_JS);
    expect(connection.agentCalls).toHaveLength(2);
    const second = textOf(connection.agentCalls[1]);
    expect(second).toContain('cut off while writing main.js');
    expect(second).toContain('Already applied from your previous answer: index.html');
    // Only the light read tools; tool rounds within the connection's limit.
    expect(connection.agentCalls[0].tools.map((t) => t.name).sort()).toEqual(['get_shortcut', 'list_files', 'read_file', 'search_shortcuts']);
    expect(connection.agentCalls[0].maxTurns).toBeLessThanOrEqual(APP_CAPS.toolRounds + 1);
    // No usage reporting → no cost; the reply is prose without protocol markers.
    expect(final.costUsd).toBeUndefined();
    expect(final.summary).toContain('Your neon title is ready.');
    expect(final.summary).not.toContain('=====');
    const builder = final.agents.find((a) => a.role === 'builder')!;
    expect(builder.toolCalls.filter((c) => c.name === 'write_file' && c.status === 'done').length).toBeGreaterThanOrEqual(2);
    // No vision review without image input.
    expect(connection.completeCalls.some((r) => schemaKind(r) === 'review')).toBe(false);
  });

  it('undoes the files of an answer Claude withdrew and reports the refusal', async () => {
    const project = makeProject();
    const answer = `=====FILE: index.html=====\n${INDEX_HTML}=====END FILE=====\n=====FILE: main.js=====\n${MAIN_JS}=====END FILE=====\nHere it is.`;
    const connection = new FakeConnection(APP_CAPS, (spec) => playInline(spec, answer, { stopReason: 'refusal', text: '', fullText: '', refusal: {} }), answers());
    const h = makeHarness({ project, connection });
    const final = await createOrchestrator(h.deps).start(makeRequest(project)).done;
    expect(final.status).toBe('error');
    expect(final.error).toMatch(/declined/);
    expect(h.projects.get(project.id)!.files).toEqual({});
    expect(h.preview.calls).toHaveLength(0);
    expect(h.projects.get(project.id)!.messages.filter((m) => m.role === 'assistant')).toHaveLength(0);
  });

  it('skips SHORTCUT blocks when learning from builds is off', async () => {
    const project = makeProject();
    const shortcut = { name: 'neonTitle', kind: 'code', title: 'Neon title', description: 'A glowing title.', whenToUse: 'Neon titles.', tags: ['text'], content: 'function (text, opts = {}) { return CV.text.create(text, opts); }' };
    const answer = `=====FILE: index.html=====\n${INDEX_HTML}=====END FILE=====\n=====FILE: main.js=====\n${MAIN_JS}=====END FILE=====\n=====SHORTCUT=====\n${JSON.stringify(shortcut)}\n=====END SHORTCUT=====\nYour neon title is ready.`;
    const connection = new FakeConnection(APP_CAPS, (spec) => playInline(spec, answer), answers());
    const off = makeHarness({ project, connection, settings: makeSettings({ learning: { autoLearn: false } }) });
    const final = await createOrchestrator(off.deps).start(makeRequest(project)).done;
    expect(final.status).toBe('done');
    expect(connection.agentCalls).toHaveLength(1); // a skipped block is not an error to fix
    expect(connection.agentCalls[0].system).not.toContain('=====SHORTCUT=====');
    expect(off.shortcuts.saved).toHaveLength(0);
    expect(final.learnedShortcuts).toHaveLength(0);
    expect(final.summary).toContain('Your neon title is ready.');

    // With learning on, the same answer saves the shortcut.
    const other = makeProject();
    const on = makeHarness({ project: other, connection: new FakeConnection(APP_CAPS, (spec) => playInline(spec, answer), answers()) });
    await createOrchestrator(on.deps).start(makeRequest(other)).done;
    expect(on.shortcuts.saved.map((s) => s.draft.name)).toEqual(['neonTitle']);
  });

  it('runs a team with inline workers that stay inside their own files', async () => {
    const project = makeProject();
    const plan = {
      title: 'Neon Arcade',
      summary: 'Two parts.',
      contract: 'window.APP = { scenes, audio }',
      tasks: [
        { id: 'scenes', role: 'visual', title: 'Scenes', instructions: 'scenes.js', files: ['scenes.js'], dependsOn: [] },
        { id: 'sound', role: 'audio', title: 'Sound', instructions: 'audio.js', files: ['audio.js'], dependsOn: [] },
      ],
    };
    const block = (path: string, content: string) => `=====FILE: ${path}=====\n${content}=====END FILE=====\n`;
    const connection = new FakeConnection(
      APP_CAPS,
      (spec) => {
        const turn = textOf(spec);
        if (turn.includes('<continue>')) return playInline(spec, 'Nothing else to change.');
        switch (spec.role) {
          case 'visual':
            return playInline(spec, `${block('scenes.js', 'window.APP = window.APP || {};\nAPP.scenes = [];\n')}${block('main.js', '// not mine\n')}Scenes done.`);
          case 'audio':
            return playInline(spec, `${block('audio.js', 'window.APP = window.APP || {};\nAPP.audio = {};\n')}Audio done.`);
          default:
            return playInline(spec, `${block('index.html', INDEX_HTML)}${block('main.js', MAIN_JS)}Everything is wired.`);
        }
      },
      answers({ router: { kind: 'game', complexity: 'moderate', agents: 3, needs: { ...NEEDS, game: true }, explanation: 'A small arcade game.' }, plan }),
    );
    const h = makeHarness({ project, connection });
    const final = await createOrchestrator(h.deps).start(makeRequest(project)).done;

    expect(final.status).toBe('done');
    const p = h.projects.get(project.id)!;
    expect(Object.keys(p.files).sort()).toEqual(['audio.js', 'index.html', 'main.js', 'scenes.js']);
    expect(p.files['main.js'].content).toBe(MAIN_JS);
    const visual = final.agents.find((a) => a.role === 'visual')!;
    expect(visual.toolCalls.some((c) => c.name === 'write_file' && c.status === 'error' && /main\.js/.test(c.inputPreview))).toBe(true);
    // The failed operation was reported back to the worker in a continuation.
    const visualCalls = connection.agentCalls.filter((c) => c.role === 'visual');
    expect(visualCalls).toHaveLength(2);
    expect(textOf(visualCalls[1])).toContain('These operations failed');
    for (const spec of connection.agentCalls) {
      const bytes = utf8Bytes(spec.system ?? '') + spec.messages.reduce((n, m) => n + utf8Bytes(typeof m.content === 'string' ? m.content : JSON.stringify(m.content)), 0);
      expect(bytes).toBeLessThanOrEqual(APP_CAPS.maxInputBytes);
    }
  });

  it('keeps every request within the input limit, even for a big project with a long chat', async () => {
    const big = (n: number, tag: string) => `${Array.from({ length: n }, (_, i) => `const ${tag}${i} = ${i}; // ${'x'.repeat(60)}`).join('\n')}\n`;
    const file = (path: string, content: string): ProjectFile => ({ path, content, updatedAt: 1 });
    const files = { 'index.html': file('index.html', INDEX_HTML), 'main.js': file('main.js', big(2500, 'm')), 'scenes.js': file('scenes.js', big(2000, 's')) };
    const messages: ChatMessage[] = Array.from({ length: 40 }, (_, i) => ({ id: `m${i}`, role: i % 2 ? 'assistant' : 'user', text: `Message ${i}: ${'y'.repeat(1500)}`, createdAt: i }));
    const project = makeProject({ title: 'Big one', files, messages });
    expect(utf8Bytes(JSON.stringify(files))).toBeGreaterThan(APP_CAPS.maxInputBytes);
    const answer = '=====EDIT: main.js=====\n<<<<<<< FIND\nconst m0 = 0;\n=======\nconst m0 = 1;\n>>>>>>> REPLACE\n=====END EDIT=====\nThe first value is 1 now.';
    const connection = new FakeConnection(APP_CAPS, (spec) => playInline(spec, answer), answers());
    const h = makeHarness({ project, connection });
    const final = await createOrchestrator(h.deps).start(makeRequest(project, { prompt: 'Make the first value 1 and keep everything else' })).done;

    expect(final.status).toBe('done');
    expect(h.projects.get(project.id)!.files['main.js'].content.startsWith('const m0 = 1;')).toBe(true);
    const limit = APP_CAPS.maxInputBytes;
    expect(connection.agentCalls.length).toBeGreaterThan(0);
    for (const spec of connection.agentCalls) {
      const bytes = utf8Bytes(spec.system ?? '') + spec.messages.reduce((n, m) => n + utf8Bytes(typeof m.content === 'string' ? m.content : JSON.stringify(m.content)), 0);
      expect(bytes).toBeLessThanOrEqual(limit);
    }
    for (const req of connection.completeCalls) {
      const bytes = utf8Bytes(req.system ?? '') + utf8Bytes(typeof req.prompt === 'string' ? req.prompt : JSON.stringify(req.prompt));
      expect(bytes).toBeLessThanOrEqual(limit);
    }
  });
});
