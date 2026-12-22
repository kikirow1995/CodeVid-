import { describe, expect, it } from 'vitest';
import type { CompleteResult } from '../services';
import type { PlanTask } from '../types';
import { PLAN_MAX_TOKENS, normalizePlan, planRun } from './director';
import { runTasks } from './scheduler';
import { API_CAPS, FakeConnection, agentResult, completeResult } from './testing/fakes';
import { CancelledError } from './util';

const task = (id: string, patch: Partial<Record<string, unknown>> = {}) => ({ id, role: 'visual', title: `Task ${id}`, instructions: `Do ${id}.`, files: [`${id}.js`], dependsOn: [], ...patch });

describe('planRun', () => {
  const plan = (onComplete: () => CompleteResult) => {
    const connection = new FakeConnection(API_CAPS, (spec) => agentResult(spec), onComplete);
    const run = planRun({ connection, model: 'claude-opus-5-5', effort: 'xhigh', system: 'Plan.', prompt: 'A three-part promo.', maxTasks: 4, signal: new AbortController().signal });
    return { connection, run };
  };

  it('leaves room for thinking: the plan shares max_tokens with it', async () => {
    const { connection, run } = plan(() => completeResult({ title: 'Neon', tasks: [task('a')] }, 'claude-opus-5-5'));
    expect((await run)?.tasks.map((t) => t.id)).toEqual(['a']);
    expect(connection.completeCalls[0]).toMatchObject({ maxTokens: PLAN_MAX_TOKENS, thinking: true });
    expect(PLAN_MAX_TOKENS).toBeGreaterThanOrEqual(32_000);
  });

  it('reports a plan cut off by the output limit instead of calling it unusable', async () => {
    const cut = '{"title": "Neon", "summary": "S", "contract": "C", "tasks": [{"id": "a", "role": "visual", "title": "A", "instructions": "Build the';
    const { run } = plan(() => ({ text: cut, usage: { input: 900, output: 32_000, cacheRead: 0, cacheWrite: 0 }, modelUsed: 'claude-opus-5-5', stopReason: 'max_tokens' }));
    await expect(run).rejects.toThrow(/cut off/);
  });
});

describe('normalizePlan', () => {
  it('returns null without usable tasks', () => {
    expect(normalizePlan(null, { maxTasks: 3 })).toBeNull();
    expect(normalizePlan({ title: 'x', tasks: [] }, { maxTasks: 3 })).toBeNull();
    expect(normalizePlan({ title: 'x', tasks: [null, 4, {}] }, { maxTasks: 3 })).toBeNull();
  });

  it('cleans ids, roles and paths and keeps index.html / main.js for the integrator', () => {
    const plan = normalizePlan(
      {
        title: 'Neon',
        summary: 'S',
        contract: 'C',
        tasks: [
          { id: 'a b!', role: 'wizard', title: 'A', instructions: 'Do A', files: ['./scenes/a.js', '../evil.js', 'main.js', 'index.html', 'a.exe'], dependsOn: [] },
          { id: 'a b!', role: 'audio', title: 'B', instructions: 'Do B', files: ['audio.js', 'scenes/a.js'], dependsOn: ['a b!', 'ghost', 'ab'] },
        ],
      },
      { maxTasks: 4 },
    )!;
    expect(plan.tasks.map((t) => t.id)).toEqual(['ab', 'abx']);
    expect(plan.tasks[0].role).toBe('visual');
    expect(plan.tasks[0].files).toEqual(['scenes/a.js']);
    // A file has one owner: the first task that claims it.
    expect(plan.tasks[1].files).toEqual(['audio.js']);
    // Dependencies point at existing tasks (and not at itself).
    expect(plan.tasks[1].dependsOn).toEqual(['ab']);
  });

  it('folds overflow tasks into kept tasks of the same role', () => {
    const plan = normalizePlan(
      {
        title: 'Big',
        tasks: [task('v1'), task('a1', { role: 'audio' }), task('v2'), task('w1', { role: 'writer', dependsOn: ['v2'] })],
      },
      { maxTasks: 2 },
    )!;
    expect(plan.tasks.map((t) => t.id)).toEqual(['v1', 'a1']);
    const v1 = plan.tasks[0];
    expect(v1.instructions).toContain('Do v2.');
    expect(v1.files).toEqual(['v1.js', 'v2.js']);
    expect(v1.dependsOn).toEqual([]);
    // The writer has no twin: it goes into the last kept task, and its dependency on v2 now points at v1.
    const a1 = plan.tasks[1];
    expect(a1.files).toEqual(['a1.js', 'w1.js']);
    expect(a1.dependsOn).toEqual(['v1']);
  });

  it('breaks dependency cycles', () => {
    const plan = normalizePlan({ title: 'Loop', tasks: [task('x', { dependsOn: ['z'] }), task('y', { dependsOn: ['x'] }), task('z', { dependsOn: ['y'] })] }, { maxTasks: 3 })!;
    const deps = Object.fromEntries(plan.tasks.map((t) => [t.id, t.dependsOn]));
    expect(deps).toEqual({ x: [], y: ['x'], z: ['y'] });
  });

  it('defaults the title', () => {
    expect(normalizePlan({ tasks: [task('a')] }, { maxTasks: 1 })!.title).toBe('Untitled production');
  });
});

