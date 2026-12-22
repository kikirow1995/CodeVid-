/**
 * Router: decides kind, complexity, team size, models and effort for a run. Explicit user
 * choices always win; the 'auto' parts come from a quick structured call on a cheap model, and a
 * keyword heuristic stands in whenever that call is unavailable, slow or invalid — routing never
 * fails a run.
 */
import type { ClaudeConnection } from '../services';
import type { ConnectionMode, EffortLevel, MediaCapability, ModelInfo, ModelTier, Project, RunDecision, RunRequest, Settings, TokenUsage } from '../types';
import { isUsableModel, modelForTier, modelLabel, modelOfFamilies, resolveEffort } from './models';
import { ROUTER_SCHEMA, ROUTER_SYSTEM, routerUserTurn } from './prompts/router';
import { clamp, isCancelled, parseLooseJson, withTimeout } from './util';

export type Kind = RunDecision['kind'];
export type Complexity = RunDecision['complexity'];
export type Needs = RunDecision['needs'];

export const KINDS: Kind[] = ['video', 'graphic', 'scene', 'movie', 'game', 'environment'];
export const COMPLEXITIES: Complexity[] = ['tiny', 'simple', 'moderate', 'complex', 'epic'];

/** The first request inside Claude waits for the viewer to answer Claude's permission question. */
const ROUTER_TIMEOUT_MS: Record<ConnectionMode, number> = { api: 25_000, 'claude-app': 90_000 };

export interface Classification {
  kind: Kind;
  complexity: Complexity;
  agents: number;
  needs: Needs;
  explanation: string;
}

export interface RouterInput {
  request: RunRequest;
  project?: Project;
  connection: ClaudeConnection;
  models: ModelInfo[];
  settings: Settings;
  mediaAvailable: Partial<Record<MediaCapability, boolean>>;
  signal: AbortSignal;
  onCall?(info: { model: string; usage?: TokenUsage; error?: string }): void;
  log?(level: 'info' | 'warn', message: string): void;
  /** Milliseconds before the routing call is abandoned for the heuristic. */
  timeoutMs?: number;
}

export interface RouterOutput {
  decision: RunDecision;
  routedBy: 'model' | 'heuristic' | 'user';
  routerModel?: string;
}

/** Which parts of the decision are automatic (a pinned model that isn't available counts as auto). */
export function autoFlags(request: RunRequest, models: ModelInfo[]): RunDecision['auto'] {
  const prefs = request.prefs;
  return {
    model: prefs.model === 'auto' || !prefs.model || !isUsableModel(models, prefs.model),
    effort: prefs.effort === 'auto' || !prefs.effort,
    agents: prefs.agents === 'auto' || typeof prefs.agents !== 'number' || !Number.isFinite(prefs.agents),
    kind: request.kind === 'auto',
  };
}

/** The quick model that classifies requests: newest Haiku, else Sonnet. */
export function routerModelFor(models: ModelInfo[]): string {
  return modelOfFamilies(models, ['haiku', 'sonnet'], modelForTier(models, 'fast', false));
}

/** True when decideRun will ask a model (some part is automatic). */
export function wantsRouterCall(request: RunRequest, models: ModelInfo[]): boolean {
  const a = autoFlags(request, models);
  return a.model || a.effort || a.agents || a.kind;
}

