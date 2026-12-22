/**
 * Test double of the artifact runtime's `db`, shared by several "devices". It keeps the rules the
 * app depends on: documents up to 256 KB, last writer wins, snapshots that show a page's own
 * writes before they are confirmed, errors as { code }, and connections that come and go.
 */
import type { AccountDb, DbCollection, DbDoc, DbDocRef, DbDocs } from './records';

type Data = Record<string, unknown>;
const DOC_BYTES = 262_144;

export class FakeDatabase {
  readonly docs = new Map<string, Data>();
  private readonly clients = new Set<FakeClient>();

  client(): FakeClient {
    const client = new FakeClient(this);
    this.clients.add(client);
    return client;
  }

  apply(path: string, data: Data | undefined): void {
    if (data) this.docs.set(path, structuredClone(data));
    else this.docs.delete(path);
    for (const client of this.clients) client.changed(path);
  }

  /** A copy of the database, for devices that don't know of each other's changes yet. */
  fork(): FakeDatabase {
    const copy = new FakeDatabase();
    for (const [path, data] of this.docs) copy.docs.set(path, structuredClone(data));
    return copy;
  }

  /** What was written to `fork` lands here. */
  land(fork: FakeDatabase): void {
    for (const [path, data] of fork.docs) if (JSON.stringify(this.docs.get(path)) !== JSON.stringify(data)) this.apply(path, data);
  }

  /** Everything stored, as text. */
  dump(): string {
    return JSON.stringify([...this.docs]);
  }

  /** Paths below `data/users/<user>/codevid/`. */
  paths(prefix = ''): string[] {
    return [...this.docs.keys()].map((p) => p.replace(/^data\/users\/[^/]+\/codevid\/?/, '')).filter((p) => p.startsWith(prefix)).sort();
  }
}

interface Listener {
  path: string;
  collection: boolean;
  last: string;
  deliver(): void;
}

export class FakeClient {
  online = true;
  latencyMs = 0;
  /** Answer every subscription with an empty, unconfirmed snapshot first. */
  cacheFirst = false;
  /** Decide the fate of a call: throw to fail it before it reaches the store, or return a function to run after it did. */
  intercept: ((method: string, path: string, data?: Data) => void | (() => void)) | undefined;
  calls: string[] = [];
  private readonly listeners = new Set<Listener>();
  /** Writes of this page that aren't confirmed yet. */
  private readonly pending = new Map<string, Data | undefined>();

  constructor(private readonly store: FakeDatabase) {}

  readonly db: AccountDb = { doc: (path) => this.doc(path) };

  changed(path: string): void {
    for (const l of this.listeners) if (l.collection ? path.startsWith(`${l.path}/`) && !path.slice(l.path.length + 1).includes('/') : path === l.path) queueMicrotask(l.deliver);
  }

  /** Go online again: listeners hear what they missed. */
  reconnect(): void {
    this.online = true;
    for (const l of this.listeners) l.deliver();
  }

  private async call<T>(method: string, path: string, data: Data | undefined, run: () => T): Promise<T> {
    this.calls.push(`${method} ${path}`);
    await new Promise((resolve) => setTimeout(resolve, this.latencyMs * Math.random()));
    if (!this.online) throw { code: 'unavailable', message: 'offline' };
    const after = this.intercept?.(method, path, data);
    const result = run();
    await new Promise((resolve) => setTimeout(resolve, this.latencyMs * Math.random()));
    after?.();
    return result;
  }

  private async write(path: string, data: Data | undefined, method: string): Promise<void> {
    const size = data ? new TextEncoder().encode(JSON.stringify(data)).length : 0;
    if (size > DOC_BYTES) throw { code: 'invalid_argument', message: `document too large: ${size}` };
    this.pending.set(path, data);
    this.changed(path);
    try {
      await this.call(method, path, data, () => {
        this.pending.delete(path);
        this.store.apply(path, data);
      });
    } finally {
      this.pending.delete(path);
      this.changed(path);
    }
  }

  private subscribe(path: string, collection: boolean, next: (docs: DbDoc[], meta: DbDoc['metadata']) => void): () => void {
    const listener: Listener = {
      path,
      collection,
      last: '',
      deliver: () => {
        if (!this.listeners.has(listener) || !this.online) return;
        const view = new Map(this.store.docs);
        for (const [p, data] of this.pending) data ? view.set(p, data) : view.delete(p);
        const mine = [...view].filter(([p]) => (collection ? p.startsWith(`${path}/`) && !p.slice(path.length + 1).includes('/') : p === path));
        const waiting = [...this.pending.keys()].some((p) => (collection ? p.startsWith(`${path}/`) && !p.slice(path.length + 1).includes('/') : p === path));
        const metadata = { fromCache: false, hasPendingWrites: waiting };
        const key = JSON.stringify([mine, metadata]);
        if (key === listener.last) return;
        listener.last = key;
        next(mine.map(([p, data]) => snapshot(p, data, metadata)), metadata);
      },
    };
    this.listeners.add(listener);
    if (this.cacheFirst) queueMicrotask(() => next([], { fromCache: true, hasPendingWrites: false }));
    setTimeout(listener.deliver, this.latencyMs);
    return () => this.listeners.delete(listener);
  }

  private doc(path: string): DbDocRef {
    if (path.split('/').length % 2) throw new Error(`not a document path: ${path}`);
    return {
      get: () => this.call('get', path, undefined, () => snapshot(path, this.store.docs.get(path), { fromCache: false, hasPendingWrites: false })),
      set: (data) => this.write(path, structuredClone(data), 'set'),
      delete: () => this.write(path, undefined, 'delete'),
      onSnapshot: (next) => this.subscribe(path, false, (docs, metadata) => next(docs[0] ?? snapshot(path, undefined, metadata))),
      collection: (name) => this.collection(`${path}/${name}`),
    };
  }

  private collection(path: string): DbCollection {
    if (!(path.split('/').length % 2)) throw new Error(`not a collection path: ${path}`);
    return {
      doc: (id) => {
        if (!/^[\w.~:@+-]{1,200}$/.test(id)) throw new Error(`bad id: ${id}`);
        return this.doc(`${path}/${id}`);
      },
      onSnapshot: (next) => this.subscribe(path, true, (docs, metadata) => next({ docs, metadata } satisfies DbDocs)),
    };
  }
}

function freeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    Object.freeze(value);
    for (const v of Object.values(value)) freeze(v);
  }
  return value;
}

function snapshot(path: string, data: Data | undefined, metadata: DbDoc['metadata']): DbDoc {
  const copy = data && freeze(structuredClone(data));
  return { id: path.split('/').pop()!, exists: !!copy, data: () => copy, metadata };
}
