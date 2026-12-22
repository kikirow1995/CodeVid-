/**
 * Holds one run's RunState. Every change replaces the changed objects (immutable updates), so
 * each snapshot handed to `onUpdate` is a fresh object that is never mutated afterwards, while
 * unchanged agents/logs keep their identity (cheap memoization in the UI). Emission is throttled
 * (~10/s, leading + trailing); terminal states flush immediately.
 */
import { isLongPrompt } from '../claude';
import type { AgentState, RunLogEntry, RunState, RunStatus, TokenUsage } from '../types';
import { ZERO_USAGE } from '../types';
import { addUsage } from './util';

const TERMINAL: ReadonlySet<RunStatus> = new Set(['done', 'error', 'cancelled']);
const MAX_LOG = 300;

export interface UsageRecord {
  model: string;
  /** Requests billed at the model's long-prompt rate card (their prompt was long enough). */
  longPrompt: boolean;
  usage: TokenUsage;
}

export class RunStore {
  private state: RunState;
  private lastEmitted: RunState | null = null;
  private lastEmitAt = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;
  /**
   * Token usage per agent, model and rate card (live), and for one-shot calls; run.usage is their
   * sum. Per model because one session can span several (a refusal fallback answers on another
   * model), per rate card because a model can price long prompts higher (decided per request).
   */
  private agentUsage = new Map<string, Map<string, UsageRecord>>();
  private callUsage: UsageRecord[] = [];

  constructor(
    initial: RunState,
    private readonly onUpdate?: (run: RunState) => void,
    private readonly intervalMs = 100,
  ) {
    this.state = initial;
  }

  get(): RunState {
    return this.state;
  }

  /** Replace the state with `fn(state)` (fn must not mutate its argument). */
  update(fn: (s: RunState) => RunState): void {
    if (this.disposed) return;
    const next = fn(this.state);
    if (next === this.state) return;
    this.state = next;
    if (TERMINAL.has(next.status)) this.flush();
    else this.schedule();
  }

  patch(p: Partial<RunState>): void {
    this.update((s) => ({ ...s, ...p }));
  }

  setStatus(status: RunStatus): void {
    if (this.state.status === status) return;
    this.patch({ status });
  }

  log(level: RunLogEntry['level'], message: string): void {
    this.update((s) => {
      const log = s.log.length >= MAX_LOG ? s.log.slice(s.log.length - MAX_LOG + 1) : s.log.slice();
      log.push({ at: Date.now(), level, message });
      return { ...s, log };
    });
  }

  addAgent(agent: AgentState): void {
    this.update((s) => ({ ...s, agents: [...s.agents, agent] }));
  }

  agent(id: string): AgentState | undefined {
    return this.state.agents.find((a) => a.id === id);
  }

  updateAgent(id: string, fn: (a: AgentState) => AgentState): void {
    this.update((s) => {
      const i = s.agents.findIndex((a) => a.id === id);
      if (i < 0) return s;
      const next = fn(s.agents[i]);
      if (next === s.agents[i]) return s;
      const agents = s.agents.slice();
      agents[i] = next;
      return { ...s, agents };
    });
  }

  // ── usage accounting

  /** Live increment from AgentEvents.onUsage: one request's usage, on the model that produced it. */
  addAgentUsage(agentId: string, model: string, usage: TokenUsage): void {
    const longPrompt = isLongPrompt(model, usage);
    const records = new Map(this.agentUsage.get(agentId));
    const key = recordKey(model, longPrompt);
    records.set(key, { model, longPrompt, usage: addUsage(records.get(key)?.usage ?? ZERO_USAGE, usage) });
    this.agentUsage.set(agentId, records);
    this.syncUsage(agentId);
  }