export async function decideRun(input: RouterInput): Promise<RouterOutput> {
  const { request, models, connection } = input;
  const prefs = request.prefs;
  const auto = autoFlags(request, models);
  if (prefs.model && prefs.model !== 'auto' && auto.model) {
    input.log?.('warn', `The chosen model "${prefs.model}" isn't available to this connection, so the router picks one instead.`);
  }

  const heuristic = heuristicClassify(request, input.project);
  let cls = heuristic;
  let routedBy: RouterOutput['routedBy'] = auto.model || auto.effort || auto.agents || auto.kind ? 'heuristic' : 'user';
  let routerModel: string | undefined;

  if (routedBy === 'heuristic') {
    const cheap = routerModelFor(models);
    routerModel = cheap;
    try {
      const fromModel = await withTimeout(input.timeoutMs ?? ROUTER_TIMEOUT_MS[connection.capabilities.mode], input.signal, async (signal) => {
        const res = await connection.complete({
          model: cheap,
          effort: resolveEffort(models, cheap, 'low', connection.capabilities.efforts),
          system: ROUTER_SYSTEM,
          prompt: routerUserTurn(request, input.project, input.mediaAvailable, auto),
          jsonSchema: ROUTER_SCHEMA,
          // A short JSON answer, plus room for the thinking current models may do anyway (it
          // counts toward the cap; `thinking: false` only stops asking for it).
          maxTokens: 2_000,
          thinking: false,
          signal,
        });
        input.onCall?.({ model: res.modelUsed || cheap, usage: res.usage });
        return sanitizeClassification(res.json ?? parseLooseJson(res.text), heuristic);
      });
      if (fromModel) {
        cls = fromModel;
        routedBy = 'model';
      } else input.log?.('warn', 'Routing answer was not usable; using the built-in heuristic.');
    } catch (e) {
      if (isCancelled(e, input.signal)) throw e;
      input.onCall?.({ model: cheap, error: e instanceof Error ? e.message : String(e) });
      input.log?.('warn', 'Quick routing call failed; using the built-in heuristic.');
    }
  }

  const decision = composeDecision(cls, input, auto);
  return { decision, routedBy, routerModel };
}

/** Merge the classification with explicit user choices into a RunDecision. */
export function composeDecision(cls: Classification, input: Pick<RouterInput, 'request' | 'models' | 'settings' | 'connection' | 'project'>, auto: RunDecision['auto']): RunDecision {
  const { request, models, connection } = input;
  const prefs = request.prefs;
  const caps = connection.capabilities;
  const kind: Kind = auto.kind ? cls.kind : (request.kind as Kind);
  const complexity = cls.complexity;

  let agents: number;
  if (!auto.agents) agents = clamp(Math.round(prefs.agents as number), 1, 8);
  else {
    const [lo, hi] = AGENT_RANGE[complexity];
    agents = clamp(Math.round(cls.agents || lo), lo, hi);
    if (caps.mode === 'claude-app' || caps.fileProtocol === 'inline') agents = Math.min(agents, Math.max(1, caps.maxParallel + 1));
  }

  let leadModel: string;
  let workerModel: string;
  if (!auto.model) {
    leadModel = workerModel = prefs.model;
  } else {
    const [leadTier, workerTier] = TIERS[complexity];
    leadModel = modelForTier(models, leadTier === 'premium' && !prefs.allowPremium ? 'max' : leadTier, prefs.allowPremium);
    workerModel = modelForTier(models, workerTier, false);
  }

  const [leadRaw, workerRaw]: [EffortLevel, EffortLevel] = auto.effort ? EFFORTS[complexity] : [prefs.effort as EffortLevel, prefs.effort as EffortLevel];
  const leadEffort = resolveEffort(models, leadModel, leadRaw, caps.efforts);
  const workerEffort = resolveEffort(models, workerModel, workerRaw, caps.efforts);

  const needs: Needs = { ...cls.needs };
  if (kind === 'game') needs.game = true;
  if (kind === 'environment') needs.threeD = true;

  const reasoning = explain(cls, { kind, agents, leadModel, workerModel, auto, models });
  return { kind, complexity, leadModel, workerModel, leadEffort, workerEffort, agents, needs, reasoning, auto };
}

const AGENT_RANGE: Record<Complexity, [number, number]> = {
  tiny: [1, 1],
  simple: [1, 1],
  moderate: [2, 3],
  complex: [4, 6],
  epic: [4, 6],
};

/** [lead tier, worker tier]. 'premium' leads only when the user allows premium models. */
const TIERS: Record<Complexity, [ModelTier, ModelTier]> = {
  tiny: ['balanced', 'balanced'],
  simple: ['balanced', 'balanced'],
  moderate: ['max', 'balanced'],
  complex: ['premium', 'max'],
  epic: ['premium', 'max'],
};

