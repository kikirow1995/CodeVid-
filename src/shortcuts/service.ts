/**
 * The shortcut library service: an in-memory cache over Storage's shortcut rows, with
 * seeding, ranked retrieval, validation + dedupe on save, versioning, usage stats, an
 * approval inbox for learned shortcuts, import/export and change notifications.
 *
 * Mutations run one at a time (a promise queue), are persisted before the cache changes,
 * and notify subscribers afterwards. Stored objects are frozen: every change makes a new one.
 */
import type { PreviewService, ShortcutDraft, ShortcutSaveResult, ShortcutService, Storage } from '../services';
import type { ID, Shortcut, ShortcutIndexEntry, ShortcutKind } from '../types';
import { findDuplicate, mergeInto, newVersionOf, unionTags, unionWhenToUse } from './dedupe';
import { referencedIn as findReferences, referencedNames } from './references';
import { SearchIndex, mostUseful, searchShortcuts } from './search';
import { SEED_MANIFEST_KEY, isPristineBuiltin, planSeeding, readManifest, type SeedManifest } from './seeding';
import type { SeedShortcut } from './seeds/types';
import { parseLibrary, serializeLibrary, type ImportedItem } from './transfer';
import { bodyKey, contentHash, createId, freezeShortcut, isPlainRecord, isShortcutKind, normalizeTags, pushHistory, sameBody, thaw } from './util';
import {
  ShortcutValidationError,
  apiBreak,
  normalizeDraft,
  runtimeCheck,
  suggestFreeName,
  validateDraft,
  type RuntimeCheck,
} from './validate';

export const PROPOSALS_KEY = 'shortcuts:proposals';
/** Note of proposals made by importing a file (they need approval like learned updates). */
export const IMPORT_NOTE = 'Imported from a file';

export interface ShortcutServiceOptions {
  storage: Storage;
  /** For validating code shortcuts with a headless run (lazy; may be undefined in tests). */
  preview?: () => PreviewService | undefined;
  /** Built-in seeds; default: the bundled library (loaded lazily as its own chunk). */
  seeds?: readonly SeedShortcut[] | (() => Promise<readonly SeedShortcut[]>);
  now?: () => number;
  /** Real-time budget (ms) for the headless check of a code shortcut. Default 20000. */
  runtimeCheckMs?: number;
  /** Diagnostics sink (never receives secrets). Default console.warn. */
  log?: (message: string) => void;
  /** Called after each change made through this service (not after refresh()): tell other windows. */
  onLocalChange?: () => void;
}

type Origin = Parameters<ShortcutService['save']>[1];
type Patch = Parameters<ShortcutService['update']>[1];

const DRAFT_FIELDS = ['name', 'kind', 'title', 'description', 'whenToUse', 'tags', 'content', 'files', 'example', 'params'] as const;

function rejected(reason: string): ShortcutSaveResult {
  return { action: 'rejected', reason };
}

function toDraft(s: Shortcut): ShortcutDraft {
  const d: ShortcutDraft = {
    name: s.name,
    kind: s.kind,
    title: s.title,
    description: s.description,
    whenToUse: s.whenToUse,
    tags: [...s.tags],
    content: s.content,
  };
  if (s.files) d.files = { ...s.files };
  if (s.example) d.example = s.example;
  if (s.params) d.params = s.params;
  return d;
}

/** Repair rows from older builds / other devices so every invariant holds in memory. */
function sanitizeStored(raw: unknown): Shortcut | null {
  if (!isPlainRecord(raw)) return null;
  const s = raw as unknown as Shortcut;
  if (typeof s.id !== 'string' || typeof s.name !== 'string' || !isShortcutKind(s.kind)) return null;
  const now = Date.now();
  const stats = isPlainRecord(s.stats) ? s.stats : { uses: 0, wins: 0, losses: 0 };
  const out: Shortcut = {
    ...s,
    title: typeof s.title === 'string' ? s.title : s.name,
    description: typeof s.description === 'string' ? s.description : '',
    whenToUse: typeof s.whenToUse === 'string' ? s.whenToUse : '',
    tags: Array.isArray(s.tags) ? normalizeTags(s.tags) : [],
    content: typeof s.content === 'string' ? s.content : '',
    createdBy: s.createdBy === 'builtin' || s.createdBy === 'ai' ? s.createdBy : 'user',
    status: s.status === 'pending' || s.status === 'archived' ? s.status : 'active',
    version: typeof s.version === 'number' && s.version >= 1 ? s.version : 1,
    stats: { uses: Number(stats.uses) || 0, wins: Number(stats.wins) || 0, losses: Number(stats.losses) || 0, ...(stats.lastUsedAt ? { lastUsedAt: Number(stats.lastUsedAt) } : {}) },
    createdAt: typeof s.createdAt === 'number' ? s.createdAt : now,
    updatedAt: typeof s.updatedAt === 'number' ? s.updatedAt : now,
  };
  if (!Array.isArray(out.history)) delete out.history;
  return out;
}

