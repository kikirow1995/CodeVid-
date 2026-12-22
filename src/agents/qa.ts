/**
 * QA: run the project headlessly (preview service), combine runtime errors with static script
 * checks, look at the captured frames with a vision review, and turn everything into a QaReport
 * for the feed plus a problem list for the fix round. Also powers the run_preview tool.
 */
import { toPreviewProject } from '../preview';
import type { AgentContentBlock, AgentImage, ClaudeConnection, PreviewService, ProjectGateway, ToolOutput } from '../services';
import type { HeadlessReport, ModelInfo, PreviewError, Project, QaReport } from '../types';
import { blobToAgentImage, blobToDataUrl } from './images';
import { checkProject, formatIssue, type ScriptIssue } from './lint';
import { resolveEffort } from './models';
import { REVIEW_SCHEMA, REVIEW_SYSTEM, reviewPrompt } from './prompts/review';
import { clamp, friendlyError, isCancelled, parseLooseJson, raceAbort, truncate, withTimeout } from './util';

export interface PreviewCheck {
  /** False when the preview itself could not run (not the project's fault). */
  ran: boolean;
  infraError?: string;
  /** Problems that must be fixed. */
  errors: string[];
  warnings: string[];
  logs: string[];
  frames: { t: number; blob: Blob }[];
  timedOut: boolean;
  blankRatio: number;
  stats?: HeadlessReport['stats'];
  duration: number;
  /** Length the piece declares itself (CV.duration), when it set one. */
  declaredDuration?: number;
  lint: ScriptIssue[];
}

export interface CheckDeps {
  preview: PreviewService;
  projects: ProjectGateway;
}

const MAX_ERRORS = 12;

/** Headless run + static checks of the project's current files. */
export async function runPreviewCheck(deps: CheckDeps, projectId: string, opts: { duration: number; signal: AbortSignal }): Promise<PreviewCheck> {
  const project = deps.projects.get(projectId);
  const duration = clamp(opts.duration || 8, 2, 40);
  const empty: PreviewCheck = { ran: false, errors: [], warnings: [], logs: [], frames: [], timedOut: false, blankRatio: 0, duration, lint: [] };
  if (!project) return { ...empty, infraError: 'The project is no longer available.' };

  const lint = checkProject(project.files ?? {});
  const lintErrors = lint.filter((i) => i.severity === 'error');
  const lintWarnings = lint.filter((i) => i.severity === 'warning');

  if (!Object.keys(project.files ?? {}).length) {
    return { ...empty, ran: true, errors: ['The project has no files yet: create index.html and main.js.'], lint };
  }

  let report: HeadlessReport;
  try {
    report = await raceAbort(deps.preview.runHeadless(toPreviewProject(project), {
      duration,
      captureHeight: 360,
      format: 'image/jpeg',
      quality: 0.8,
      timeoutMs: Math.min(75_000, 30_000 + duration * 800),
      signal: opts.signal,
    }), opts.signal);
  } catch (e) {
    if (isCancelled(e, opts.signal)) throw e;
    return {
      ...empty,
      infraError: `The preview couldn't run: ${friendlyError(e)}`,
      errors: lintErrors.map(formatIssue),
      warnings: lintWarnings.map(formatIssue),
      lint,
    };
  }

  const errors: string[] = [];
  const warnings: string[] = [];
  const seen = new Set<string>();
  for (const i of lintErrors) {
    seen.add(`${i.file}:${i.line}`);
    errors.push(formatIssue(i));
  }
  for (const e of report.errors ?? []) {
    const key = `${e.source ?? ''}:${e.line ?? ''}`;
    if (e.source && e.line && seen.has(key)) continue;
    const line = formatPreviewError(e);
    if (isWarningLike(e)) warnings.push(line);
    else errors.push(line);
  }
  if (report.timedOut) errors.push(`The preview did not finish within its time limit (it got to t=${(report.stats?.simulated ?? 0).toFixed(1)} s of ${duration} s). Look for an endless loop, a promise that never resolves in CV.start, or very heavy per-frame work.`);

  const missing = (report.info?.assetsMissing ?? []).filter(Boolean);
  for (const name of missing) {
    const asset = project.assets.find((a) => a.name === name);
    if (asset?.status === 'pending') warnings.push(`Asset "${name}" is still generating; the code must look fine without it until it arrives.`);
    else if (asset?.status === 'failed') errors.push(`Asset "${name}" failed to generate${asset.error ? ` (${truncate(asset.error, 120)})` : ''}: use a drawn fallback or another asset.`);
    else errors.push(`The code uses asset "${name}", which doesn't exist in the project. Use an existing asset name, generate it, or draw it with CV.`);
  }
  for (const font of report.info?.fontsFailed ?? []) warnings.push(`Font "${font}" failed to load (offline?): the fallback font is used — make sure the layout still works.`);

  const frames = (report.frames ?? []).filter((f) => f && f.blob).map((f) => ({ t: f.t, blob: f.blob }));
  const blank = report.stats?.blankFrames ?? 0;
  const blankRatio = frames.length ? clamp(blank / frames.length, 0, 1) : 0;
  if (frames.length && blank >= frames.length) errors.push('Every captured frame is blank (a single flat colour): nothing visible is being drawn. Check that drawing happens on the CV stage and that setup in CV.start completes.');
  else if (frames.length && blankRatio >= 0.5) errors.push(`${blank} of ${frames.length} captured frames are blank: much of the timeline shows nothing.`);
  else if (blank > 0) warnings.push(`${blank} of ${frames.length} captured frames are blank (fine for an intentional fade).`);
  if (!report.timedOut && report.stats && report.stats.startMs > 8000) warnings.push(`The piece took ${(report.stats.startMs / 1000).toFixed(1)} s to start: preload less or load lazily.`);
  if (report.stats && report.stats.avgFrameMs > 28) warnings.push(`Frames take ${report.stats.avgFrameMs.toFixed(0)} ms on average: too heavy for phones — reduce particles, shadows or draw calls.`);
  for (const i of lintWarnings) warnings.push(formatIssue(i));

  const logs = (report.logs ?? []).slice(-14).map((l) => `[${l.level} t=${l.t.toFixed(1)}] ${truncate(l.text, 200)}`);
  return {
    ran: true,
    errors: dedupe(errors).slice(0, MAX_ERRORS),
    warnings: dedupe(warnings).slice(0, MAX_ERRORS),
    logs,
    frames,
    timedOut: !!report.timedOut,
    blankRatio,
    stats: report.stats,
    duration,
    ...(declared(report) !== undefined ? { declaredDuration: declared(report) } : {}),
    lint,
  };
}

