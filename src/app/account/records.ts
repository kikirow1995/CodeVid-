/**
 * Records kept in the user's private area of the artifact's database (`claude.use('db')`):
 * projects and media, each a small head document plus its data in part documents, because one
 * document holds at most 256 KB. Heads are what a page watches; parts are read only when needed.
 *
 * The database has no transactions, the last writer of a document wins, and a write can land late
 * or twice when a phone wakes up. So every window writes parts to sets of its own, in turn to two
 * of them, and then switches the head over: a reader always finds a whole copy, whatever other
 * devices do and wherever a write was cut off. A head that was switched over somebody else's is
 * noticed by its lineage (./lineage.ts), and that device then merges and saves again.
 */
import type { ID } from '../../types';
import { newId } from '../ids';
import type { Lineage } from './lineage';

// ───────────── the parts of the runtime's `db` this app uses (docs/refs/claude-artifact-runtime.md) ─────────────

export interface DbSnapshot {
  /** fromCache: not confirmed by the account. hasPendingWrites: includes writes of this page that aren't. */
  metadata: { fromCache: boolean; hasPendingWrites: boolean };
}
export interface DbDoc extends DbSnapshot {
  id: string;
  exists: boolean;
  data(): Record<string, unknown> | undefined;
}
export interface DbDocs extends DbSnapshot {
  docs: readonly DbDoc[];
}
export interface DbSource<T extends DbSnapshot> {
  onSnapshot(next: (snap: T) => void, error: (e: unknown) => void): () => void;
}
export interface DbDocRef extends DbSource<DbDoc> {
  get(): Promise<DbDoc>;
  set(data: Record<string, unknown>): Promise<void>;
  delete(): Promise<void>;
  collection(path: string): DbCollection;
}
export interface DbCollection extends DbSource<DbDocs> {
  doc(id: string): DbDocRef;
}
export interface AccountDb {
  doc(path: string): DbDocRef;
}

// ───────────── records ─────────────

/** Characters per part: a document may hold 262,144 bytes, its field names included. */
const PART_CHARS = 240_000;
const PARALLEL = 3;

export interface Head {
  /** Changes with every write. '' while the first copy is still being written. */
  rev: string;
  at: number;
  /** Deleted: tells the other devices to delete their copy. */
  gone?: true;
  /** The set of parts that holds this copy, and how many documents of it. */
  set: string;
  n: number;
  /** Every set there may be, with the number of its documents: what to remove along with the record. */
  sets: Record<string, number>;
  /** Digest of the data before compression ('' = not kept). */
  sum: string;
  /** Bytes of the data as the app uses it (media: the file). */
  size: number;
  /** Projects only. */
  lineage: Lineage;
  /** Media only. */
  type?: string;
}

export type RecordInfo = Pick<Head, 'at' | 'sum' | 'size' | 'type'> & { lineage?: Lineage };

const BLANK: Omit<Head, 'at' | 'sets'> = { rev: '', set: '', n: 0, sum: '', size: 0, lineage: '' };

/** The account holds a copy this device hasn't seen. */
export class NewerCopyError extends Error {
  override readonly name = 'NewerCopyError';
}

/** The head's parts can't be read as one copy: it is being replaced, or was cut off. */
export class UnreadableCopyError extends Error {
  override readonly name = 'UnreadableCopyError';
}

const count = (v: unknown): number => (typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : 0);
const text = (v: unknown): string => (typeof v === 'string' ? v : '');

function parseHead(data: Record<string, unknown> | undefined): Head | undefined {
  if (!data || typeof data.rev !== 'string') return undefined;
  const sets = data.sets && typeof data.sets === 'object' ? Object.entries(data.sets) : [];
  return {
    rev: data.rev,
    at: count(data.at),
    ...(data.gone === true && { gone: true as const }),
    set: text(data.set),
    n: count(data.n),
    sets: Object.fromEntries(sets.map(([set, n]) => [set, count(n)])),
    sum: text(data.sum),
    size: count(data.size),
    lineage: text(data.lineage),
    ...(typeof data.type === 'string' && { type: data.type }),
  };
}

/**
 * Run `task` for every item, a few at a time, keeping the order of the results. After a failure
 * nothing more starts, and it rejects only once nothing is running: a retry must not meet leftovers.
 */
export async function eachLimited<T, R>(items: readonly T[], task: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  const errors: unknown[] = [];
  let next = 0;
  const worker = async () => {
    while (next < items.length && !errors.length) {
      const i = next++;
      try {
        out[i] = await task(items[i], i);
      } catch (e) {
        errors.push(e);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(PARALLEL, items.length) }, worker));
  if (errors.length) throw errors[0];
  return out;
}

const range = (n: number): number[] => Array.from({ length: n }, (_, i) => i);

export class AccountRecords {
  /** The latest known heads, tombstones included. */
  readonly heads = new Map<ID, Head>();
  /** Remains to clear away: records from before the last "Reset app" (`at` 0), and first copies never finished. */
  readonly remains = new Map<ID, Head>();
  /** The heads, to be watched: hand each answer to `take`. */
  readonly collection: DbCollection;
  private readonly parts: DbCollection;

