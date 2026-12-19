/** Per-run configuration: project/settings defaults + composer overrides → StartRunInput and a summary line. */
import type { AspectRatio, EffortLevel, ID, ModelInfo, Project, ProjectKind, RunPreferences, Settings, StyleId } from '../../../types';
import type { StartRunInput } from '../../../app/actions-types';
import { pluralize } from '../../kit/format';
import { effortLabel, kindLabel, shortModelName } from './run-format';

/** What the user changed for the next run only (RunPrefsSheet). */
export interface RunOverrides {
  kind?: ProjectKind;
  style?: StyleId;
  aspect?: AspectRatio;
  durationSec?: number;
  prefs?: Partial<RunPreferences>;
}

/** The fully resolved configuration shown in the sheet and summarised on the composer chip. */
export interface RunConfig {
  kind: ProjectKind;
  style: StyleId;
  aspect: AspectRatio;
  durationSec: number;
  model: 'auto' | string;
  effort: 'auto' | EffortLevel;
  agents: 'auto' | number;
  allowPremium: boolean;
}

type ProjectLike = Pick<Project, 'kind' | 'style' | 'aspect' | 'durationSec'>;

export function resolveRunConfig(project: ProjectLike | null | undefined, settings: Pick<Settings, 'run' | 'defaults'>, overrides: RunOverrides | null | undefined): RunConfig {
  const o = overrides ?? {};
  const p = o.prefs ?? {};
  return {
    kind: o.kind ?? project?.kind ?? settings.defaults.kind,
    style: o.style ?? project?.style ?? settings.defaults.style,
    aspect: o.aspect ?? project?.aspect ?? settings.defaults.aspect,
    durationSec: o.durationSec ?? project?.durationSec ?? settings.defaults.durationSec,
    model: p.model ?? settings.run.model,
    effort: p.effort ?? settings.run.effort,
    agents: p.agents ?? settings.run.agents,
    allowPremium: p.allowPremium ?? settings.run.allowPremium,
  };
}

/** Overrides that differ from the baseline (so "no change" stays undefined and runs follow defaults). */
export function diffOverrides(config: RunConfig, baseline: RunConfig): RunOverrides | null {
  const o: RunOverrides = {};
  if (config.kind !== baseline.kind) o.kind = config.kind;
  if (config.style !== baseline.style) o.style = config.style;
  if (config.aspect !== baseline.aspect) o.aspect = config.aspect;
  if (config.durationSec !== baseline.durationSec) o.durationSec = config.durationSec;
  const prefs: Partial<RunPreferences> = {};
  if (config.model !== baseline.model) prefs.model = config.model;
  if (config.effort !== baseline.effort) prefs.effort = config.effort;
  if (config.agents !== baseline.agents) prefs.agents = config.agents;
  if (config.allowPremium !== baseline.allowPremium) prefs.allowPremium = config.allowPremium;
  if (Object.keys(prefs).length) o.prefs = prefs;
  return Object.keys(o).length ? o : null;
}

/** Chip text: "Auto · 16:9", "Game · Opus 5.5 · High · 3 agents · 9:16". */
export function summarizeRunConfig(c: RunConfig, models: readonly ModelInfo[] = []): string {
  const parts = [c.kind === 'auto' ? 'Auto' : kindLabel(c.kind)];
  if (c.model !== 'auto') parts.push(shortModelName(c.model, models));
  if (c.effort !== 'auto') parts.push(effortLabel(c.effort));
  if (c.agents !== 'auto') parts.push(pluralize(c.agents, 'agent'));
  parts.push(c.aspect);
  return parts.join(' · ');
}

export function buildStartRunInput(prompt: string, attachments: readonly ID[], overrides: RunOverrides | null | undefined): StartRunInput {
  const input: StartRunInput = { prompt: prompt.trim() };
  if (attachments.length) input.attachments = [...attachments];
  if (overrides) {
    if (overrides.kind) input.kind = overrides.kind;
    if (overrides.style) input.style = overrides.style;
    if (overrides.aspect) input.aspect = overrides.aspect;
    if (overrides.durationSec !== undefined) input.durationSec = overrides.durationSec;
    if (overrides.prefs && Object.keys(overrides.prefs).length) input.prefs = { ...overrides.prefs };
  }
  return input;
}

/** Effort levels to offer for a model choice ('auto' → every level the catalogue knows). */
export function effortsFor(model: 'auto' | string, models: readonly ModelInfo[], all: readonly EffortLevel[]): EffortLevel[] {
  if (model === 'auto') return [...all];
  const m = models.find((x) => x.id === model);
  return m ? [...m.efforts] : [...all];
}

/** Keep the effort valid when the model changes. */
export function clampEffortChoice(effort: 'auto' | EffortLevel, available: readonly EffortLevel[]): 'auto' | EffortLevel {
  if (effort === 'auto') return effort;
  if (available.includes(effort)) return effort;
  return 'auto';
}
