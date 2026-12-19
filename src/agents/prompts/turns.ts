/**
 * User turns for the building agents. All volatile context (the request, the project, the
 * library, media availability, feedback) lives here so system prompts stay cacheable.
 */
import type { AssetMeta, AspectRatio, Project, RunDecision, RunPlan, PlanTask, RunRequest } from '../../types';
import { ROLE_TITLES } from './roles';

export const DESIGN_SIZE: Record<AspectRatio, [number, number]> = {
  '16:9': [1920, 1080],
  '9:16': [1080, 1920],
  '1:1': [1080, 1080],
  '4:5': [1080, 1350],
  '21:9': [2520, 1080],
};

export interface Brief {
  request: RunRequest;
  decision: RunDecision;
  project: Project;
  /** Effective length in seconds when the piece is timed. */
  durationSec?: number;
  styleGuide: string;
  attachments: AssetMeta[];
}

export function requestSection(b: Brief): string {
  return `<request>\n${b.request.prompt.trim()}\n</request>`;
}

export function briefSection(b: Brief): string {
  const { request, decision } = b;
  const [w, h] = DESIGN_SIZE[request.aspect] ?? DESIGN_SIZE['16:9'];
  const facts = [
    `Kind: ${decision.kind}${decision.auto.kind ? ' (chosen from the request)' : ' (chosen by the user)'}`,
    `Aspect: ${request.aspect} — design size ${w}×${h} units`,
    b.durationSec && decision.kind !== 'game' ? `Length: about ${b.durationSec} s` : decision.kind === 'game' ? 'Length: open-ended (a game)' : 'Length: your call — fit the content',
    `Style: ${request.style}`,
    `Scope: ${decision.complexity}`,
  ];
  const needs = Object.entries(decision.needs)
    .filter(([, v]) => v)
    .map(([k]) => NEED_LABEL[k] ?? k);
  if (needs.length) facts.push(`It calls for: ${needs.join(', ')}`);
  let out = `<brief>\n${facts.join('\n')}\n</brief>\n\n<style_guide>\n${b.styleGuide}\n</style_guide>`;
  if (b.attachments.length) {
    const list = b.attachments.map((a) => `- ${a.name} (${a.kind}${a.width && a.height ? ` ${a.width}×${a.height}` : ''}${a.duration ? `, ${a.duration.toFixed(1)} s` : ''})`).join('\n');
    out += `\n\n<attachments>\nThe user attached these project assets to the request (images are shown when possible). Use them as the request says — as visual references or directly in the piece by name:\n${list}\n</attachments>`;
  }
  return out;
}

const NEED_LABEL: Record<string, string> = {
  threeD: '3D',
  game: 'game mechanics',
  voice: 'voice (narration or dialogue)',
  music: 'music',
  sfx: 'sound effects',
  realisticMedia: 'realistic media',
};

function isNewProject(p: Project): boolean {
  return Object.keys(p.files ?? {}).length === 0;
}

/** Single-agent build. */
export function builderTurn(b: Brief, context: string, protocol: 'tools' | 'inline'): string {
  const task = isNewProject(b.project)
    ? `Create this piece from scratch as a complete, polished ${b.decision.kind}: index.html, main.js and whatever other files it needs.${protocol === 'tools' ? ' Check it with run_preview before you finish.' : ''}`
    : `This project already exists. Do what the request asks — change, extend or rebuild parts as needed — and keep the rest of the project working as it is. If the request is a small tweak, make a focused change rather than a rewrite.${protocol === 'tools' ? ' Check the result with run_preview before you finish.' : ''}`;
  const titleNote = /^untitled\b/i.test(b.project.title.trim()) || !b.project.title.trim() ? (protocol === 'tools' ? ' Give the project a short, evocative title with set_project_meta.' : '') : '';
  return [requestSection(b), briefSection(b), context, `<task>\n${task}${titleNote}\n</task>`].filter(Boolean).join('\n\n');
}

/** Director planning turn (structured output). */
export function directorTurn(b: Brief, context: string, maxTasks: number): string {
  const task = `Plan this production for a team of up to ${maxTasks} agents working in parallel (you may use fewer if the work doesn't split well). The integrator writes index.html and main.js afterwards and wires everything together, so don't assign those two files to tasks.${isNewProject(b.project) ? '' : ' This is a follow-up on an existing project: plan the changes the request asks for and keep what works.'}`;
  return [requestSection(b), briefSection(b), context, `<task>\n${task}\n</task>`].filter(Boolean).join('\n\n');
}

