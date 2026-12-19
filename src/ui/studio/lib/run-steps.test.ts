import { describe, expect, it } from 'vitest';
import type { AgentState, RunState } from '../../../types';
import { ZERO_USAGE } from '../../../types';
import { deriveSteps, furthestStep, isActiveRun, latestActiveRun, runElapsedMs, statusLabel, stepOfStatus } from './run-steps';

function agent(role: AgentState['role'], title: string = role, extra: Partial<AgentState> = {}): AgentState {
  return { id: `${role}-${title}`, role, title, model: 'claude-opus-5-5', status: 'running', text: '', thinking: '', toolCalls: [], usage: ZERO_USAGE, turns: 1, ...extra };
}

function run(patch: Partial<RunState> = {}): RunState {
  return {
    id: 'r1',
    projectId: 'p1',
    request: { projectId: 'p1', prompt: 'make a thing', kind: 'auto', style: 'auto', aspect: '16:9', prefs: { model: 'auto', effort: 'auto', agents: 'auto', allowPremium: false, refusalFallback: true } },
    status: 'routing',
    agents: [],
    usage: ZERO_USAGE,
    learnedShortcuts: [],
    pendingMedia: 0,
    log: [],
    startedAt: 1000,
    ...patch,
  };
}

const states = (r: RunState) => deriveSteps(r).map((s) => `${s.id}:${s.state}`);

describe('run steps', () => {
  it('maps statuses to steps (integrating belongs to building)', () => {
    expect(stepOfStatus('integrating')).toBe('building');
    expect(stepOfStatus('queued')).toBeNull();
    expect(stepOfStatus('error')).toBeNull();
    expect(statusLabel('error')).toBe('Failed');
  });

  it('marks everything pending while queued', () => {
    expect(deriveSteps(run({ status: 'queued' })).every((s) => s.state === 'pending')).toBe(true);
  });

  it('shows the active step and completed ones before it', () => {
    const r = run({ status: 'building', plan: { title: 'x', summary: '', contract: '', tasks: [] }, agents: [agent('director'), agent('visual')] });
    expect(states(r)).toEqual(['routing:done', 'planning:done', 'building:active', 'testing:pending', 'fixing:pending', 'learning:pending', 'done:pending']);
  });

  it('marks planning skipped for single-agent runs and fixing skipped when QA passed', () => {
    const r = run({
      status: 'done',
      endedAt: 5000,
      agents: [agent('builder'), agent('qa'), agent('librarian')],
      qa: { ok: true, errors: [], warnings: [], screenshots: [], review: { pass: true, issues: [], summary: 'good' } },
      learnedShortcuts: ['s1'],
    });
    expect(states(r)).toEqual(['routing:done', 'planning:skipped', 'building:done', 'testing:done', 'fixing:skipped', 'learning:done', 'done:done']);
  });

  it('keeps fixing as done when QA found problems', () => {
    const r = run({ status: 'learning', agents: [agent('builder'), agent('qa')], qa: { ok: false, errors: ['TypeError'], warnings: [], screenshots: [] } });
    expect(states(r).slice(3, 6)).toEqual(['testing:done', 'fixing:done', 'learning:active']);
  });

  it('puts the error marker on the furthest step with evidence', () => {
    const failed = run({ status: 'error', error: 'boom', agents: [agent('builder')] });
    expect(furthestStep(failed)).toBe('building');
    expect(states(failed).slice(0, 4)).toEqual(['routing:done', 'planning:skipped', 'building:error', 'testing:pending']);
    const early = run({ status: 'cancelled' });
    expect(states(early)[0]).toBe('routing:error');
    const fixing = run({ status: 'error', agents: [agent('builder'), agent('qa', 'QA fix round 1')], qa: { ok: false, errors: ['x'], warnings: [], screenshots: [] } });
    expect(furthestStep(fixing)).toBe('fixing');
  });

  it('computes elapsed time and the latest active run', () => {
    expect(runElapsedMs({ startedAt: 1000 }, 4000)).toBe(3000);
    expect(runElapsedMs({ startedAt: 1000, endedAt: 2500 }, 9000)).toBe(1500);
    const a = run({ id: 'a', status: 'done', startedAt: 1 });
    const b = run({ id: 'b', status: 'building', startedAt: 2 });
    const c = run({ id: 'c', status: 'testing', startedAt: 3 });
    expect(latestActiveRun([a, b, c])?.id).toBe('c');
    expect(latestActiveRun([a])).toBeUndefined();
    expect(isActiveRun(b)).toBe(true);
  });
});