  /**
   * Authoritative usage for an agent session (AgentResult.usage). What was counted live during the
   * session keeps its split by model and rate card; only the difference to the session's total is
   * booked, on the model that finished the session.
   */
  settleAgentUsage(agentId: string, model: string, sessionUsage: TokenUsage, liveDuringSession: TokenUsage): void {
    const records = new Map(this.agentUsage.get(agentId));
    const finalKey = recordKey(model, false);
    const keys = [finalKey, ...[...records.keys()].filter((k) => k !== finalKey)];
    const bump = (key: string, field: UsageField, by: number) => {
      const rec = records.get(key) ?? { model, longPrompt: false, usage: ZERO_USAGE };
      records.set(key, { ...rec, usage: { ...rec.usage, [field]: rec.usage[field] + by } });
    };
    for (const field of USAGE_FIELDS) {
      let diff = sessionUsage[field] - liveDuringSession[field];
      if (diff > 0) bump(finalKey, field, diff);
      // Counted more live than the session reports: take it back, final model first.
      for (const key of keys) {
        if (diff >= 0) break;
        const take = Math.min(records.get(key)?.usage[field] ?? 0, -diff);
        if (take > 0) bump(key, field, -take);
        diff += take;
      }
    }
    this.agentUsage.set(agentId, records);
    this.syncUsage(agentId);
  }

  agentUsageOf(agentId: string): TokenUsage {
    return sumUsage([...(this.agentUsage.get(agentId)?.values() ?? [])].map((r) => r.usage));
  }

  /** One-shot call usage (a single request, or its refusal-fallback parts summed). */
  addCallUsage(model: string, usage: TokenUsage | undefined, agentId?: string): void {
    if (!usage) return;
    if (agentId) {
      this.addAgentUsage(agentId, model, usage);
      return;
    }
    this.callUsage.push({ model, longPrompt: isLongPrompt(model, usage), usage });
    this.syncUsage();
  }

  /** Usage grouped by model and rate card (cost estimates). */
  usageByRate(): UsageRecord[] {
    const out = new Map<string, UsageRecord>();
    for (const r of [...[...this.agentUsage.values()].flatMap((records) => [...records.values()]), ...this.callUsage]) {
      const key = recordKey(r.model, r.longPrompt);
      out.set(key, { ...r, usage: addUsage(out.get(key)?.usage ?? ZERO_USAGE, r.usage) });
    }
    return [...out.values()];
  }

  /** Usage grouped by model. */
  usageByModel(): Map<string, TokenUsage> {
    const out = new Map<string, TokenUsage>();
    for (const r of this.usageByRate()) out.set(r.model, addUsage(out.get(r.model) ?? ZERO_USAGE, r.usage));
    return out;
  }

  private syncUsage(agentId?: string): void {
    let total: TokenUsage = ZERO_USAGE;
    for (const r of this.usageByRate()) total = addUsage(total, r.usage);
    const agentUsage = agentId && this.agentUsage.has(agentId) ? this.agentUsageOf(agentId) : undefined;
    this.update((s) => {
      let agents = s.agents;
      if (agentId && agentUsage) {
        const i = agents.findIndex((a) => a.id === agentId);
        if (i >= 0) {
          agents = agents.slice();
          agents[i] = { ...agents[i], usage: agentUsage };
        }
      }
      return { ...s, usage: total, agents };
    });
  }

  // ── emission

  flush(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.emit();
  }

  dispose(): void {
    this.flush();
    this.disposed = true;
  }

  private schedule(): void {
    if (this.timer) return;
    const wait = this.lastEmitAt + this.intervalMs - Date.now();
    if (wait <= 0) {
      this.emit();
      return;
    }
    this.timer = setTimeout(() => {
      this.timer = null;
      this.emit();
    }, wait);
  }

  private emit(): void {
    if (this.state === this.lastEmitted || !this.onUpdate) return;
    this.lastEmitted = this.state;
    this.lastEmitAt = Date.now();
    try {
      this.onUpdate(this.state);
    } catch {
      // A failing UI listener must not break the run.
    }
  }
}

const USAGE_FIELDS = ['input', 'output', 'cacheRead', 'cacheWrite'] as const;
type UsageField = (typeof USAGE_FIELDS)[number];

function recordKey(model: string, longPrompt: boolean): string {
  return longPrompt ? `${model}\u0000long` : model;
}

function sumUsage(parts: Iterable<TokenUsage>): TokenUsage {
  let total: TokenUsage = ZERO_USAGE;
  for (const u of parts) total = addUsage(total, u);
  return total;
}
