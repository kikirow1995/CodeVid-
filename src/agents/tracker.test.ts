import { describe, expect, it } from 'vitest';
import type { AgentResult, AgentTool } from '../services';
import type { RunState } from '../types';
import { ZERO_USAGE } from '../types';
import { RunStore } from './run-store';
import { AgentTracker } from './tracker';

function setup(showThinking = true) {
  const updates: RunState[] = [];
  const store = new RunStore(
    { id: 'run1', projectId: 'p1', request: {} as RunState['request'], status: 'building', agents: [], usage: ZERO_USAGE, learnedShortcuts: [], pendingMedia: 0, log: [], startedAt: 0 },
    (s) => updates.push(s),
    0,
  );
  const tracker = new AgentTracker(store, { role: 'builder', title: 'Builder', model: 'claude-opus-5-5' }, { showThinking });
  const write: AgentTool = { name: 'write_file', description: '', inputSchema: { type: 'object', properties: {} }, execute: async () => 'ok', summarize: (input) => `Wrote ${String(input.path)}` };
  return { store, tracker, updates, events: tracker.events([write]) };
}

describe('AgentTracker', () => {
  it('streams text per turn and discards a re-sent turn', () => {
    const { tracker, events } = setup();
    tracker.start();
    events.onTurnStart?.(1);
    events.onTextDelta?.('Planning');
    events.onTurnStart?.(2);
    events.onTextDelta?.('Half a sen');
    events.onStreamRetry?.(2, 1);
    events.onTurnStart?.(2);
    events.onTextDelta?.('Writing the files.');
    expect(tracker.state?.text).toBe('Planning\n\nWriting the files.');
    expect(tracker.state?.turns).toBe(2);
  });

  it('shows tool input while it streams and drops calls of a re-sent turn', () => {
    const { tracker, events } = setup();
    tracker.start();
    events.onTurnStart?.(1);
    events.onToolCallStart?.({ id: 'tu1', name: 'write_file' });
    events.onToolInputDelta?.('tu1', '{"path": "main.js", "content": "CV.st');
    expect(tracker.state?.toolCalls[0]).toMatchObject({ id: 'tu1', status: 'streaming' });
    expect(tracker.state?.toolCalls[0].inputPreview).toContain('main.js');
    events.onStreamRetry?.(1, 1);
    expect(tracker.state?.toolCalls).toHaveLength(0);

    events.onTurnStart?.(1);
    events.onToolCallStart?.({ id: 'tu2', name: 'write_file' });
    events.onToolCallEnd?.({ id: 'tu2', name: 'write_file', input: { path: 'main.js', content: 'x' }, output: 'ok', isError: false, ms: 3 });
    expect(tracker.state?.toolCalls).toEqual([expect.objectContaining({ id: 'tu2', status: 'done', summary: 'Wrote main.js' })]);
  });

  it('counts live usage and reconciles it with the final result', () => {
    const { store, tracker, events } = setup();
    tracker.start();
    events.onUsage?.({ input: 100, output: 10, cacheRead: 0, cacheWrite: 0 }, 'claude-opus-5-5');
    events.onUsage?.({ input: 50, output: 5, cacheRead: 0, cacheWrite: 0 }, 'claude-opus-5-5');
    expect(store.get().usage.input).toBe(150);
    const result = { text: '', fullText: '', stopReason: 'end_turn', usage: { input: 200, output: 20, cacheRead: 0, cacheWrite: 0 }, turns: 3, modelUsed: 'claude-opus-5-5' } as AgentResult;
    tracker.finishSession(result);
    expect(store.get().usage).toMatchObject({ input: 200, output: 20 });
    // A second session (fix round) adds to the first.
    tracker.start();
    events.onUsage?.({ input: 30, output: 3, cacheRead: 0, cacheWrite: 0 }, 'claude-opus-5-5');
    tracker.finishSession({ ...result, usage: { input: 40, output: 4, cacheRead: 0, cacheWrite: 0 }, turns: 1 });
    expect(store.get().usage).toMatchObject({ input: 240, output: 24 });
    expect(tracker.state?.turns).toBe(4);
  });

  it('hides thinking unless enabled and settles open calls', () => {
    const { tracker, events } = setup(false);
    tracker.start();
    events.onTurnStart?.(1);
    events.onThinkingDelta?.('secret plan');
    expect(tracker.state?.thinking).toBe('');
    const id = tracker.syntheticStart('write_file', 'main.js');
    tracker.settleOpenCalls('error');
    expect(tracker.state?.toolCalls.find((c) => c.id === id)).toMatchObject({ status: 'error', summary: 'Stopped' });
  });

  it('hands out immutable snapshots', () => {
    const { tracker, events, updates } = setup();
    tracker.start();
    events.onTurnStart?.(1);
    events.onTextDelta?.('a');
    const before = updates.at(-1)!;
    const json = JSON.stringify(before);
    events.onTextDelta?.('b');
    expect(JSON.stringify(before)).toBe(json);
    expect(updates.at(-1)).not.toBe(before);
    expect(updates.at(-1)!.agents[0].text).toBe('ab');
  });
});