function declared(report: HeadlessReport): number | undefined {
  const d = report.info?.duration;
  return typeof d === 'number' && Number.isFinite(d) && d >= 0.5 && d <= 3600 ? Math.round(d * 10) / 10 : undefined;
}

/**
 * The project's length follows the piece: when the code declares CV.duration(8) the project (export
 * length, player, later checks) says 8 s rather than the 15 s default the run started with.
 */
export async function syncDeclaredDuration(projects: ProjectGateway, projectId: string, check: PreviewCheck): Promise<boolean> {
  const d = check.declaredDuration;
  if (!check.ran || d === undefined) return false;
  const project = projects.get(projectId);
  if (!project || (project.durationSec !== undefined && Math.abs(project.durationSec - d) < 0.05)) return false;
  await projects.setMeta(projectId, { durationSec: d });
  return true;
}

function isWarningLike(e: PreviewError): boolean {
  if (e.kind !== 'console') return false;
  return !/\b(\w*Error|Exception)\b|^\[CV\.lib/.test(e.message);
}

function formatPreviewError(e: PreviewError): string {
  const where = e.source ? `${e.source}${e.line ? `:${e.line}${e.column ? `:${e.column}` : ''}` : ''} ` : '';
  const when = Number.isFinite(e.t) ? ` (at t=${e.t.toFixed(1)} s${e.count && e.count > 1 ? `, ×${e.count}` : ''})` : '';
  return `${where}${truncate(e.message.replace(/\s+/g, ' '), 300)}${when}`;
}

function dedupe(items: string[]): string[] {
  return [...new Set(items)];
}

/** Text summary of a check for an agent (tool result or fix turn). */
export function formatCheck(check: PreviewCheck): string {
  if (!check.ran) return `${check.infraError ?? 'The preview could not run.'}${check.errors.length ? `\nStatic checks found:\n${check.errors.map((e) => `- ${e}`).join('\n')}` : ''}`;
  const parts: string[] = [];
  parts.push(check.errors.length ? `${check.errors.length} problem(s) to fix:\n${check.errors.map((e) => `- ${e}`).join('\n')}` : 'No errors.');
  if (check.warnings.length) parts.push(`Warnings:\n${check.warnings.map((w) => `- ${w}`).join('\n')}`);
  if (check.stats) parts.push(`Ran ${check.stats.simulated.toFixed(1)} s of virtual time in ${check.stats.frames} frames (avg ${check.stats.avgFrameMs.toFixed(1)} ms/frame), started in ${(check.stats.startMs / 1000).toFixed(1)} s.`);
  if (check.logs.length) parts.push(`Last log lines:\n${check.logs.join('\n')}`);
  if (check.frames.length) parts.push(`Captured ${check.frames.length} frames at ${check.frames.map((f) => `t=${f.t.toFixed(1)}s`).join(', ')}.`);
  return parts.join('\n\n');
}

export async function framesToImages(frames: { t: number; blob: Blob }[], max = 4): Promise<{ t: number; image: AgentImage }[]> {
  const out: { t: number; image: AgentImage }[] = [];
  for (const f of pickSpread(frames, max)) {
    const image = await blobToAgentImage(f.blob, { maxSize: 768, quality: 0.75 });
    if (image) out.push({ t: f.t, image });
  }
  return out;
}

function pickSpread<T>(items: T[], max: number): T[] {
  if (items.length <= max) return items;
  const out: T[] = [];
  for (let i = 0; i < max; i++) out.push(items[Math.round((i * (items.length - 1)) / (max - 1))]);
  return out;
}

/** run_preview tool output: text plus frames when the model can see images. */
export async function checkToToolOutput(check: PreviewCheck, vision: boolean): Promise<ToolOutput> {
  const text = formatCheck(check);
  if (!vision || !check.frames.length) return { text, isError: false };
  const imgs = await framesToImages(check.frames, 4);
  return imgs.length ? { text: `${text}\nThe frames follow in order.`, images: imgs.map((i) => i.image) } : { text };
}

// ───────────────────────────── vision review ─────────────────────────────

export interface Review {
  pass: boolean;
  score: number;
  issues: string[];
  summary: string;
}

/**
 * Output room for a review. The verdict is short, but adaptive thinking counts toward the cap and
 * can't be turned off on every model (Claude Opus 5.5 always thinks).
 */
export const REVIEW_MAX_TOKENS = 16_000;

/** The frames' review. null without frames; throws when Claude gave no usable verdict. */
export async function visionReview(o: {
  connection: ClaudeConnection;
  model: string;
  models: ModelInfo[];
  project: Project;
  request: string;
  kind: string;
  frames: { t: number; image: AgentImage }[];
  signal: AbortSignal;
  onUsage?(model: string, usage: import('../types').TokenUsage): void;
}): Promise<Review | null> {
  if (!o.frames.length) return null;
  const content: AgentContentBlock[] = [
    { type: 'text', text: reviewPrompt({ request: o.request, kind: o.kind, style: o.project.style, aspect: o.project.aspect, times: o.frames.map((f) => f.t), duration: o.project.durationSec }) },
    ...o.frames.map((f) => ({ type: 'image' as const, ...f.image })),
  ];
  const res = await withTimeout(120_000, o.signal, (signal) =>
    o.connection.complete({
      model: o.model,
      effort: resolveEffort(o.models, o.model, 'medium', o.connection.capabilities.efforts),
      system: REVIEW_SYSTEM,
      prompt: [{ role: 'user', content }],
      jsonSchema: REVIEW_SCHEMA,
      maxTokens: REVIEW_MAX_TOKENS,
      signal,
    }),
  );
  o.onUsage?.(res.modelUsed || o.model, res.usage);
  const review = sanitizeReview(res.json ?? parseLooseJson(res.text));
  // No verdict is a failed review, not a passing one.
  if (!review) throw new Error(res.stopReason === 'max_tokens' ? 'the review ran out of room before its verdict' : 'the review gave no usable verdict');
  return review;
}

export function sanitizeReview(raw: unknown): Review | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.pass !== 'boolean') return null;
  const issues = Array.isArray(r.issues) ? r.issues.filter((i): i is string => typeof i === 'string' && i.trim().length > 0).map((i) => truncate(i.trim(), 400)).slice(0, 8) : [];
  const score = typeof r.score === 'number' && Number.isFinite(r.score) ? clamp(r.score, 0, 10) : r.pass ? 7 : 4;
  return { pass: r.pass, score, issues, summary: typeof r.summary === 'string' ? truncate(r.summary.trim(), 300) : '' };
}

