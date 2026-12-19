/**
 * Holds one run's RunState. Every change replaces the changed objects (immutable updates), so
 * each snapshot handed to `onUpdate` is a fresh object that is never mutated afterwards, while
 * unchanged agents/logs keep their identity (cheap memoization in the UI). Emission is throttled
 * (~10/s, leading + trailing); terminal states flush immediately.
 */
import type { AgentState, RunLogEntry, RunState, RunStatus, TokenUsage } from '../types';
import { ZERO_USAGE } from '../types';
import { addUsage } from './util';

const TERMINAL: ReadonlySet<RunStatus> = new Set(['done', 'error', 'cancelled']);
const MAX_LOG = 300;

export interface UsageRecord {
  model: string;
  usage: TokenUsage;
}

export class RunStore {
  private state: RunState;
  private lastEmitted: RunState | null = null;
  private lastEmitAt = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;
  /** Token usage per agent (live) and for one-shot calls; run.usage is their sum. */
  private agentUsage = new Map<string, UsageRecord>();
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

  /** Live increment from AgentEvents.onUsage. */
  addAgentUsage(agentId: string, model: string, usage: TokenUsage): void {
    const rec = this.agentUsage.get(agentId);
    this.agentUsage.set(agentId, { model: rec?.model ?? model, usage: addUsage(rec?.usage ?? ZERO_USAGE, usage) });
    this.syncUsage(agentId);
  }

  /** Authoritative usage for an agent session (AgentResult.usage), added to earlier sessions of the same agent. */
  settleAgentUsage(agentId: string, model: string, sessionUsage: TokenUsage, liveDuringSession: TokenUsage): void {
    const rec = this.agentUsage.get(agentId);
    const before = rec ? subtract(rec.usage, liveDuringSession) : ZERO_USAGE;
    this.agentUsage.set(agentId, { model, usage: addUsage(before, sessionUsage) });
    this.syncUsage(agentId);
  }

  agentUsageOf(agentId: string): TokenUsage {
    return this.agentUsage.get(agentId)?.usage ?? ZERO_USAGE;
  }

  addCallUsage(model: string, usage: TokenUsage | undefined, agentId?: string): void {
    if (!usage) return;
    if (agentId) {
      this.addAgentUsage(agentId, model, usage);
      return;
    }
    this.callUsage.push({ model, usage });
    this.syncUsage();
  }

  /** Usage grouped by model (cost estimates). */
  usageByModel(): Map<string, TokenUsage> {
    const out = new Map<string, TokenUsage>();
    for (const r of [...this.agentUsage.values(), ...this.callUsage]) out.set(r.model, addUsage(out.get(r.model) ?? ZERO_USAGE, r.usage));
    return out;
  }

  private syncUsage(agentId?: string): void {
    let total: TokenUsage = ZERO_USAGE;
    for (const r of this.agentUsage.values()) total = addUsage(total, r.usage);
    for (const r of this.callUsage) total = addUsage(total, r.usage);
    const agentUsage = agentId ? this.agentUsage.get(agentId)?.usage : undefined;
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

function subtract(a: TokenUsage, b: TokenUsage): TokenUsage {
  return {
    input: Math.max(0, a.input - b.input),
    output: Math.max(0, a.output - b.output),
    cacheRead: Math.max(0, a.cacheRead - b.cacheRead),
    cacheWrite: Math.max(0, a.cacheWrite - b.cacheWrite),
  };
}