const t = (id: string, dependsOn: string[] = []): PlanTask => ({ id, role: 'visual', title: id, instructions: id, files: [], dependsOn });
const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));

describe('runTasks', () => {
  it('respects dependencies and the parallel limit', async () => {
    const log: string[] = [];
    let running = 0;
    let peak = 0;
    const res = await runTasks([t('a'), t('b'), t('c', ['a']), t('d')], {
      maxParallel: 2,
      signal: new AbortController().signal,
      run: async (task, finished) => {
        running++;
        peak = Math.max(peak, running);
        log.push(`start ${task.id} after [${[...finished.keys()].join(',')}]`);
        await tick(task.id === 'a' ? 15 : 5);
        running--;
        return task.id.toUpperCase();
      },
      onError: () => 'ERR',
    });
    expect([...res.entries()].sort()).toEqual([
      ['a', 'A'],
      ['b', 'B'],
      ['c', 'C'],
      ['d', 'D'],
    ]);
    expect(peak).toBe(2);
    const c = log.find((l) => l.startsWith('start c'))!;
    expect(c).toMatch(/after \[.*a.*\]/);
  });

  it('turns a failed task into its onError result and still releases dependents', async () => {
    const res = await runTasks([t('a'), t('b', ['a'])], {
      maxParallel: 4,
      signal: new AbortController().signal,
      run: async (task, finished) => {
        if (task.id === 'a') throw new Error('boom');
        return `b saw ${finished.get('a')}`;
      },
      onError: (task, e) => `${task.id} failed: ${(e as Error).message}`,
    });
    expect(res.get('a')).toBe('a failed: boom');
    expect(res.get('b')).toBe('b saw a failed: boom');
  });

  it('does not deadlock on dependencies that can never finish', async () => {
    const tasks = [t('a', ['b']), t('b', ['a'])];
    const res = await runTasks(tasks, { maxParallel: 1, signal: new AbortController().signal, run: async (x) => x.id, onError: () => '' });
    expect(res.size).toBe(2);
    expect(tasks[0].dependsOn).toEqual(['b']); // the plan itself is not modified
  });

  it('stops starting tasks when cancelled', async () => {
    const ac = new AbortController();
    const started: string[] = [];
    const p = runTasks([t('a'), t('b', ['a'])], {
      maxParallel: 1,
      signal: ac.signal,
      run: async (task) => {
        started.push(task.id);
        ac.abort();
        await tick();
        return task.id;
      },
      onError: () => '',
    });
    await expect(p).rejects.toBeInstanceOf(CancelledError);
    expect(started).toEqual(['a']);
  });

  it('does not report tasks stopped with the run as failed, and waits for them to wind down', async () => {
    const ac = new AbortController();
    const errors: string[] = [];
    const ended: string[] = [];
    const p = runTasks([t('a'), t('b')], {
      maxParallel: 2,
      signal: ac.signal,
      run: (task) =>
        new Promise<string>((_, reject) =>
          ac.signal.addEventListener('abort', () => setTimeout(() => {
            ended.push(task.id);
            reject(new CancelledError());
          }, task.id === 'a' ? 1 : 10)),
        ),
      onError: (task) => {
        errors.push(task.id);
        return 'failed';
      },
    });
    await tick();
    ac.abort();
    await expect(p).rejects.toBeInstanceOf(CancelledError);
    expect(ended.sort()).toEqual(['a', 'b']);
    expect(errors).toEqual([]);
  });
});
