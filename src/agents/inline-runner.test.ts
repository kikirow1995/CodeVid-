import { describe, expect, it } from 'vitest';
import type { AgentMessage, AgentResult, AgentRunSpec } from '../services';
import type { ProjectFile, RunState } from '../types';
import { ZERO_USAGE } from '../types';
import { runInlineSession, type ContinueInfo } from './inline-runner';
import { MediaManager } from './media';
import type { PreviewCheck } from './qa';
import { RunStore } from './run-store';
import type { SessionDeps } from './session';
import { APP_CAPS, FakeConnection, FakePreview, FakeProjects, FakeProviders, FakeShortcuts, makeProject, playInline } from './testing/fakes';
import type { ToolEnv } from './tools';
import { AgentTracker } from './tracker';

const file = (path: string, content: string): ProjectFile => ({ path, content, updatedAt: 1 });
const block = (path: string, content: string) => `=====FILE: ${path}=====\n${content}=====END FILE=====\n`;
const IMAGE = { mime: 'image/png' as const, base64: 'iVBORw0KGgo=' };

function setup(onAgent: (spec: AgentRunSpec, n: number) => Promise<AgentResult> | AgentResult, initial: Record<string, string> = {}) {
  const project = makeProject({ files: Object.fromEntries(Object.entries(initial).map(([p, c]) => [p, file(p, c)])) });
  const projects = new FakeProjects(project);
  const controller = new AbortController();
  const store = new RunStore(
    { id: 'run1', projectId: project.id, request: {} as RunState['request'], status: 'building', agents: [], usage: ZERO_USAGE, learnedShortcuts: [], pendingMedia: 0, log: [], startedAt: 0 },
    undefined,
    0,
  );
  const tracker = new AgentTracker(store, { role: 'builder', title: 'Builder', model: 'claude-opus-5-5' }, { showThinking: false });
  const changed: string[] = [];
  const logs: string[] = [];
  const check: PreviewCheck = { ran: true, errors: [], warnings: [], logs: [], frames: [], timedOut: false, blankRatio: 0, duration: 8, lint: [] };
  const env: ToolEnv = {
    projectId: project.id,
    runId: 'run1',
    role: 'builder',
    projects,
    preview: new FakePreview(),
    shortcuts: new FakeShortcuts(),
    media: new MediaManager({ projects, providers: new FakeProviders(), projectId: project.id, signal: controller.signal, defaults: { aspect: '16:9', style: 'auto' } }),
    owned: null,
    vision: false,
    readLimit: 200,
    shortcutStatus: () => 'active',
    learning: () => true,
    secrets: () => [],
    defaultStyle: 'auto',
    hooks: { fileChanged: (p) => changed.push(p), shortcutUsed: () => {}, shortcutSaved: () => {}, log: () => {}, runPreview: async () => check },
  };
  const connection = new FakeConnection(APP_CAPS, onAgent);
  const deps: SessionDeps = { connection, signal: controller.signal, secrets: () => [], log: (_level, message) => logs.push(message) };
  const continuations: ContinueInfo[] = [];
  const run = (messages: AgentMessage[] = [{ role: 'user', content: 'Build it.' }]) =>
    runInlineSession(deps, {
      tracker,
      role: 'builder',
      model: 'claude-opus-5-5',
      system: 'You build things.',
      messages,
      tools: [],
      maxTurns: 1,
      env,
      expectWork: true,
      continuation: (info) => {
        continuations.push(info);
        return `Continue. Written so far: ${info.written.join(', ')}`;
      },
    });
  const files = () => Object.fromEntries(Object.entries(projects.get(project.id)?.files ?? {}).map(([p, f]) => [p, f.content]));
  return { run, files, changed, logs, connection, tracker, continuations };
}

