/** set_project_meta: title, description, length, aspect, style and kind of the project. */
import type { AgentTool, ProjectGateway } from '../../services';
import type { AspectRatio, Project, ProjectKind, StyleId } from '../../types';
import { ASPECT_RATIOS, PROJECT_KINDS } from '../../types';
import { STYLE_GUIDES } from '../prompts/styles';
import { clamp, truncate } from '../util';
import type { ToolEnv } from './env';

const STYLE_IDS = Object.keys(STYLE_GUIDES) as StyleId[];
const KINDS = PROJECT_KINDS.filter((k) => k !== 'auto');

type MetaPatch = Parameters<ProjectGateway['setMeta']>[1];

/** Validated patch, or an error message naming the bad field. */
export function parseMetaPatch(input: Record<string, unknown>): { patch: MetaPatch } | { error: string } {
  const patch: MetaPatch = {};
  if (input.title !== undefined) {
    const t = typeof input.title === 'string' ? input.title.replace(/\s+/g, ' ').trim() : '';
    if (!t) return { error: 'title must be a non-empty string.' };
    patch.title = truncate(t, 60);
  }
  if (input.description !== undefined) {
    if (typeof input.description !== 'string') return { error: 'description must be a string.' };
    patch.description = truncate(input.description.trim(), 500);
  }
  if (input.durationSec !== undefined) {
    const d = Number(input.durationSec);
    if (!Number.isFinite(d) || d <= 0) return { error: 'durationSec must be a positive number of seconds.' };
    patch.durationSec = clamp(Math.round(d * 10) / 10, 1, 600);
  }
  if (input.aspect !== undefined) {
    if (!(ASPECT_RATIOS as readonly unknown[]).includes(input.aspect)) return { error: `aspect must be one of ${ASPECT_RATIOS.join(', ')}.` };
    patch.aspect = input.aspect as AspectRatio;
  }
  if (input.style !== undefined) {
    if (!(STYLE_IDS as unknown[]).includes(input.style)) return { error: `style must be one of ${STYLE_IDS.join(', ')}.` };
    patch.style = input.style as StyleId;
  }
  if (input.kind !== undefined) {
    if (!(KINDS as readonly unknown[]).includes(input.kind)) return { error: `kind must be one of ${KINDS.join(', ')}.` };
    patch.kind = input.kind as Exclude<ProjectKind, 'auto'>;
  }
  if (!Object.keys(patch).length) return { error: 'Nothing to change: pass at least one of title, description, durationSec, aspect, style, kind.' };
  return { patch };
}

export function setProjectMetaTool(env: ToolEnv): AgentTool {
  return {
    name: 'set_project_meta',
    description:
      "Update the project's details: a short evocative title (2–5 words), a one-sentence description, the length in seconds (match CV.duration), and — only when the request calls for it — aspect, style or kind.",
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        description: { type: 'string' },
        durationSec: { type: 'number' },
        aspect: { type: 'string', enum: [...ASPECT_RATIOS] },
        style: { type: 'string', enum: STYLE_IDS },
        kind: { type: 'string', enum: KINDS },
      },
      additionalProperties: false,
    },
    async execute(input) {
      const r = parseMetaPatch(input);
      if ('error' in r) throw new Error(r.error);
      await env.projects.setMeta(env.projectId, r.patch);
      const p: Project | undefined = env.projects.get(env.projectId);
      return `Updated ${Object.keys(r.patch).join(', ')}.${p ? ` The project is now "${p.title}" · ${p.kind} · ${p.aspect} · ${p.style}${p.durationSec ? ` · ${p.durationSec} s` : ''}.` : ''}`;
    },
    summarize: (input) => (typeof input.title === 'string' ? `Named the project “${truncate(input.title, 40)}”` : 'Updated project details'),
  };
}
