/**
 * The FX chain: which passes run, in what order, with which LIVE parameter objects.
 *
 * Every pass name owns one params object for the lifetime of the page; fx.params(name)
 * returns it and renderers read it every frame, so tweens and direct mutation just work.
 * (Re)declaring a pass via use()/add() resets that object in place (identity is kept).
 */
import type { FxName, FxPassSpec } from '../api';
import { COMMON_PARAMS, PASSES, type ParamValue, type PassMeta } from './passes';
import { normalizeSpec, type NormalizedSpec } from './spec';
import type { WarnFn } from './warn';

export type LiveParams = Record<string, ParamValue>;

export interface ActivePass {
  readonly name: FxName;
  readonly meta: PassMeta;
  readonly params: LiveParams;
  readonly order: number;
  readonly seq: number;
}

export class FxChain {
  private readonly live = new Map<FxName, LiveParams>();
  private passes: ActivePass[] = [];
  private seq = 0;
  private signature = '';
  private readonly listeners = new Set<() => void>();

  constructor(private readonly warn: WarnFn) {}

  /** Passes in run order (stable array until the next change — safe to iterate per frame). */
  get list(): readonly ActivePass[] {
    return this.passes;
  }

  get names(): FxName[] {
    return this.passes.map((p) => p.name);
  }

  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** The live params object for a pass (created with defaults on first access). */
  params(name: FxName): LiveParams {
    let obj = this.live.get(name);
    if (!obj) {
      obj = {};
      this.reset(name, obj);
      this.live.set(name, obj);
    }
    return obj;
  }

  has(name: FxName): boolean {
    return this.passes.some((p) => p.name === name);
  }

  /**
   * Replace the chain. Also tolerates what AI code writes instead of an array:
   * fx.use('bloom'), fx.use('bloom', 'grain'), fx.use({ name: 'bloom' }), fx.use(false | 'none').
   */
  use(specs: readonly FxPassSpec[] | null | undefined, ...rest: unknown[]): void {
    const raw: unknown = specs;
    if (raw === false || (typeof raw === 'string' && /^(none|off|)$/i.test(raw.trim()))) specs = null;
    else if (raw != null && !Array.isArray(raw)) specs = [raw, ...rest] as FxPassSpec[];
    const list = specs ?? [];
    const sig = safeSignature(list);
    if (sig !== null && sig === this.signature) return; // called every frame with the same list
    const normalized = new Map<FxName, NormalizedSpec>();
    for (const spec of list) {
      const n = normalizeSpec(spec, this.warn);
      if (!n) continue;
      if (normalized.has(n.name)) this.warn(`dup:${n.name}`, `fx: '${n.name}' listed twice — the last one wins`);
      normalized.set(n.name, n);
    }
    this.passes = [];
    for (const n of normalized.values()) this.passes.push(this.declare(n));
    this.signature = sig ?? '';
    this.commit();
  }

  /** Add or re-declare one pass. Also tolerates add([...specs]) and add('bloom', { strength: 1 }). */
  add(spec: FxPassSpec, extra?: unknown): void {
    if (Array.isArray(spec)) {
      for (const s of spec as unknown[]) this.add(s as FxPassSpec);
      return;
    }
    if (typeof spec === 'string' && extra && typeof extra === 'object' && !Array.isArray(extra)) {
      spec = { ...(extra as Record<string, number | string | boolean>), name: spec };
    }
    const n = normalizeSpec(spec, this.warn);
    if (!n) return;
    const kept = this.passes.filter((p) => p.name !== n.name);
    kept.push(this.declare(n));
    this.passes = kept;
    this.signature = '';
    this.commit();
  }

  remove(name: FxName): void {
    const before = this.passes.length;
    this.passes = this.passes.filter((p) => p.name !== name);
    if (this.passes.length !== before) {
      this.signature = '';
      this.commit();
    }
  }

  private declare(n: NormalizedSpec): ActivePass {
    const params = this.params(n.name);
    this.reset(n.name, params);
    Object.assign(params, n.overrides);
    const meta = PASSES[n.name];
    return { name: n.name, meta, params, order: n.order ?? meta.rank, seq: this.seq++ };
  }

  private reset(name: FxName, obj: LiveParams): void {
    for (const [k, m] of Object.entries(PASSES[name].params)) obj[k] = m.def;
    obj.mix = COMMON_PARAMS.mix.def;
    obj.enabled = true;
  }

  private commit(): void {
    this.passes.sort((a, b) => a.order - b.order || a.seq - b.seq);
    for (const fn of this.listeners) {
      try {
        fn();
      } catch {
        /* a listener must not break the chain */
      }
    }
  }
}

function safeSignature(list: readonly unknown[]): string | null {
  try {
    return JSON.stringify(list);
  } catch {
    return null;
  }
}