const EFFORTS: Record<Complexity, [EffortLevel, EffortLevel]> = {
  tiny: ['low', 'low'],
  simple: ['medium', 'medium'],
  moderate: ['high', 'medium'],
  complex: ['high', 'high'],
  epic: ['xhigh', 'high'],
};

function explain(cls: Classification, d: { kind: Kind; agents: number; leadModel: string; workerModel: string; auto: RunDecision['auto']; models: ModelInfo[] }): string {
  const base = cls.explanation.trim() || `${capitalize(cls.complexity)} ${d.kind}.`;
  const team = d.agents === 1 ? 'one agent builds it' : `a team of ${d.agents} agents`;
  const models = d.leadModel === d.workerModel || d.agents === 1 ? modelLabel(d.models, d.leadModel) : `${modelLabel(d.models, d.leadModel)} leads, ${modelLabel(d.models, d.workerModel)} builds`;
  const sentence = base.endsWith('.') ? base : `${base}.`;
  return `${sentence} ${capitalize(team)} (${models}).`;
}

function capitalize(s: string): string {
  return s ? s[0].toUpperCase() + s.slice(1) : s;
}

// ───────────────────────────── classification ─────────────────────────────

/** Validate a model answer field by field; anything missing falls back to the heuristic. */
export function sanitizeClassification(raw: unknown, fallback: Classification): Classification | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const kind = KINDS.includes(r.kind as Kind) ? (r.kind as Kind) : null;
  const complexity = COMPLEXITIES.includes(r.complexity as Complexity) ? (r.complexity as Complexity) : null;
  if (!kind && !complexity) return null;
  const n = typeof r.agents === 'number' && Number.isFinite(r.agents) ? Math.round(r.agents) : fallback.agents;
  const needsRaw = (r.needs && typeof r.needs === 'object' ? r.needs : {}) as Record<string, unknown>;
  const needs = { ...fallback.needs };
  for (const k of Object.keys(needs) as (keyof Needs)[]) if (typeof needsRaw[k] === 'boolean') needs[k] = needsRaw[k] as boolean;
  const explanation = typeof r.explanation === 'string' ? r.explanation.replace(/\s+/g, ' ').trim().slice(0, 240) : '';
  return { kind: kind ?? fallback.kind, complexity: complexity ?? fallback.complexity, agents: clamp(n, 1, 8), needs, explanation: explanation || fallback.explanation };
}