export class ShortcutLibrary implements ShortcutService {
  private readonly storage: Storage;
  private readonly previewRef: () => PreviewService | undefined;
  private readonly seedSource: ShortcutServiceOptions['seeds'];
  private readonly now: () => number;
  private readonly checkMs: number;
  private readonly log: (message: string) => void;
  private readonly onLocalChange?: () => void;

  private readonly items = new Map<ID, Shortcut>();
  private loading: Promise<void> | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private searchIndex: SearchIndex | null = null;
  private readonly listeners = new Set<() => void>();
  /** Pending proposal id → id of the active shortcut it would update. */
  private proposals: Record<ID, ID> = {};

  constructor(opts: ShortcutServiceOptions) {
    this.storage = opts.storage;
    this.previewRef = opts.preview || (() => undefined);
    this.seedSource = opts.seeds;
    this.now = opts.now || (() => Date.now());
    this.checkMs = opts.runtimeCheckMs ?? 20_000;
    this.log = opts.log || ((m) => console.warn(`[shortcuts] ${m}`));
    this.onLocalChange = opts.onLocalChange;
  }

  // ───────────────────────────── plumbing ─────────────────────────────

  private load(): Promise<void> {
    if (!this.loading) {
      this.loading = (async () => {
        const rows = await this.storage.getAllShortcuts();
        this.items.clear();
        for (const raw of rows || []) {
          const s = sanitizeStored(raw);
          if (s) this.items.set(s.id, freezeShortcut(s));
        }
        const proposals = await this.kvGet<Record<ID, ID>>(PROPOSALS_KEY);
        this.proposals = {};
        if (isPlainRecord(proposals)) {
          for (const [pid, tid] of Object.entries(proposals)) if (typeof tid === 'string' && this.items.has(pid)) this.proposals[pid] = tid;
        }
        this.searchIndex = null;
      })().catch((e: unknown) => {
        this.loading = null;
        throw new Error(`Could not load the shortcut library (${e instanceof Error ? e.message : 'storage error'}). Reload the app; if it keeps happening, check free storage in Settings.`);
      });
    }
    return this.loading;
  }

  /** Run a mutation after every earlier one, with the library loaded. */
  private exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(() => this.load()).then(fn);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async kvGet<T>(key: string): Promise<T | undefined> {
    try {
      return await this.storage.kvGet<T>(key);
    } catch {
      return undefined;
    }
  }

  private async kvSet(key: string, value: unknown): Promise<void> {
    try {
      await this.storage.kvSet(key, value);
    } catch (e) {
      this.log(`could not save ${key}: ${e instanceof Error ? e.message : 'storage error'}`);
    }
  }

