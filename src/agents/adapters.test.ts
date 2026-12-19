/**
 * The orchestrator against the real connection adapters from src/claude, with the network
 * replaced: a scripted Anthropic SDK client (API key mode) and a scripted `window.claude`
 * runtime (Claude-account mode). Checks that tool schemas, tool results with images, resumed
 * transcripts, structured answers and prompt sizes work end to end.
 */
import { describe, expect, it } from 'vitest';
import { ApiConnection, ClaudeAppConnection } from '../claude';
import { createOrchestrator } from './orchestrator';
import { headlessReport, makeHarness, makeProject, makeRequest, makeSettings, TEST_MODELS } from './testing/fakes';
import { utf8Bytes } from './util';

const INDEX_HTML = '<!doctype html>\n<html>\n<head><meta charset="utf-8"></head>\n<body>\n<script src="main.js"></script>\n</body>\n</html>\n';
const MAIN_JS = "CV.start(async () => {\n  const label = 'BUG';\n});\n";
const API_KEY = 'sk-ant-api03-integration-test-key-000000';
const ROUTER = { kind: 'graphic', complexity: 'simple', agents: 1, needs: { threeD: false, game: false, voice: false, music: false, sfx: false, realisticMedia: false }, explanation: 'A neon title card.' };

// ───────────────────────────── scripted SDK client (API key mode)

type Block = Record<string, unknown> & { type: string };
interface Body {
  model: string;
  system?: string | { type: string; text: string }[];
  messages: { role: string; content: string | Block[] }[];
  tools?: { name: string; input_schema?: unknown; description?: string }[];
}
interface Reply {
  text?: string;
  tools?: { name: string; input: Record<string, unknown> }[];
}

let toolSeq = 0;

class ScriptedStream {
  private listeners: ((e: unknown) => void)[] = [];
  private connect: (() => void)[] = [];

  constructor(
    private readonly body: Body,
    private readonly reply: Reply,
    private readonly signal?: AbortSignal,
  ) {}

  on(event: string, listener: (e: never) => void): this {
    if (event === 'connect') this.connect.push(listener as () => void);
    if (event === 'streamEvent') this.listeners.push(listener as (e: unknown) => void);
    return this;
  }