export function planSection(plan: RunPlan, focusTaskId?: string): string {
  const tasks = plan.tasks
    .map((t) => `- ${t.id}${t.id === focusTaskId ? ' (you)' : ''} · ${ROLE_TITLES[t.role] ?? t.role} · ${t.title} — owns ${t.files.length ? t.files.join(', ') : 'no files'}${t.dependsOn.length ? ` — after ${t.dependsOn.join(', ')}` : ''}`)
    .join('\n');
  return `<plan>\nTitle: ${plan.title}\n${plan.summary}\n\nShared contract:\n${plan.contract}\n\nTasks:\n${tasks}\n- integrator · writes index.html and main.js and wires everything together at the end\n</plan>`;
}

/** Worker in a multi-agent run. */
export function workerTurn(b: Brief, context: string, plan: RunPlan, task: PlanTask, protocol: 'tools' | 'inline', finishedReports: { task: PlanTask; report: string }[]): string {
  const own = task.files.length ? task.files.join(', ') : '(none — report what you built)';
  const deps = finishedReports.length
    ? `\n\n<finished_before_you>\n${finishedReports.map((r) => `${r.task.id} (${r.task.title}) reported:\n${r.report.trim() || '(no report)'}`).join('\n\n')}\n</finished_before_you>`
    : '';
  const write = protocol === 'tools' ? 'Write them with write_file and edit_file.' : 'Write them in FILE and EDIT blocks.';
  const work = `<your_task>\n${task.title}\n\n${task.instructions}\n\nFiles you own: ${own}\n${task.files.length ? write : ''}\n</your_task>`;
  return [requestSection(b), briefSection(b), planSection(plan, task.id), context + deps, work].filter(Boolean).join('\n\n');
}

/** Integrator after the workers. */
export function integratorTurn(b: Brief, context: string, plan: RunPlan, reports: { task: PlanTask; report: string; status: string }[], protocol: 'tools' | 'inline'): string {
  const rep = reports
    .map((r) => `<report task="${r.task.id}" title="${r.task.title.replace(/"/g, "'")}" status="${r.status}">\n${r.report.trim() || '(no report)'}\n</report>`)
    .join('\n');
  const task = `Integrate the team's work into one finished piece: write index.html and main.js, connect every part following the contract and the reports, make it consistent, and fix anything unfinished.${protocol === 'tools' ? ' Check it with run_preview and polish until it is right.' : ''}${/^untitled\b/i.test(b.project.title.trim()) && protocol === 'tools' ? ` Set the project title with set_project_meta (the plan calls it "${plan.title}").` : ''}`;
  return [requestSection(b), briefSection(b), planSection(plan), `<team_reports>\n${rep}\n</team_reports>`, context, `<task>\n${task}\n</task>`].filter(Boolean).join('\n\n');
}

/** QA fix round. */
export function fixTurn(o: { round: number; maxRounds: number; problems: string; framesNote: string; protocol: 'tools' | 'inline'; context?: string; request?: string }): string {
  const head = `The app ran the project headlessly (fix round ${o.round} of ${o.maxRounds}) and found problems:`;
  const how =
    o.protocol === 'tools'
      ? 'Fix them in the project files, then run run_preview to confirm. Fix root causes rather than hiding errors (no empty try/catch around broken code). When everything works, reply with your note for the user as before.'
      : 'Fix them with EDIT blocks (or FILE blocks for files that need a rewrite). Fix root causes rather than hiding errors. Then end with your short note for the user.';
  const parts = [o.request ? `<request>\n${o.request}\n</request>` : '', `${head}\n\n<problems>\n${o.problems}\n</problems>`, o.framesNote, o.context ?? '', how];
  return parts.filter(Boolean).join('\n\n');
}

/** Inline mode: ask to continue a cut-off answer. */
export function continueTurn(o: { original: string; written: string[]; cutOff?: { kind: string; path?: string }; errors: string[] }): string {
  const lines: string[] = [];
  lines.push(o.original);
  const progress: string[] = [];
  if (o.written.length) progress.push(`Already applied from your previous answer: ${o.written.join(', ')}. They are in the project now; don't repeat them.`);
  if (o.cutOff?.kind === 'file' && o.cutOff.path) progress.push(`Your previous answer was cut off while writing ${o.cutOff.path}. Write ${o.cutOff.path} again in full, from its first line, in a FILE block.`);
  else if (o.cutOff?.kind === 'edit' && o.cutOff.path) progress.push(`Your previous answer was cut off inside an EDIT block for ${o.cutOff.path}. Repeat that EDIT block in full.`);
  else if (o.cutOff) progress.push(`Your previous answer was cut off inside a ${o.cutOff.kind.toUpperCase()} block. Repeat it in full.`);
  if (o.errors.length) progress.push(`These operations failed and need another try:\n${o.errors.map((e) => `- ${e}`).join('\n')}`);
  progress.push('Continue with the remaining work. When everything is written, end with your short note.');
  lines.push(`<continue>\n${progress.join('\n\n')}\n</continue>`);
  return lines.join('\n\n');
}
