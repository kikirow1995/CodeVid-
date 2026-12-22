/**
 * Wrapping up a run: a version snapshot, a thumbnail from the most interesting captured frame, a
 * title for still-untitled projects, the final chat message, and the usage/cost totals.
 */
import { estimateCostUsd } from '../claude';
import type { RunDecision } from '../types';
import { blobToDataUrl, frameInterest } from './images';
import { stripInlineBlocks } from './inline-protocol';
import { modelOfFamilies, resolveEffort } from './models';
import type { RunStore } from './run-store';
import { currentProject, type RunContext } from './run-context';
import { scrubSecrets } from './secrets';
import { friendlyError, listJoin, truncate, withTimeout } from './util';

const KIND_NOUN: Record<RunDecision['kind'], string> = {
  video: 'video',
  graphic: 'motion graphic',
  scene: 'scene',
  movie: 'movie',
  game: 'game',
  environment: '3D world',
};

const IDEAS: Record<RunDecision['kind'], string[]> = {
  video: ['make the intro punchier', 'add a voice-over', 'try a 9:16 version for Reels'],
  graphic: ['swap the palette for something bolder', 'add a looping background', 'make the type more playful'],
  scene: ['add weather or time of day', 'make it loop seamlessly', 'add ambient sound'],
  movie: ['add a narrator', 'extend it with another scene', 'add a title card and credits'],
  game: ['add a boss or a new enemy', 'tune the difficulty', 'add power-ups and a high-score screen'],
  environment: ['change the time of day', 'add fog and particles', 'add a guided camera flythrough'],
};

export function isDefaultTitle(title: string | undefined): boolean {
  return !title?.trim() || /^untitled\b/i.test(title.trim());
}

const words = (s: string) =>
  s
    .toLowerCase()
    .replace(/…\s*$/, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/** Leading filler the app drops when it cuts a title from a prompt ("please make me a …"). */
const PROMPT_FILLER = /^(please )?((can|could) you )?((make|create|build|generate|design|produce|animate|write) (me |us )?)?((a|an|the|some) )?/;

/**
 * A provisional title the app cut from the start of the prompt ("8-second neon title sting that says
 * NEON…" for "An 8-second neon title sting that says NEON PULSE, with sparkles"): the first run may
 * replace it with a proper name.
 */
export function isPromptTitle(title: string | undefined, prompt: string): boolean {
  const t = words(title ?? '');
  return t.length > 0 && words(prompt).replace(PROMPT_FILLER, '').startsWith(t);
}

/** "make a neon synthwave intro for my channel" → "Neon synthwave intro" */
export function heuristicTitle(prompt: string): string {
  const cleaned = prompt
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(please\s+)?(can you\s+|could you\s+)?(make|create|build|generate|design|produce|render|animate|write|give)(\s+me)?\s+/i, '')
    .replace(/^(a|an|the|some)\s+/i, '')
    .replace(/[.!?].*$/, '');
  const words = cleaned.split(' ').filter(Boolean);
  let title = '';
  for (const w of words) {
    const next = title ? `${title} ${w}` : w;
    if (next.length > 32 || /^(for|with|that|which|where|about|using|in|on|of|and)$/i.test(w)) break;
    title = next;
  }
  title = title || words.slice(0, 3).join(' ') || 'New project';
  return title[0].toUpperCase() + title.slice(1);
}

/** Short version label ("Neon synthwave intro for my…"). */
export function versionLabel(prompt: string): string {
  return truncate(prompt.replace(/\s+/g, ' ').trim() || 'Run', 48);
}

/** Total cost when every model used has known pricing. */
export function costOf(store: RunStore, rc: Pick<RunContext, 'models' | 'caps'>): number | undefined {
  if (!rc.caps.usageReporting) return undefined;
  let total = 0;
  for (const { model, longPrompt, usage } of store.usageByRate()) {
    if (!usage.input && !usage.output && !usage.cacheRead && !usage.cacheWrite) continue;
    const c = estimateCostUsd(model, usage, rc.models, { longPrompt });
    if (c === undefined) return undefined;
    total += c;
  }
  return total;
}

export async function snapshotRun(rc: RunContext, suffix = ''): Promise<void> {
  if (!rc.changedFiles.size) return;
  try {
    await rc.deps.projects.snapshot(rc.request.projectId, `${versionLabel(rc.request.prompt)}${suffix}`, rc.runId);
  } catch (e) {
    rc.log('warn', `Couldn't save a version: ${truncate(friendlyError(e), 160)}`);
  }
}

async function updateThumbnail(rc: RunContext): Promise<void> {
  const frames = rc.lastCheck?.frames ?? [];
  if (!frames.length) return;
  let best = frames[Math.floor(frames.length / 2)];
  let bestScore = -1;
  for (const f of frames.slice(0, 8)) {
    const score = await frameInterest(f.blob);
    if (score !== null && score > bestScore) {
      best = f;
      bestScore = score;
    }
  }
  const url = await blobToDataUrl(best.blob, { maxSize: 320, quality: 0.72, maxPassThroughBytes: 60 * 1024 });
  if (!url) return;
  try {
    await rc.deps.projects.setThumbnail(rc.request.projectId, url);
  } catch {
    /* a missing thumbnail is cosmetic */
  }
}

