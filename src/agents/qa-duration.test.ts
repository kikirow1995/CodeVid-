import { describe, expect, it } from 'vitest';
import type { ProjectGateway } from '../services';
import type { Project } from '../types';
import { syncDeclaredDuration, type PreviewCheck } from './qa';

function gateway(durationSec: number | undefined) {
  const patches: Partial<Project>[] = [];
  const project = { id: 'p1', durationSec } as Project;
  const projects = {
    get: (id: string) => (id === 'p1' ? project : undefined),
    setMeta: async (_id: string, patch: Partial<Project>) => {
      patches.push(patch);
      Object.assign(project, patch);
    },
  } as unknown as ProjectGateway;
  return { projects, patches };
}

const check = (patch: Partial<PreviewCheck>): PreviewCheck => ({ ran: true, errors: [], warnings: [], logs: [], frames: [], timedOut: false, blankRatio: 0, duration: 15, lint: [], ...patch });

describe('syncDeclaredDuration', () => {
  it('makes the project length follow CV.duration', async () => {
    const g = gateway(15);
    expect(await syncDeclaredDuration(g.projects, 'p1', check({ declaredDuration: 8 }))).toBe(true);
    expect(g.patches).toEqual([{ durationSec: 8 }]);
  });

  it('leaves the project alone when nothing is declared, nothing changed or the check did not run', async () => {
    const g = gateway(8);
    expect(await syncDeclaredDuration(g.projects, 'p1', check({}))).toBe(false);
    expect(await syncDeclaredDuration(g.projects, 'p1', check({ declaredDuration: 8 }))).toBe(false);
    expect(await syncDeclaredDuration(g.projects, 'p1', check({ ran: false, declaredDuration: 12 }))).toBe(false);
    expect(await syncDeclaredDuration(g.projects, 'nope', check({ declaredDuration: 12 }))).toBe(false);
    expect(g.patches).toEqual([]);
  });
});