  private emit(local = true): void {
    this.searchIndex = null;
    if (local) {
      try {
        this.onLocalChange?.();
      } catch (e) {
        this.log(`change notice failed: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    for (const fn of [...this.listeners]) {
      try {
        fn();
      } catch (e) {
        this.log(`subscriber failed: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  }

  /** Persist, then publish to the cache. Throws a readable error when storage refuses. */
  private async persist(s: Shortcut): Promise<Shortcut> {
    try {
      await this.storage.putShortcut(s);
    } catch (e) {
      throw new Error(`Could not save “${s.title}” (${e instanceof Error ? e.message : 'storage error'}). Free up space in Settings → Storage and try again.`);
    }
    const frozen = freezeShortcut(s);
    this.items.set(s.id, frozen);
    return frozen;
  }

  private async drop(id: ID): Promise<void> {
    try {
      await this.storage.deleteShortcut(id);
    } catch (e) {
      throw new Error(`Could not delete the shortcut (${e instanceof Error ? e.message : 'storage error'}).`);
    }
    this.items.delete(id);
    if (this.proposals[id]) {
      delete this.proposals[id];
      await this.kvSet(PROPOSALS_KEY, this.proposals);
    }
  }

  private all(): Shortcut[] {
    return [...this.items.values()];
  }

  private byName(name: string, exceptId?: ID): Shortcut | undefined {
    const lower = name.toLowerCase();
    let ci: Shortcut | undefined;
    for (const s of this.items.values()) {
      if (s.id === exceptId) continue;
      if (s.name === name) return s;
      if (!ci && s.name.toLowerCase() === lower) ci = s;
    }
    return ci;
  }

  private isTaken = (name: string, exceptId?: ID): boolean => !!this.byName(name, exceptId);

  private getSearchIndex(): SearchIndex {
    if (!this.searchIndex) this.searchIndex = new SearchIndex(this.all());
    return this.searchIndex;
  }

  private preview(): PreviewService | undefined {
    try {
      return this.previewRef();
    } catch {
      return undefined;
    }
  }

  private async check(d: Pick<ShortcutDraft, 'name' | 'content' | 'example'>): Promise<RuntimeCheck> {
    const result = await runtimeCheck(this.preview(), d, { timeoutMs: this.checkMs, now: this.now() });
    if (result.status === 'skipped' && result.reason && result.reason !== 'preview unavailable') {
      this.log(`runtime check of ${d.name} skipped: ${result.reason}`);
    }
    return result;
  }

  private async loadSeeds(): Promise<readonly SeedShortcut[]> {
    const src = this.seedSource;
    if (Array.isArray(src)) return src;
    if (typeof src === 'function') return src();
    const mod = await import('./seeds');
    return mod.BUILTIN_SEEDS;
  }

  // ───────────────────────────── seeding ─────────────────────────────

  ensureSeeded(): Promise<void> {
    return this.exclusive(async () => {
      let seeds: readonly SeedShortcut[];
      try {
        seeds = await this.loadSeeds();
      } catch (e) {
        this.log(`built-in shortcuts unavailable: ${e instanceof Error ? e.message : String(e)}`);
        return;
      }
      const manifest = readManifest(await this.kvGet<SeedManifest>(SEED_MANIFEST_KEY));
      const plan = planSeeding(seeds, this.all(), manifest, this.now());
      let failed = 0;
      for (const s of plan.put) {
        try {
          await this.storage.putShortcut(s);
        } catch {
          failed++;
          // Unsaved seeds still work from memory this session; forget them so the next start retries.
          delete plan.manifest.entries[s.name];
        }
        this.items.set(s.id, freezeShortcut(s));
      }
      if (plan.manifestChanged || failed) await this.kvSet(SEED_MANIFEST_KEY, plan.manifest);
      if (failed) this.log(`${failed} built-in shortcut(s) could not be stored; they are available until the app restarts.`);
      if (plan.put.length) this.emit();
    });
  }

  // ───────────────────────────── reads ─────────────────────────────

  async list(filter: { status?: Shortcut['status']; kind?: ShortcutKind; createdBy?: Shortcut['createdBy'] } = {}): Promise<Shortcut[]> {
    await this.load();
    return this.all()
      .filter((s) => (!filter.status || s.status === filter.status) && (!filter.kind || s.kind === filter.kind) && (!filter.createdBy || s.createdBy === filter.createdBy))
      .sort((a, b) => b.updatedAt - a.updatedAt || a.title.localeCompare(b.title));
  }

  async get(nameOrId: string): Promise<Shortcut | undefined> {
    await this.load();
    if (typeof nameOrId !== 'string' || !nameOrId) return undefined;
    return this.items.get(nameOrId) || this.byName(nameOrId.trim());
  }

  async search(query: string, opts: { kinds?: ShortcutKind[]; limit?: number; includePending?: boolean } = {}): Promise<ShortcutIndexEntry[]> {
    await this.load();
    return searchShortcuts(this.getSearchIndex(), typeof query === 'string' ? query : '', { ...opts, now: this.now() });
  }

  async index(opts: { query?: string; limit?: number } = {}): Promise<ShortcutIndexEntry[]> {
    await this.load();
    const limit = Math.max(1, Math.min(200, Math.floor(opts.limit ?? 30)));
    const now = this.now();
    const query = typeof opts.query === 'string' ? opts.query.trim() : '';
    if (!query) return mostUseful(this.all(), { limit, now });
    const hits = searchShortcuts(this.getSearchIndex(), query, { limit, now });
    if (hits.length >= limit) return hits;
    const fill = mostUseful(this.all(), { limit: limit - hits.length, now, exclude: new Set(hits.map((h) => h.name)) });
    return [...hits, ...fill.map((e) => ({ ...e, score: 0 }))];
  }

  referencedIn(files: Record<string, { content: string }>): string[] {
    return findReferences(files);
  }

  /**
   * Code to inline into a preview for the given CV.lib names (active and pending code
   * shortcuts), plus the code shortcuts those call through CV.lib themselves — dependencies
   * first, each name once (cycles are harmless: every name is visited once).
   */
  async codeFor(names: string[]): Promise<{ name: string; code: string }[]> {
    await this.load();
    const out: { name: string; code: string }[] = [];
    const seen = new Set<string>();
    const visit = (name: unknown): void => {
      if (typeof name !== 'string' || seen.has(name)) return;
      seen.add(name);
      const s = this.byName(name);
      if (!s || s.kind !== 'code' || s.status === 'archived' || !s.content.trim()) return;
      for (const dep of referencedNames(s.content)) visit(dep);
      out.push({ name, code: s.content });
    };
    for (const name of names || []) visit(name);
    return out;
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  /**
   * Re-read the library from storage, after another window (sharing the database) changed it, so
   * this window neither shows nor writes back older copies of its shortcuts and proposals.
   */
  refresh(): Promise<void> {
    return this.exclusive(async () => {
      this.loading = null;
      await this.load();
      this.emit(false);
    });
  }

  // ───────────────────────────── save (validate → dedupe → store) ─────────────────────────────

  save(input: ShortcutDraft, origin: Origin): Promise<ShortcutSaveResult> {
    return this.exclusive(() => this.saveNow(input, origin)).catch((e: unknown) => rejected(e instanceof Error ? e.message : 'Could not save the shortcut.'));
  }

  private async saveNow(input: ShortcutDraft, origin: Origin): Promise<ShortcutSaveResult> {
    const now = this.now();
    const createdBy = origin?.createdBy === 'builtin' || origin?.createdBy === 'ai' ? origin.createdBy : 'user';
    const status: Shortcut['status'] = origin?.status === 'pending' || origin?.status === 'archived' ? origin.status : 'active';
    const note = typeof origin?.note === 'string' ? origin.note.trim().slice(0, 300) : '';
    let d = normalizeDraft(input);
    const problems = validateDraft(d, { requireExample: createdBy !== 'user' });
    if (problems.length) return rejected(problems.join(' '));

    const match = findDuplicate(d, this.all());
    if (match?.type === 'same-name' && match.target.name !== d.name) {
      // Same name in another letter case: adopt the stored spelling (CV.lib names are case-sensitive).
      const from = new RegExp(`\\bCV\\.lib\\.${d.name}\\b`, 'g');
      d = { ...d, name: match.target.name, example: d.example?.replace(from, `CV.lib.${match.target.name}`) };
    }
    if (match?.type === 'conflict') {
      const t = match.target;
      return rejected(`The name "${d.name}" already belongs to the ${t.kind} shortcut “${t.title}”. Use another name, e.g. "${suggestFreeName(d.name, (n) => this.isTaken(n))}".`);
    }

    if (match) {
      const target = match.target;
      // Same body, or a similar code/template one (replacing those could break projects): merge metadata.
      if (sameBody(d, target) || (match.type === 'similar' && (d.kind === 'code' || d.kind === 'template'))) {
        const merged = mergeInto(target, d, now, note || undefined);
        const reason =
          match.type === 'similar'
            ? `Similar to the existing ${target.kind} “${target.title}” (${target.name})${target.kind === 'code' ? `; use CV.lib.${target.name}` : ''}. To improve it, save it under the name "${target.name}".`
            : `Already in the library as “${target.title}”.`;
        if (!merged.changed) return { action: 'merged', shortcut: target, reason };
        const saved = await this.persist(merged.next);
        this.emit();
        return { action: 'merged', shortcut: saved, reason: `${reason} ${merged.summary}.` };
      }

      if (d.kind === 'code' && createdBy !== 'user') {
        const breaks = apiBreak(target.content, d.content);
        if (breaks) {
          return rejected(
            `Updating CV.lib.${target.name} this way would break projects that use it: ${breaks}. Keep the API backwards compatible, or save it under a new name such as "${suggestFreeName(target.name, (n) => this.isTaken(n))}".`,
          );
        }
      }
      if (d.kind === 'code') {
        const rc = await this.check({ ...d, name: target.name, example: d.example ?? target.example });
        if (rc.status === 'failed') return rejected(`The example failed when run: ${rc.errors.join(' | ')}`);
      }

      const viaSimilarity = match.type === 'similar';
      const versionNote = [viaSimilarity ? `Updated from similar draft "${d.name}"` : createdBy === 'ai' ? 'Improved by AI' : 'Updated', note].filter(Boolean).join(' — ');

      if (status === 'pending' && target.status === 'active') {
        const proposal = await this.propose(target, d, { createdBy, origin, now, note: versionNote });
        this.emit();
        return {
          action: 'updated',
          shortcut: proposal,
          reason: `Proposed as an update of “${target.title}” — it goes live when approved in the Shortcuts inbox.`,
        };
      }
      const next = newVersionOf(target, d, now, { keepTitle: viaSimilarity, note: versionNote });
      if (origin?.runId) next.sourceRunId = origin.runId;
      if (origin?.projectId) next.sourceProjectId = origin.projectId;
      const saved = await this.persist(next);
      this.emit();
      return { action: 'updated', shortcut: saved, reason: viaSimilarity ? `Saved as version ${saved.version} of the similar “${target.title}” (${target.name}).` : undefined };
    }

    if (d.kind === 'code') {
      const rc = await this.check(d);
      if (rc.status === 'failed') return rejected(`The example failed when run: ${rc.errors.join(' | ')}`);
    }
    const s: Shortcut = {
      id: createId(),
      ...d,
      createdBy,
      status,
      version: 1,
      history: [{ version: 1, content: d.content, updatedAt: now, note: note || (createdBy === 'ai' ? 'Learned by AI' : createdBy === 'user' ? 'Created' : 'Built-in') }],
      stats: { uses: 0, wins: 0, losses: 0 },
      createdAt: now,
      updatedAt: now,
    };
    if (origin?.projectId) s.sourceProjectId = origin.projectId;
    if (origin?.runId) s.sourceRunId = origin.runId;
    const saved = await this.persist(s);
    this.emit();
    return { action: 'created', shortcut: saved };
  }

  /** A pending copy that replaces `target` once approved (the active one keeps serving until then). */
  private async propose(target: Shortcut, d: ShortcutDraft, ctx: { createdBy: Shortcut['createdBy']; origin: Origin; now: number; note: string }): Promise<Shortcut> {
    const { now } = ctx;
    const s: Shortcut = {
      id: createId(),
      name: suggestFreeName(`${target.name}Update`, (n) => this.isTaken(n)),
      kind: target.kind,
      title: `${target.title} (update)`.slice(0, 120),
      description: d.description || target.description,
      whenToUse: unionWhenToUse(d.whenToUse, target.whenToUse),
      tags: unionTags(d.tags, target.tags),
      content: d.content,
      createdBy: ctx.createdBy,
      status: 'pending',
      version: 1,
      history: [{ version: 1, content: d.content, updatedAt: now, note: `Proposed update of "${target.name}"${ctx.note ? ` — ${ctx.note}` : ''}` }],
      stats: { uses: 0, wins: 0, losses: 0 },
      createdAt: now,
      updatedAt: now,
    };
    if (target.kind === 'template' && d.files) s.files = d.files;
    const example = d.example ?? target.example;
    if (example) s.example = example;
    const params = d.params ?? target.params;
    if (params) s.params = params;
    if (ctx.origin?.projectId) s.sourceProjectId = ctx.origin.projectId;
    if (ctx.origin?.runId) s.sourceRunId = ctx.origin.runId;
    const saved = await this.persist(s);
    this.proposals[saved.id] = target.id;
    await this.kvSet(PROPOSALS_KEY, this.proposals);
    return saved;
  }

  // ───────────────────────────── update / remove ─────────────────────────────

  update(id: ID, patch: Patch): Promise<Shortcut> {
    return this.exclusive(() => this.updateNow(id, patch || {}));
  }

  private async updateNow(id: ID, patch: Patch): Promise<Shortcut> {
    const cur = this.items.get(id);
    if (!cur) throw new Error('This shortcut no longer exists. Pull to refresh the library.');
    const now = this.now();
    const targetId = this.proposals[id];
    const target = targetId ? this.items.get(targetId) : undefined;

    const merged: Record<string, unknown> = { ...toDraft(cur) };
    for (const key of DRAFT_FIELDS) if (patch[key] !== undefined) merged[key] = patch[key];
    const d = normalizeDraft(merged);
    const contentChanged = contentHash(d) !== contentHash(cur);
    const renamed = d.name !== cur.name;

    if (contentChanged || renamed) {
      const exampleName = target ? target.name : d.name;
      const problems = validateDraft({ ...d, name: renamed ? d.name : cur.name }, { isNameTaken: renamed ? (n) => this.isTaken(n, cur.id) : undefined });
      const filtered = target ? problems.filter((p) => !p.includes(`CV.lib.${d.name}(`)) : problems;
      if (filtered.length) throw new ShortcutValidationError(filtered);
      if (d.kind === 'code' && (d.content !== cur.content || d.example !== cur.example)) {
        const rc = await this.check({ name: exampleName, content: d.content, example: d.example });
        if (rc.status === 'failed') throw new ShortcutValidationError([`The example failed when run: ${rc.errors.join(' | ')}`]);
      }
    }

    const status = patch.status === 'active' || patch.status === 'pending' || patch.status === 'archived' ? patch.status : cur.status;
    let next: Shortcut = { ...thaw(cur), ...d, status, updatedAt: now };
    if (next.kind !== 'template') delete next.files;
    if (!next.example) delete next.example;
    if (!next.params) delete next.params;
    if (contentChanged) {
      next.version = cur.version + 1;
      const note = typeof patch.note === 'string' && patch.note.trim() ? patch.note.trim().slice(0, 300) : 'Edited';
      next.history = pushHistory(cur.history, { version: next.version, content: next.content, updatedAt: now, note });
    }

    // Approving a proposed update folds it into the shortcut it updates.
    if (targetId && cur.status === 'pending' && status === 'active') {
      if (target) {
        const proposedNote = (next.history?.[0]?.note || '').replace(/^Proposed update of "[^"]*"(?: — )?/, '');
        const approved = newVersionOf(target, toDraft(next), now, {
          keepTitle: true,
          note: proposedNote ? `Approved update: ${proposedNote}` : 'Approved update',
        });
        if (next.sourceRunId) approved.sourceRunId = next.sourceRunId;
        if (next.sourceProjectId) approved.sourceProjectId = next.sourceProjectId;
        // Code from a file is no longer the shipped built-in: stop labelling it "Built-in".
        if (target.createdBy === 'builtin' && proposedNote.startsWith(IMPORT_NOTE)) approved.createdBy = next.createdBy === 'ai' ? 'ai' : 'user';
        const saved = await this.persist(approved);
        await this.drop(cur.id);
        this.emit();
        return saved;
      }
      // The original was deleted meanwhile: the proposal takes over its name when free.
      const originalName = (cur.history?.[0]?.note || '').match(/^Proposed update of "([^"]+)"/)?.[1];
      if (originalName && !this.isTaken(originalName, cur.id)) {
        next = { ...next, name: originalName, title: next.title.replace(/ \(update\)$/, '') };
      }
      delete this.proposals[id];
      await this.kvSet(PROPOSALS_KEY, this.proposals);
    }

    const saved = await this.persist(next);
    this.emit();
    return saved;
  }

  remove(id: ID): Promise<void> {
    return this.exclusive(async () => {
      if (!this.items.has(id)) return;
      await this.drop(id);
      this.emit();
    });
  }

  // ───────────────────────────── stats ─────────────────────────────

  recordUse(names: string[], outcome?: 'win' | 'loss'): Promise<void> {
    return this.exclusive(async () => {
      const now = this.now();
      const seen = new Set<ID>();
      let changed = false;
      for (const name of names || []) {
        if (typeof name !== 'string') continue;
        const s = this.byName(name);
        if (!s || seen.has(s.id)) continue;
        seen.add(s.id);
        const stats = {
          uses: s.stats.uses + 1,
          wins: s.stats.wins + (outcome === 'win' ? 1 : 0),
          losses: s.stats.losses + (outcome === 'loss' ? 1 : 0),
          lastUsedAt: now,
        };
        try {
          await this.persist({ ...thaw(s), stats });
          changed = true;
        } catch (e) {
          this.log(e instanceof Error ? e.message : 'could not record usage');
        }
      }
      if (changed) this.emit();
    });
  }

  // ───────────────────────────── import / export ─────────────────────────────

  exportJson(): Promise<string> {
    return this.exclusive(async () => {
      const manifest = readManifest(await this.kvGet<SeedManifest>(SEED_MANIFEST_KEY));
      const list = this.all().filter((s) => !isPristineBuiltin(s, manifest));
      return serializeLibrary(list, this.now());
    });
  }

  /**
   * Adds the file's new shortcuts. One whose name is taken by a shortcut with a different body is
   * never applied on its own (a shared file could replace a built-in's code in every project that
   * uses it, or a user's own work): it becomes a proposed update, counted in `added` and in
   * `proposed`, that goes live only when approved in the Shortcuts inbox. Conflicts are decided by
   * name and content only; the file's ids, times and versions are whatever its author wrote.
   */
  importJson(json: string): Promise<{ added: number; updated: number; skipped: number; proposed: number }> {
    return this.exclusive(async () => {
      const items = parseLibrary(json);
      const result = { added: 0, updated: 0, skipped: 0, proposed: 0 };
      for (const item of items) {
        try {
          const outcome = await this.importOne(item);
          if (outcome === 'proposed') {
            result.proposed++;
            result.added++;
          } else result[outcome]++;
        } catch (e) {
          result.skipped++;
          this.log(`import skipped ${item.draft.name || 'an item'}: ${e instanceof Error ? e.message : 'error'}`);
        }
      }
      if (result.added || result.updated) this.emit();
      return result;
    });
  }

  /** A waiting proposal for `targetId` with this body already exists. */
  private hasProposal(targetId: ID, d: ShortcutDraft): boolean {
    return Object.entries(this.proposals).some(([pid, tid]) => {
      const p = tid === targetId ? this.items.get(pid) : undefined;
      return !!p && sameBody(d, p);
    });
  }

  private async importOne({ draft, meta }: ImportedItem): Promise<'added' | 'updated' | 'skipped' | 'proposed'> {
    const now = this.now();
    if (validateDraft(draft).length) return 'skipped';
    const existing = this.byName(draft.name);

    if (existing && existing.kind === draft.kind) {
      if (sameBody(draft, existing)) {
        const merged = mergeInto(existing, draft, now, 'Imported');
        if (!merged.changed) return 'skipped';
        await this.persist(merged.next);
        return 'updated';
      }
      // One of this shortcut's own earlier versions (an older export), or already waiting for review.
      const older = draft.kind !== 'template' && (existing.history ?? []).some((h) => bodyKey(h.content) === bodyKey(draft.content));
      if (older || this.hasProposal(existing.id, draft)) return 'skipped';
      const createdBy = meta.createdBy === 'ai' ? 'ai' : 'user';
      await this.propose(existing, { ...draft, name: existing.name }, { createdBy, origin: { createdBy }, now, note: IMPORT_NOTE });
      return 'proposed';
    }

    const name = existing ? suggestFreeName(draft.name, (n) => this.isTaken(n), draft.title) : draft.name;
    const id = meta.id && !this.items.has(meta.id) && !meta.id.startsWith('bi_') ? meta.id : createId();
    const s: Shortcut = {
      id,
      ...draft,
      name,
      createdBy: meta.createdBy === 'builtin' ? 'user' : meta.createdBy,
      status: meta.status,
      version: meta.version,
      history: meta.history?.length ? meta.history : [{ version: meta.version, content: draft.content, updatedAt: now, note: 'Imported' }],
      stats: meta.stats,
      createdAt: meta.createdAt || now,
      updatedAt: now,
    };
    if (meta.sourceProjectId) s.sourceProjectId = meta.sourceProjectId;
    if (meta.sourceRunId) s.sourceRunId = meta.sourceRunId;
    await this.persist(s);
    return 'added';
  }
}

export function createLibrary(opts: ShortcutServiceOptions): ShortcutLibrary {
  return new ShortcutLibrary(opts);
}