async function quickTitle(rc: RunContext): Promise<string | undefined> {
  const model = modelOfFamilies(rc.models, ['haiku', 'sonnet'], rc.decision.workerModel);
  try {
    const res = await withTimeout(20_000, rc.signal, (signal) =>
      rc.connection.complete({
        model,
        effort: resolveEffort(rc.models, model, 'low', rc.caps.efforts),
        prompt: `Give this ${KIND_NOUN[rc.decision.kind]} a short, evocative title of two to five words. The request was:\n"${truncate(rc.request.prompt, 600)}"\nAnswer with the title only.`,
        // A few words, plus room for the thinking current models may do anyway (it counts toward
        // the cap; `thinking: false` only stops asking for it).
        maxTokens: 1_024,
        thinking: false,
        signal,
      }),
    );
    rc.store.addCallUsage(res.modelUsed || model, res.usage);
    const line = (res.text.split('\n').find((l) => l.trim()) ?? '').trim().replace(/^(title:\s*)/i, '').replace(/^["'“”‘’*#\s]+|["'“”‘’*.\s]+$/g, '');
    return line.length >= 2 && line.length <= 60 ? line : undefined;
  } catch {
    // Failed, timed out or stopped: the heuristic title will do (a Stop doesn't undo a finished build).
    return undefined;
  }
}

async function nameProject(rc: RunContext): Promise<void> {
  const project = currentProject(rc);
  // Only the first version may replace a title cut from its own prompt; a user's title always stays.
  const provisional = isDefaultTitle(project.title) || (project.versions.length <= 1 && isPromptTitle(project.title, rc.request.prompt));
  if (!provisional) return;
  const planTitle = rc.plan?.title && !isDefaultTitle(rc.plan.title) && rc.plan.title !== 'Untitled production' ? rc.plan.title : undefined;
  const title = planTitle ?? (await quickTitle(rc)) ?? heuristicTitle(rc.request.prompt);
  try {
    await rc.deps.projects.setMeta(rc.request.projectId, { title: truncate(title, 60) });
  } catch (e) {
    rc.log('warn', `Couldn't name the project: ${truncate(friendlyError(e), 160)}`);
  }
}

/** An "Auto" project becomes what the router decided it is, so later runs and the library agree. */
async function settleKind(rc: RunContext): Promise<void> {
  const kind = rc.decision?.kind;
  if (!kind || currentProject(rc).kind !== 'auto') return;
  try {
    await rc.deps.projects.setMeta(rc.request.projectId, { kind });
  } catch (e) {
    rc.log('warn', `Couldn't save the project kind: ${truncate(friendlyError(e), 160)}`);
  }
}

/** The agent's note for the user, cleaned for chat (no protocol blocks or code). */
export function cleanNote(text: string): string {
  const prose = stripInlineBlocks(text)
    .replace(/```[\s\S]*?```/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return truncate(prose, 1500);
}

export function finalMessage(rc: RunContext): string {
  const project = currentProject(rc);
  const noun = KIND_NOUN[rc.decision.kind];
  let note = cleanNote(rc.lead?.note ?? '');
  if (!note) {
    const ideas = IDEAS[rc.decision.kind].map((i) => `“${i}”`);
    note = `Your ${noun} “${project.title}” is ready — press play to watch it. Want to take it further? Try ${listJoin(ideas.slice(0, 2))}, or ${ideas[2]}.`;
  }
  const extras: string[] = [];
  const check = rc.lastCheck;
  if (check?.ran && check.errors.length) {
    extras.push(`Heads-up: the automatic check still reports ${check.errors.length === 1 ? 'a problem' : `${check.errors.length} problems`} (${truncate(check.errors[0], 160)}). Ask me to fix it and I'll take another pass.`);
  } else if (check && !check.ran) {
    extras.push("I couldn't run the automatic check this time, so give it a look in the player.");
  }
  const jobs = rc.media.jobs();
  const running = jobs.filter((j) => j.status === 'running').map((j) => j.assetName);
  const failed = jobs.filter((j) => j.status === 'failed');
  if (running.length) extras.push(`${listJoin(running)} ${running.length === 1 ? 'is' : 'are'} still generating and will appear in the preview when ${running.length === 1 ? "it's" : "they're"} ready.`);
  if (failed.length) extras.push(`I couldn't generate ${listJoin(failed.map((j) => j.assetName))} (${truncate(failed[0].error ?? 'the provider failed', 140)}), so the piece uses drawn fallbacks.`);
  return scrubSecrets([note, ...extras].join('\n\n'), rc.secrets());
}

/**
 * Snapshot, thumbnail, name, final message. Each step is best effort, and a Stop no longer
 * interrupts them: the build is complete and its version saved, so the run still ends with its reply.
 */
export async function finishRun(rc: RunContext): Promise<string> {
  await snapshotRun(rc);
  await updateThumbnail(rc).catch(() => undefined);
  await nameProject(rc);
  await settleKind(rc);
  const text = finalMessage(rc);
  try {
    await rc.deps.projects.addMessage(rc.request.projectId, { role: 'assistant', text, runId: rc.runId });
  } catch (e) {
    rc.log('warn', `Couldn't add the reply to the chat: ${truncate(friendlyError(e), 160)}`);
  }
  return text;
}