  async finalMessage() {
    await Promise.resolve();
    if (this.signal?.aborted) throw Object.assign(new Error('Request was aborted.'), { name: 'AbortError' });
    for (const l of this.connect) l();
    const content: Block[] = [];
    const emit = (e: unknown) => this.listeners.forEach((l) => l(e));
    if (this.reply.text) {
      const index = content.length;
      content.push({ type: 'text', text: this.reply.text, citations: null });
      emit({ type: 'content_block_start', index, content_block: { type: 'text' } });
      emit({ type: 'content_block_delta', index, delta: { type: 'text_delta', text: this.reply.text } });
    }
    for (const tool of this.reply.tools ?? []) {
      const index = content.length;
      const id = `toolu_${++toolSeq}`;
      content.push({ type: 'tool_use', id, name: tool.name, input: tool.input });
      emit({ type: 'content_block_start', index, content_block: { type: 'tool_use', id, name: tool.name } });
      emit({ type: 'content_block_delta', index, delta: { type: 'input_json_delta', partial_json: JSON.stringify(tool.input) } });
    }
    return {
      model: this.body.model,
      content,
      stop_reason: this.reply.tools?.length ? 'tool_use' : 'end_turn',
      stop_details: null,
      usage: { input_tokens: 1000, output_tokens: 100, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
    };
  }

  abort(): void {}
}

class ScriptedClient {
  readonly bodies: Body[] = [];
  constructor(private readonly respond: (body: Body) => Reply) {}
  private next(body: unknown, options?: { signal?: AbortSignal }) {
    const b = JSON.parse(JSON.stringify(body)) as Body;
    this.bodies.push(b);
    return new ScriptedStream(b, this.respond(b), options?.signal);
  }
  readonly messages = { stream: (body: unknown, options?: { signal?: AbortSignal }) => this.next(body, options) };
  readonly beta = { messages: { stream: (body: unknown, options?: { signal?: AbortSignal }) => this.next(body, options) } };
  readonly models = {
    list: () => ({
      async *[Symbol.asyncIterator]() {
        /* not used */
      },
    }),
  };
}

const systemText = (b: Body) => (typeof b.system === 'string' ? b.system : (b.system ?? []).map((s) => s.text).join('\n'));
const lastHasToolResult = (b: Body) => {
  const last = b.messages.at(-1);
  return Array.isArray(last?.content) && last.content.some((x) => x.type === 'tool_result');
};

describe('orchestrator with the real API adapter', () => {
  it('runs tools, sends preview frames as tool-result images, resumes for a fix round and counts cost', async () => {
    const client = new ScriptedClient((body) => {
      const system = systemText(body);
      if (system.includes('You route requests')) return { text: JSON.stringify(ROUTER) };
      if (system.includes('final reviewer')) return { text: JSON.stringify({ pass: true, score: 8, issues: [], summary: 'Clean and bold.' }) };
      if (system.includes('curate the shortcut library')) return { text: JSON.stringify({ shortcuts: [] }) };
      if (!body.tools?.length) return { text: 'Neon Drive' };
      const transcript = JSON.stringify(body.messages);
      if (transcript.includes('found problems') && !lastHasToolResult(body)) return { tools: [{ name: 'edit_file', input: { path: 'main.js', find: "'BUG'", replace: "'FIXED'" } }] };
      if (!lastHasToolResult(body))
        return {
          text: 'Building the title card.',
          tools: [
            { name: 'write_file', input: { path: 'index.html', content: INDEX_HTML } },
            { name: 'write_file', input: { path: 'main.js', content: MAIN_JS } },
            { name: 'run_preview', input: { duration: 4 } },
          ],
        };
      return { text: transcript.includes('found problems') ? 'Fixed the label.' : 'The title card is ready.' };
    });
    const connection = new ApiConnection({ apiKey: API_KEY, client: client as never, retryDelayMs: 0, getModels: () => TEST_MODELS });
    const project = makeProject();
    const h = makeHarness({ project, connection: connection as never, settings: makeSettings({ apiKey: API_KEY }) });
    h.deps.getConnection = () => connection;
    // The agent's own run_preview passes; QA then finds an error once; the fix passes.
    h.preview.reports = [headlessReport(), headlessReport({ errorMessages: ['TypeError: label is broken'] }), headlessReport()];

    const final = await createOrchestrator(h.deps).start(makeRequest(project)).done;

    expect(final.error).toBeUndefined();
    expect(final.status).toBe('done');
    expect(h.projects.get(project.id)!.files['main.js'].content).toContain("'FIXED'");
    expect(final.qa?.ok).toBe(true);

    const agentBodies = client.bodies.filter((b) => b.tools?.length);
    // Tool definitions reach the API with their schemas.
    const names = agentBodies[0].tools!.map((t) => t.name);
    expect(names).toEqual(expect.arrayContaining(['write_file', 'edit_file', 'read_file', 'run_preview', 'set_project_meta']));
    expect(agentBodies[0].tools!.every((t) => t.input_schema && t.description)).toBe(true);
    // run_preview's frames go back to the model as images inside the tool result.
    const withImages = agentBodies.find((b) => b.messages.some((m) => Array.isArray(m.content) && m.content.some((x) => x.type === 'tool_result' && JSON.stringify(x).includes('"type":"image"'))));
    expect(withImages).toBeDefined();
    // The fix round continues the builder's conversation.
    const fix = agentBodies.find((b) => JSON.stringify(b.messages).includes('fix round 1 of 2'))!;
    expect(fix.messages.length).toBeGreaterThan(3);
    expect(JSON.stringify(fix.messages)).toContain('Building the title card.');

    expect(final.costUsd).toBeGreaterThan(0);
    expect(final.usage.input).toBeGreaterThanOrEqual(1000 * client.bodies.length);
    // The key is never part of a request body, the run state or the project.
    expect(JSON.stringify(client.bodies)).not.toContain(API_KEY);
    expect(JSON.stringify(final)).not.toContain(API_KEY);
    expect(JSON.stringify(h.projects.get(project.id))).not.toContain(API_KEY);
  });
});

// ───────────────────────────── scripted window.claude (Claude-account mode)

interface SampleCall {
  input: string | { role: string; content: string }[];
  tools: { name: string; description: string; inputSchema?: Record<string, unknown> }[];
}

function scriptedRuntime(limitBytes: number, answer: (prompt: string, call: number) => string) {
  const calls: SampleCall[] = [];
  const sample = async (input: SampleCall['input'], options?: { onText?(u: { text: string }): void; tools?: SampleCall['tools']; signal?: AbortSignal }) => {
    calls.push({ input, tools: options?.tools ?? [] });
    const prompt = typeof input === 'string' ? input : input.map((t) => t.content).join('\n');
    const text = answer(prompt, calls.length);
    for (let i = 40; i < text.length + 40; i += 40) {
      if (options?.signal?.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' });
      options?.onText?.({ text: text.slice(0, i) });
      await Promise.resolve();
    }
    return { text };
  };
  sample.limits = async () => ({ maxPromptBytes: limitBytes, images: null, tools: { maxCount: 8 }, modelTiers: ['quick', 'default', 'complex'] });
  return { calls, runtime: { use: async (name: string) => (name === 'sample' ? sample : null) } };
}

const bytesOf = (input: SampleCall['input']) => (typeof input === 'string' ? utf8Bytes(input) : input.reduce((n, t) => n + utf8Bytes(t.content), 0));

describe('orchestrator with the real Claude-app adapter', () => {
  it('builds with the inline protocol inside the runtime limits', async () => {
    const LIMIT = 120_000;
    const fixed = MAIN_JS.replace("'BUG'", "'OK'");
    const { calls, runtime } = scriptedRuntime(LIMIT, (prompt) => {
      if (prompt.includes('You route requests')) return JSON.stringify(ROUTER);
      if (prompt.includes('curate the shortcut library')) return JSON.stringify({ shortcuts: [] });
      if (prompt.includes('short, evocative title')) return 'Neon Drive';
      return `On it.\n=====FILE: index.html=====\n${INDEX_HTML}=====END FILE=====\n=====FILE: main.js=====\n${fixed}=====END FILE=====\nYour title card is ready.`;
    });
    const connection = new ClaudeAppConnection({ runtime });
    // A big existing project: its files alone are larger than the runtime allows.
    const big = `${Array.from({ length: 1800 }, (_, i) => `const v${i} = ${i}; // ${'z'.repeat(60)}`).join('\n')}\n`;
    const project = makeProject({ title: 'Old one', files: { 'index.html': { path: 'index.html', content: INDEX_HTML, updatedAt: 1 }, 'data.js': { path: 'data.js', content: big, updatedAt: 1 } } });
    const settings = makeSettings();
    settings.connection = { mode: 'claude-app' };
    const h = makeHarness({ project, connection: connection as never, settings });
    h.deps.getConnection = () => connection;

    const final = await createOrchestrator(h.deps).start(makeRequest(project, { prompt: 'Add a neon title card on top' })).done;

    expect(final.error).toBeUndefined();
    expect(final.status).toBe('done');
    expect(h.projects.get(project.id)!.files['main.js'].content).toBe(fixed);
    expect(connection.capabilities.maxInputBytes).toBe(LIMIT);
    expect(calls.length).toBeGreaterThanOrEqual(3);
    for (const call of calls) {
      expect(bytesOf(call.input)).toBeLessThanOrEqual(LIMIT);
      for (const tool of call.tools) {
        expect(utf8Bytes(tool.description)).toBeLessThanOrEqual(1024);
        expect(utf8Bytes(JSON.stringify(tool.inputSchema ?? {}))).toBeLessThanOrEqual(4096);
      }
    }
    expect(final.summary).toContain('Your title card is ready.');
  });

  it('fails fast with the adapter’s explanation when the runtime is unavailable', async () => {
    const connection = new ClaudeAppConnection({ runtime: { use: async () => null }, useTimeoutMs: 50 });
    const project = makeProject();
    const h = makeHarness({ project, connection: connection as never });
    h.deps.getConnection = () => connection;
    const final = await createOrchestrator(h.deps).start(makeRequest(project)).done;
    expect(final.status).toBe('error');
    expect(final.error).toMatch(/Claude/);
    expect(h.projects.get(project.id)!.files).toEqual({});
  });
});