describe('runInlineSession', () => {
  it('undoes the file changes of a refused (withdrawn) answer and drops its text', async () => {
    const answer = `PARTIAL PROSE FROM THE REFUSED ANSWER.\n${block('main.js', 'refused();\n')}${block('index.html', '<p>refused</p>\n')}More`;
    const t = setup((spec) => playInline(spec, answer, { stopReason: 'refusal', text: '', fullText: '', refusal: {} }), { 'main.js': 'original();\n' });
    const res = await t.run();

    expect(res.ok).toBe(false);
    expect(res.stopReason).toBe('refusal');
    expect(res.error).toMatch(/declined/);
    expect(res.text).toBe('');
    expect(res.written).toEqual([]);
    // Back to how the project was: the edited file restored, the new one gone, nothing reported.
    expect(t.files()).toEqual({ 'main.js': 'original();\n' });
    expect(t.changed).toEqual([]);
    expect(t.tracker.state?.text ?? '').not.toContain('PARTIAL PROSE');
    expect(t.logs.some((l) => /withdrew its answer/.test(l))).toBe(true);
  });

  it('keeps the earlier parts when a continuation is refused', async () => {
    const part1 = `Starting.\n${block('index.html', '<p>one</p>\n')}=====FILE: main.js=====\nconst a =`;
    const part2 = `REFUSED PART.\n${block('main.js', 'refused();\n')}${block('index.html', '<p>refused</p>\n')}`;
    const t = setup((spec, n) =>
      n === 1 ? playInline(spec, part1, { stopReason: 'max_tokens' }) : playInline(spec, part2, { stopReason: 'refusal', text: '', fullText: '', refusal: {} }),
    );
    const res = await t.run();

    expect(res.ok).toBe(false);
    expect(t.files()).toEqual({ 'index.html': '<p>one</p>\n' });
    expect(t.changed).toEqual(['index.html']);
    expect(res.written).toEqual(['index.html']);
    expect(res.text).toBe('Starting.');
    expect(t.tracker.state?.text ?? '').not.toContain('REFUSED PART');
  });

  it('sends the first turn’s images again with every continuation', async () => {
    const part1 = `=====FILE: main.js=====\nconst a =`;
    const part2 = `${block('main.js', 'const a = 1;\n')}Done.`;
    const t = setup((spec, n) => playInline(spec, n === 1 ? part1 : part2, n === 1 ? { stopReason: 'max_tokens' } : {}));
    await t.run([{ role: 'user', content: [{ type: 'text', text: 'Match this look.' }, { type: 'image', ...IMAGE }] }]);

    expect(t.connection.agentCalls).toHaveLength(2);
    const second = t.connection.agentCalls[1].messages[0];
    expect(Array.isArray(second.content)).toBe(true);
    const blocks = second.content as Exclude<AgentMessage['content'], string>;
    expect(blocks[0]).toMatchObject({ type: 'text', text: expect.stringContaining('Continue.') });
    expect(blocks.filter((b) => b.type === 'image')).toEqual([{ type: 'image', ...IMAGE }]);
  });

  it('keeps the note of the answer that did the work when a continuation changes nothing', async () => {
    const first = `Here is your neon title.\n${block('index.html', '<p>x</p>\n')}${block('main.js', 'CV.start(async () => {});\n')}Your neon title glows in. I'll continue with the outro in the next message.`;
    const t = setup((spec, n) => playInline(spec, n === 1 ? first : 'Everything is already written; nothing else to add.'));
    const res = await t.run();

    expect(t.connection.agentCalls).toHaveLength(2);
    expect(res.ok).toBe(true);
    expect(res.text).toContain('Your neon title glows in.');
    expect(res.text).not.toContain('nothing else to add');
  });

  it('does not ask for a continuation when the answer only offers more work', async () => {
    const first = `Here is your neon title.\n${block('index.html', '<p>x</p>\n')}${block('main.js', 'CV.start(async () => {});\n')}Your neon title glows in on a dark street. Happy to continue refining it — just send another message with what you'd like next, like a punchier intro or a 9:16 version.`;
    const t = setup((spec) => playInline(spec, first));
    const res = await t.run();

    expect(t.connection.agentCalls).toHaveLength(1);
    expect(res.text).toContain('Happy to continue refining it');
  });
});