  constructor(
    root: DbDocRef,
    private readonly name: 'projects' | 'media',
    /** Marks documents of the current library: a reset starts a new one. */
    private readonly epoch: string,
    /** Names this window's sets of parts. */
    private readonly writer: string,
  ) {
    this.collection = root.collection(name);
    this.parts = root.collection('parts');
  }

  /** Learn the heads from an answer of the account. Returns the ids whose heads changed. */
  take(docs: readonly DbDoc[]): ID[] {
    const seen = new Set<ID>();
    const changed: ID[] = [];
    this.remains.clear();
    for (const doc of docs) {
      const head = this.current(doc);
      if (!head?.rev) {
        const old = head ?? parseHead(doc.data());
        if (old) this.remains.set(doc.id, head ? old : { ...old, at: 0 });
        continue;
      }
      seen.add(doc.id);
      if (this.heads.get(doc.id)?.rev !== head.rev) changed.push(doc.id);
      this.heads.set(doc.id, head);
    }
    for (const id of [...this.heads.keys()]) {
      if (seen.has(id)) continue;
      this.heads.delete(id);
      changed.push(id);
    }
    return changed;
  }

  /** The document's head, unless it is from before the last reset. */
  private current(doc: DbDoc): Head | undefined {
    const data = doc.data();
    return (data?.epoch ?? '') === this.epoch ? parseHead(data) : undefined;
  }

  private part(id: ID, set: string, i: number): DbDocRef {
    return this.parts.doc(`${this.name}.${id}.${set}.${i}`);
  }

  async read(id: ID, head: Head): Promise<string> {
    const docs = await eachLimited(range(head.n), (i) => this.part(id, head.set, i).get());
    return docs
      .map((doc) => {
        const data = doc.data();
        if (data?.rev !== head.rev || typeof data.d !== 'string') throw new UnreadableCopyError('This copy is being replaced.');
        return data.d;
      })
      .join('');
  }

  /**
   * Save `data` as the record's new copy. `expect` is the revision this device has taken in
   * (undefined: it knows of none): when the account has another one, NewerCopyError tells the
   * caller to take that in first. 'any' replaces whatever is there.
   */
  async write(id: ID, data: string, info: RecordInfo, expect: string | undefined): Promise<Head> {
    const ref = this.collection.doc(id);
    const now = await this.check(id, expect);
    const sets = { ...now?.sets };
    for (const [set, n] of Object.entries(sets)) {
      if (set === now?.set || set.startsWith(this.writer)) continue;
      await this.dropSet(id, set, n);
      delete sets[set];
    }
    const set = `${this.writer}-${now?.set === `${this.writer}-0` ? 1 : 0}`;
    const n = Math.max(1, Math.ceil(data.length / PART_CHARS));
    if (n > (sets[set] ?? 0)) {
      // Say which documents there may be before they exist: what an interrupted write leaves can then be found.
      sets[set] = n;
      await this.put(ref, { ...(now ?? { ...BLANK, at: Date.now() }), sets });
    }
    const rev = newId();
    await eachLimited(range(n), (i) => this.part(id, set, i).set({ rev, d: data.slice(i * PART_CHARS, (i + 1) * PART_CHARS) }));
    await this.check(id, expect);
    const head: Head = { ...BLANK, ...info, rev, set, n, sets };
    await this.put(ref, head);
    this.heads.set(id, head);
    return head;
  }

  /** Replace the record with a tombstone. `expect` as for `write`. */
  async bury(id: ID, info: { at: number; lineage: Lineage }, expect: string | undefined): Promise<void> {
    const now = await this.check(id, expect);
    const head: Head = { ...BLANK, ...info, rev: newId(), gone: true, sets: now?.sets ?? {} };
    await this.put(this.collection.doc(id), head);
    this.heads.set(id, head);
    // What isn't removed now goes when the tombstone does.
    await this.dropSets(id, head).catch(() => undefined);
  }

  /** Remove the record without a trace. */
  async erase(id: ID, head: Head): Promise<void> {
    await this.dropSets(id, head);
    await this.collection.doc(id).delete();
    this.heads.delete(id);
    this.remains.delete(id);
  }

  private async dropSet(id: ID, set: string, n: number): Promise<void> {
    await eachLimited(range(n), (i) => this.part(id, set, i).delete());
  }

  private async dropSets(id: ID, head: Head): Promise<void> {
    for (const [set, n] of Object.entries(head.sets)) await this.dropSet(id, set, n);
  }

  private put(ref: DbDocRef, head: Head): Promise<void> {
    return ref.set({ v: 1, epoch: this.epoch, ...head });
  }

  /** Read the head again. Throws when it isn't the expected one. */
  private async check(id: ID, expect: string | undefined): Promise<Head | undefined> {
    const now = this.current(await this.collection.doc(id).get());
    if (expect === 'any' || (now?.rev || undefined) === expect) return now;
    if (now?.rev) this.heads.set(id, now);
    else this.heads.delete(id);
    throw new NewerCopyError('Another device saved a newer copy.');
  }
}