/** The review fails a piece only with something concrete to fix. */
export function reviewPasses(r: Review | null | undefined): boolean {
  if (!r) return true;
  if (!r.issues.length) return true;
  return r.pass && r.score >= 6;
}

// ───────────────────────────── report helpers ─────────────────────────────

export async function screenshotsOf(frames: { t: number; blob: Blob }[], max = 4): Promise<string[]> {
  const out: string[] = [];
  for (const f of pickSpread(frames, max)) {
    const url = await blobToDataUrl(f.blob, { maxSize: 400, quality: 0.65, maxPassThroughBytes: 120 * 1024 });
    if (url) out.push(url);
  }
  return out;
}

export function toQaReport(check: PreviewCheck, screenshots: string[], review: Review | null): QaReport {
  const warnings = [...check.warnings];
  if (!check.ran && check.infraError) warnings.unshift(check.infraError);
  return {
    ok: check.ran && check.errors.length === 0 && reviewPasses(review),
    errors: check.errors,
    warnings,
    screenshots,
    ...(review ? { review: { pass: reviewPasses(review), issues: review.issues, summary: review.summary } } : {}),
  };
}

/** Problems for the fix round (errors first, then review issues). */
export function problemsText(check: PreviewCheck, review: Review | null): string {
  const lines: string[] = [];
  for (const e of check.errors) lines.push(`- ${e}`);
  if (review && !reviewPasses(review)) {
    lines.push(`- Visual review (score ${review.score}/10): ${review.summary || 'needs work'}`);
    for (const i of review.issues) lines.push(`  - ${i}`);
  }
  if (check.warnings.length) {
    lines.push('Also worth a look:');
    for (const w of check.warnings.slice(0, 6)) lines.push(`- ${w}`);
  }
  return lines.join('\n');
}