const KIND_PATTERNS: Record<Kind, { strong: RegExp; weak?: RegExp }> = {
  game: {
    strong: /\b(game|playable|platformer|shoot[- ]?'?em[- ]?up|shmup|roguelike|tower[- ]defen[cs]e|endless runner|flappy|tetris|breakout|pong|asteroids|match[- ]?3|arcade|rpg)\b/i,
    weak: /\b(levels?|boss|enemies|high ?score|lives|joystick|d-?pad|power[- ]?ups?|play as|collect coins|tap to (jump|play|start))\b/i,
  },
  environment: {
    strong: /\b(3d (world|environment|scene|landscape|city|room|space)|three\.?js|fly[- ]?through|walk[- ]?through|explorable|open world|first[- ]person|voxel world|terrain)\b/i,
    weak: /\b(3d|webgl|explore|planet surface|space station|island|orbit around)\b/i,
  },
  movie: {
    strong: /\b(movie|short film|film|story|storyline|tale|episode|animated short|cartoon short|fairy ?tale|bedtime story|sitcom|skit)\b/i,
    weak: /\b(characters?|dialogue|conversation|narrat(?:ed|ion|or)|plot|hero|villain|chapter)\b/i,
  },
  graphic: {
    strong: /\b(logo|sting|title card|lower[- ]third|infographic|data ?vi[sz]|visuali[sz]ation|chart|loading animation|loader|badge|icon animation|motion graphic|animated poster|seamless loop|gif)\b/i,
    weak: /\b(loop(?:ing)?|banner|poster|typography|countdown)\b/i,
  },
  scene: {
    strong: /\b(ambient scene|aquarium|diorama|living wallpaper|screensaver|lo-?fi (?:room|scene)|cozy (?:room|cabin|scene)|rainy window|campfire|fireplace)\b/i,
    weak: /\b(scene|ambien(?:t|ce)|atmospher(?:e|ic)|landscape|seascape|night sky|relaxing|calming|peaceful)\b/i,
  },
  video: {
    strong: /\b(video|promo|commercial|advert|ad spot|trailer|teaser|explainer|tutorial|reel|tiktok|youtube|instagram|product (?:video|demo|launch)|announcement|kinetic typography|lyric video|slideshow|recap|montage)\b/i,
    weak: /\b(clip|intro|outro|social|shorts?)\b/i,
  },
};

const KIND_PRIORITY: Kind[] = ['game', 'environment', 'movie', 'graphic', 'scene', 'video'];
const EDIT_WORDS = /\b(make|change|add|remove|delete|fix|tweak|adjust|slower|faster|bigger|smaller|brighter|darker|colou?rs?|font|text|title|replace|swap|move|shorter|longer|louder|quieter|more|less|instead|again|also|update|rename)\b/i;

export function heuristicClassify(request: RunRequest, project?: Project): Classification {
  const text = request.prompt ?? '';
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  const hasFiles = !!project && Object.keys(project.files ?? {}).length > 0;

  // Kind
  let kind: Kind = 'video';
  let best = 0;
  for (const k of KIND_PRIORITY) {
    const p = KIND_PATTERNS[k];
    const score = (p.strong.test(text) ? 3 : 0) + (p.weak?.test(text) ? 1 : 0);
    if (score > best) {
      best = score;
      kind = k;
    }
  }
  if (request.kind !== 'auto') kind = request.kind as Kind;
  else if (hasFiles && project && project.kind !== 'auto' && best < 3) kind = project.kind as Kind;

  // Complexity
  let level: number;
  if (hasFiles && words <= 30 && EDIT_WORDS.test(text)) level = 0;
  else if (words < 30) level = 1;
  else if (words < 90) level = 2;
  else if (words < 220) level = 3;
  else level = 4;
  if (!hasFiles && level === 1 && (kind === 'game' || kind === 'environment' || kind === 'movie')) level = 2;
  const dur = request.durationSec ?? 0;
  if (dur >= 180) level = Math.max(level, 4);
  else if (dur >= 90) level = Math.max(level, 3);
  else if (dur >= 45) level = Math.max(level, 2);
  if (/\b(\d+|several|multiple|many)\s+(scenes|levels|chapters|episodes|acts|characters|worlds)\b/i.test(text)) level = Math.min(4, Math.max(level, 2) + (level >= 2 ? 1 : 0));
  const complexity = COMPLEXITIES[clamp(level, 0, 4)];

  // Needs
  const silent = /\b(no (sound|audio|music)|without (sound|audio|music)|silent|muted?)\b/i.test(text);
  const needs: Needs = {
    threeD: kind === 'environment' || /\b(3d|three\.?js|webgl|voxel)\b/i.test(text),
    game: kind === 'game',
    voice: /\b(narrat\w*|voice[- ]?over|voiceover|voiced|dialogue|speak\w*|says|saying|talk\w*|read aloud|announcer|podcast|interview|host)\b/i.test(text),
    music: !silent && !/\bno music\b/i.test(text),
    sfx: !silent,
    realisticMedia: request.style === 'photoreal' || /\b(photo\w*|realistic|real[- ]life|live[- ]action|footage|hyper[- ]?real\w*|natural (voice|human voice)|real (voice|singer|song|people|person))\b/i.test(text),
  };
  const [lo] = AGENT_RANGE[complexity];
  return { kind, complexity, agents: lo, needs, explanation: '' };
}
