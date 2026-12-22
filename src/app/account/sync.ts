/**
 * CodeVid inside Claude: browser storage there is a convenience that can disappear, so the user's
 * projects, shortcuts, settings and small media are also kept in their private area of the
 * artifact's database. The app keeps reading and writing local storage; this module keeps the two
 * in step, in the background and in both directions.
 *
 *   data/users/<user>/codevid              { epoch }: "Reset app" starts a new one
 *   …/codevid/projects/<project>           head of a project (./records.ts), data in …/parts
 *   …/codevid/media/<project>.<asset>      head of a file, data in …/parts
 *   …/codevid/library/<shortcut|settings>  one document each: the newest wins
 *
 * What was last seen of the account is remembered locally (kv `account:*`), so both sides can
 * change while the page is closed or offline. A project changed on both is merged; nothing is
 * deleted here unless the account says it was deleted, nor there unless this device had seen
 * everything in it. API keys are never written: only the settings named in SETTINGS_FIELDS are.
 */
import type { StoredProject } from '../../services';
import type { AppStorage } from '../../storage';
import { LIMITS } from '../../storage/limits';
import { isProjectConflict } from '../../storage/types';
import { PROPOSALS_KEY } from '../../shortcuts/service';
import { SEED_MANIFEST_KEY, readManifest, type SeedManifest, type SeedManifestEntry } from '../../shortcuts/seeding';
import { builtinId } from '../../shortcuts/util';
import type { ID, Project, Settings, Shortcut } from '../../types';
import { base64ToBytes, bytesToBase64 } from '../base64';
import { newId } from '../ids';
import { mergeCopies } from '../project-merge';
import { MAX_MESSAGES } from '../projects';
import type { SyncMessage } from '../sync';
import { canonical, compress, digest, expand, mediaAsset, mediaKey, mediaOwner, packProject, unpackProject } from './codec';
import { Jobs } from './jobs';
import { MEDIA_FILE_MAX, MEDIA_TOTAL_MAX } from './limits';
import { covers, extend, join, type Lineage } from './lineage';
import {
  AccountRecords,
  NewerCopyError,
  UnreadableCopyError,
  eachLimited,
  type AccountDb,
  type DbCollection,
  type DbDoc,
  type DbDocRef,
  type DbSnapshot,
  type DbSource,
  type Head,
} from './records';

export interface AccountHandle {
  db: AccountDb;
  userId: string;
}

export type AccountState =
  /** No answer yet. */
  | 'connecting'
  | 'saving'
  | 'saved'
  /** Can't be reached: changes wait on this device and are saved later. */
  | 'waiting'
  | 'full'
  /** This person may only look at the artifact. */
  | 'readonly'
  /** Not available here: everything stays on this device. */
  | 'off';

export interface AccountStatus {
  state: AccountState;
  /** Projects in the account that have not arrived on this device yet. */
  incoming: number;
  /** Bytes of media kept in the account. */
  mediaBytes: number;
}

export interface AccountListener {
  /** Something changed underneath the app: re-read it. */
  notify?(message: SyncMessage): void;
  onStatus?(status: AccountStatus): void;
  /** The app was reset on another device: clear this one too. */
  onReset?(): void;
}

export interface AccountTimings {
  /** How long changes settle before they are saved, and the longest a steady stream of them waits. */
  quietMs?: number;
  maxWaitMs?: number;
  /** First wait before trying something again; it doubles each time. */
  retryMs?: number;
  /** How often to look whether the account is back while changes wait for it. */
  lookMs?: number;
  /** When, after the start, to remove what no longer means anything. */
  tidyMs?: number;
  /** Longest a reset waits for the account. */
  wipeMs?: number;
}

/** Base64 characters of one project. Past it, the account's copy leaves out old versions. */
const PROJECT_MAX = 9_000_000;
/** Characters of JSON stored as it is (at most 3 bytes each); longer text is compressed. */
const PLAIN_MAX = 80_000;
const DOC_MAX = 240_000;
const FIRST_ANSWER_MS = 10_000;
const RECONNECT_MS = 15_000;
/** When the account answers again, everything waiting is sent at once, at most this often. */
const HURRY_MS = 15_000;
const LOOK_MS = 4000;
const TIDY_MS = 30_000;
const WIPE_MS = 15_000;
const DAY = 86_400_000;
const TOMBSTONE_DAYS = 180;
const MAX_TRIES = 6;

const DEVICE_KEY = 'account:device';
const EPOCH_KEY = 'account:epoch';
const LIBRARY_KEY = 'account:library';
const MEDIA_KEY = 'account:media';
const SETTINGS_AT_KEY = 'account:settings-at';
const projectKey = (id: ID) => `account:project:${id}`;

const SETTINGS_ID = 'settings';
const SETTINGS_FIELDS = ['version', 'run', 'learning', 'qa', 'ui', 'defaults', 'onboarded'] as const satisfies readonly (keyof Settings)[];

/** What this device has of a project in the account. */
interface ProjectState {
  /** The account's revision it took in or saved last, and everything that is in it. */
  rev?: string;
  lineage?: Lineage;
  /** The local revision (StoredProject `rev`) that equals it. */
  local?: number;
  /** Changed here since: another mark for each change, so that a save knows whether one came after it, in this window or another. */
  pending?: string;
  /** Deleted. Stays: an old write that lands late must not bring it back. */
  gone?: true;
}

interface LibraryDoc {
  rev: string;
  at: number;
  gone: boolean;
  value: unknown;
  /** The value, compressed. */
  z?: string;
  /** Built-ins: what the seeding manifest knows of it, so the device that gets this copy still upgrades it. */
  seed?: SeedManifestEntry;
  /** Pending update proposals: the shortcut it would update. */
  proposes?: ID;
}
interface LibraryRow {
  value: unknown;
  at: number;
  sum: string;
  /** Worth saving: not an untouched built-in, nor the settings of a first start. */
  keep: boolean;
  proposes?: ID;
}
interface LibrarySeen {
  /** The account's revision this device has, and some before it. */
  rev?: string;
  past?: string[];
  /** Digest of its content. */
  sum: string;
}
type LibraryState = Record<ID, LibrarySeen>;
const GONE = '-';
const revised = (was: LibrarySeen | undefined, rev: string, sum: string): LibrarySeen => ({
  rev,
  sum,
  past: [...(was?.past ?? []), ...(was?.rev ? [was.rev] : [])].slice(-4),
});

type MediaTodo = Record<string, 'up' | 'gone'>;

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
/** The database's error code ('' for any other error). */
const codeOf = (e: unknown): string => (isRecord(e) && typeof e.code === 'string' ? e.code : '');
const FATAL = new Set(['revoked', 'not_granted', 'capability_disabled', 'capability_removed']);
const reason = (e: unknown) => (isRecord(e) && typeof e.message === 'string' ? e.message : String(e));
const withoutRev = ({ rev: _rev, ...project }: StoredProject): Project => project;
const isHidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';
const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export class AccountSync {
  private root: DbDocRef | undefined;
  /** Names this device in lineages. */
  private device = '';
  private epoch: string | undefined;
  /** This window's own reset under way: `landed` says that the account shows its epoch. */
  private reset: { epoch: string; landed(): void } | undefined;
  private projects!: AccountRecords;
  private media!: AccountRecords;
  private library!: DbCollection;
  private readonly shelf = new Map<ID, LibraryDoc>();
  /** Library documents from before the last reset. */
  private readonly oldShelf = new Set<ID>();

  private readonly jobs = new Jobs((key) => this.run(key), () => this.report());
  private readonly fails = new Map<string, number>();
  private readonly unsubscribes = new Set<() => void>();
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();
  private stopped = false;

  /** `library` is the account's list; `start` also means that its contents have been taken in here. */
  private readonly answered = { projects: false, library: false, start: false, media: false };
  private readonly waiters = new Set<{ need: 'start' | 'media'; done(ok: boolean): void }>();
  /** Projects in the account that this device doesn't have yet. */
  private readonly missing = new Set<ID>();
  private problem: AccountState | undefined;
  /** Jobs the account didn't answer. */
  private readonly unanswered = new Set<string>();
  private hurriedAt = 0;
  private looking = false;
  private wroteOnce = false;
  private lastStatus = '';

  /** The copies last exchanged with the account, for exact merges while the app is open. */
  private readonly copies = new Map<ID, { rev: string; project: Project }>();
  private readonly fetching = new Map<string, Promise<Blob | undefined>>();

  private listener: AccountListener = {};

  constructor(
    private readonly local: AppStorage,
    private readonly timings: AccountTimings = {},
  ) {}

  /** Who hears what happens here, starting with the current status. */
  listen(listener: AccountListener): void {
    this.listener = listener;
    this.lastStatus = '';
    this.report();
  }

  // ───────────── connection ─────────────

  connect({ db, userId }: AccountHandle): void {
    if (this.root || this.stopped) return;
    this.root = db.doc(`data/users/${userId}/codevid`);
    this.later(() => {
      if (!this.answered.projects) this.trouble('waiting');
    }, FIRST_ANSWER_MS);
    this.follow(this.root, (doc) => void this.enter(doc));
    if (typeof document === 'undefined') return;
    // The phone may stop a hidden page any moment.
    const onVisibility = () => {
      if (isHidden()) this.jobs.flush();
    };
    const onOnline = () => this.jobs.flush();
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('online', onOnline);
    this.unsubscribes.add(() => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('online', onOnline);
    });
  }

  /** Nothing more goes to or comes from the account. Changes are still noted, for the next start. */
  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    this.jobs.close();
    for (const timer of this.timers) clearTimeout(timer);
    for (const unsubscribe of this.unsubscribes) unsubscribe();
    this.unsubscribes.clear();
    for (const waiter of [...this.waiters]) waiter.done(false);
    this.missing.clear();
    this.trouble('off');
  }

  /** Stop because the app starts over now: nobody needs to hear that nothing is saved any more. */
  private leave(): void {
    this.listener = {};
    this.stop();
  }

  /**
   * Resolves true once this device knows what the account holds ('start': its projects, and its
   * shortcuts and settings are here), false after `ms` without an answer.
   */
  waitFor(need: 'start' | 'media', ms: number): Promise<boolean> {
    if (this.stopped) return Promise.resolve(false);
    if (this.has(need)) return Promise.resolve(true);
    return new Promise((resolve) => {
      const waiter = {
        need,
        done: (ok: boolean) => {
          clearTimeout(timer);
          this.waiters.delete(waiter);
          resolve(ok);
        },
      };
      const timer = setTimeout(() => waiter.done(false), ms);
      this.waiters.add(waiter);
    });
  }

  /** Wait for a project that may be on its way here. False: after `ms` it still is. */
  async arrival(id: ID, ms = 20_000): Promise<boolean> {
    const end = Date.now() + ms;
    await this.waitFor('start', ms);
    while (this.missing.has(id) && Date.now() < end) await pause(100);
    return !this.missing.has(id);
  }

  private has(need: 'start' | 'media'): boolean {
    return need === 'media' ? this.answered.media : this.answered.start && this.answered.projects;
  }

  private settle(answer: keyof AccountSync['answered']): void {
    this.answered[answer] = true;
    for (const waiter of [...this.waiters]) if (this.has(waiter.need)) waiter.done(true);
    this.report();
  }

  private later(fn: () => void, ms: number): void {
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      if (!this.stopped) fn();
    }, ms);
    this.timers.add(timer);
  }

  /** Watch a document or collection. A subscription that ends for a passing reason is started again. */
  private follow<T extends DbSnapshot>(source: DbSource<T>, handle: (snap: T) => void): void {
    if (this.stopped) return;
    let unsubscribe: (() => void) | undefined;
    const next = (snap: T) => {
      // An unconfirmed answer can be old, empty, or a write that never arrives. A confirmed one follows.
      if (this.stopped || snap.metadata.fromCache || snap.metadata.hasPendingWrites) return;
      // (While saves are failing this shows nothing: a failed one is taken back, and that is heard here too.)
      if (this.problem === 'waiting' && !this.unanswered.size) this.trouble(undefined);
      handle(snap);
    };
    const error = (e: unknown) => {
      if (unsubscribe) this.unsubscribes.delete(unsubscribe);
      if (this.stopped) return;
      const code = codeOf(e);
      if (FATAL.has(code) || code === 'invalid_argument') return this.stop();
      this.trouble('waiting');
      this.later(() => this.follow(source, handle), RECONNECT_MS);
    };
    try {
      unsubscribe = source.onSnapshot(next, error);
      this.unsubscribes.add(unsubscribe);
    } catch (e) {
      error(e);
    }
  }

  private report(): void {
    const mediaBytes = this.answered.media ? [...this.media.heads.values()].reduce((n, head) => n + head.size, 0) : 0;
    const state = this.problem ?? (!this.has('start') ? 'connecting' : this.jobs.busy ? 'saving' : 'saved');
    const status: AccountStatus = { state, incoming: this.missing.size, mediaBytes };
    const key = JSON.stringify(status);
    if (key === this.lastStatus) return;
    this.lastStatus = key;
    this.listener.onStatus?.(status);
  }

  private trouble(problem: AccountState | undefined): void {
    this.problem = problem;
    this.report();
  }

  // ───────────── what this device remembers ─────────────

  private async projectState(id: ID): Promise<ProjectState> {
    return (await this.local.kvGet<ProjectState>(projectKey(id))) ?? {};
  }

  private setProjectState(id: ID, change: (state: ProjectState) => ProjectState | undefined): Promise<void> {
    return this.local.kvUpdate<ProjectState>(projectKey(id), (state) => change(state ?? {}));
  }

  private rememberCopy(id: ID, rev: string, project: Project): void {
    this.copies.delete(id);
    this.copies.set(id, { rev, project });
    for (const old of [...this.copies.keys()].slice(0, -4)) this.copies.delete(old);
  }

  // ───────────── changes made here ─────────────

  /**
   * Call before a project is saved locally, so that it is compared again if the page dies in
   * between, and afterwards, because a save to the account may have run in between.
   */
  async projectChanging(id: ID): Promise<void> {
    // A deletion stands: ids are never used again, so this can only be a late save.
    await this.setProjectState(id, (state) => (state.gone ? state : { ...state, pending: newId() }));
  }

  async projectChanged(id: ID): Promise<void> {
    await this.projectChanging(id);
    this.poke(`project:${id}`);
  }

  async projectDeleting(id: ID): Promise<void> {
    await this.setProjectState(id, ({ rev, lineage }) => ({ rev, lineage, gone: true }));
  }

  projectDeleted(id: ID): void {
    this.poke(`project:${id}`);
  }

  async settingsChanged(): Promise<void> {
    await this.local.kvSet(SETTINGS_AT_KEY, Date.now());
    this.poke('library');
  }

  async shortcutDeleted(id: ID): Promise<void> {
    // Known from now on, whatever it was: that it's missing here then means "deleted here".
    await this.local.kvUpdate<LibraryState>(LIBRARY_KEY, (known) => ({ ...known, [id]: { ...known?.[id], sum: '?' } }));
    this.poke('library');
  }

  libraryChanged(): void {
    this.poke('library');
  }

  async mediaChanged(projectId: ID, assetId: ID, blob: Blob | null): Promise<void> {
    const what = blob && blob.size <= MEDIA_FILE_MAX ? 'up' : 'gone';
    await this.local.kvUpdate<MediaTodo>(MEDIA_KEY, (todo) => ({ ...todo, [mediaKey(projectId, assetId)]: what }));
    this.poke('media');
  }

  /** Another window of this browser saved something: it tells the account itself, unless it was closed first. */
  noticed(message: SyncMessage): void {
    const key = message.type === 'project' || message.type === 'project-deleted' ? `project:${message.id}` : 'library';
    this.jobs.poke(key, this.quietMs + 4000, this.maxWaitMs + 4000);
  }

  // Where nothing survives a reload, changes go out sooner.
  private get quietMs(): number {
    return this.timings.quietMs ?? (this.local.persistent ? 2000 : 500);
  }
  private get maxWaitMs(): number {
    return this.timings.maxWaitMs ?? (this.local.persistent ? 12_000 : 3000);
  }

  private poke(key: string): void {
    this.jobs.poke(key, isHidden() ? 0 : this.quietMs, this.maxWaitMs);
  }

  // ───────────── jobs ─────────────

  private async run(key: string): Promise<void> {
    const at = key.indexOf(':');
    const kind = at < 0 ? key : key.slice(0, at);
    try {
      // Until the account has answered there is nothing to compare with. Its answer starts every job.
      if (this.stopped) return;
      if (kind === 'project' && this.answered.projects) await this.syncProject(key.slice(at + 1));
      else if (kind === 'library' && this.answered.library) await this.syncLibrary();
      else if (kind === 'media' && this.answered.media) await this.syncMedia();
      else if (kind === 'tidy') await this.tidy();
      this.unanswered.delete(key);
      if (!this.fails.delete(key)) return;
      if (this.problem === 'full') this.trouble(undefined);
      this.answersAgain();
    } catch (e) {
      if (!this.stopped) this.failed(kind, key, e);
    }
  }

  private failed(kind: string, key: string, e: unknown): void {
    const fails = (this.fails.get(key) ?? 0) + 1;
    this.fails.set(key, fails);
    const retry = this.timings.retryMs ?? 3000;
    const wait = Math.min(60_000, retry * 2 ** Math.min(fails - 1, 5)) * (0.8 + Math.random() * 0.4);
    const code = codeOf(e);
    if (e instanceof NewerCopyError) this.jobs.poke(key, wait);
    else if (FATAL.has(code)) this.stop();
    else if (code === 'quota_exceeded') {
      this.trouble('full');
      this.jobs.poke(key, 5 * 60_000);
    } else if (code === 'invalid_argument') {
      // The one rule this app's well-formed writes can break: this person may not write here.
      if (!this.wroteOnce) this.trouble('readonly');
      console.warn(`[account] ${key} was refused:`, reason(e));
    } else if (code === 'resource_exhausted') {
      this.trouble('waiting');
      this.jobs.poke(key, wait * 4);
    } else if (code) {
      this.trouble('waiting');
      this.unanswered.add(key);
      this.jobs.poke(key, wait);
      this.look();
    } else if (fails < MAX_TRIES) this.jobs.poke(key, wait);
    else {
      console.warn(`[account] ${key} failed:`, reason(e));
      this.fails.delete(key);
      // Nothing more comes until it changes again.
      if (kind === 'project') this.missing.delete(key.slice(key.indexOf(':') + 1));
      if (kind === 'library' && !this.answered.start) this.settle('start');
    }
  }

  /** What failed while the account was away goes out now, not when its wait is over. */
  private answersAgain(): void {
    if (this.problem !== 'waiting') return;
    if (this.unanswered.size) {
      // It can answer and still take nothing: then the waits count.
      if (Date.now() - this.hurriedAt < HURRY_MS) return;
      this.hurriedAt = Date.now();
      for (const key of this.unanswered) this.jobs.poke(key);
    }
    this.trouble(undefined);
  }

  /** While changes wait for the account, look now and then whether it is back: nothing else may tell. */
  private look(): void {
    if (this.looking) return;
    this.looking = true;
    this.later(async () => {
      const answer = isHidden() ? undefined : await Promise.race([this.root?.get().catch(() => undefined), pause(10_000)]);
      this.looking = false;
      if (this.stopped || this.problem !== 'waiting' || !this.unanswered.size) return;
      if (answer && !answer.metadata.fromCache) this.answersAgain();
      if (this.problem === 'waiting') this.look();
    }, this.timings.lookMs ?? LOOK_MS);
  }

  private get readonly(): boolean {
    return this.problem === 'readonly';
  }

  /** The account's library is the one begun at `epoch` ('' = never reset). */
  private async enter(doc: DbDoc): Promise<void> {
    const epoch = String(doc.data()?.epoch ?? '');
    const stored = this.epoch === undefined ? await this.local.kvGet<string>(EPOCH_KEY).catch(() => undefined) : undefined;
    if (this.stopped || epoch === this.epoch) return;
    if (epoch === this.reset?.epoch) return this.reset.landed();
    const known = this.epoch ?? stored;
    if (epoch && known !== undefined && known !== epoch) {
      // Reset on another device: "everything" included this one. (Without an epoch, the storage was
      // emptied some other way: then this device's copy is the one to keep, and it is saved again.)
      const { onReset } = this.listener;
      this.leave();
      onReset?.();
      return;
    }
    if (this.epoch !== undefined) return;
    this.epoch = epoch;
    try {
      if (stored !== epoch) await this.local.kvSet(EPOCH_KEY, epoch);
      await this.local.kvUpdate<string>(DEVICE_KEY, (device) => (this.device = device ?? newId().slice(0, 8)));
    } catch {
      this.device ||= newId().slice(0, 8);
    }
    if (this.stopped) return;
    const root = this.root!;
    const writer = newId().slice(0, 8);
    this.projects = new AccountRecords(root, 'projects', epoch, writer);
    this.media = new AccountRecords(root, 'media', epoch, writer);
    this.library = root.collection('library');
    this.follow(this.library, (snap) => this.takeLibrary(snap.docs));
    this.follow(this.projects.collection, (snap) => void this.takeProjects(this.projects.take(snap.docs)));
    this.follow(this.media.collection, (snap) => {
      this.media.take(snap.docs);
      if (!this.answered.media) this.jobs.poke('media');
      this.settle('media');
    });
    this.tidyLater();
  }

  // ───────────── projects ─────────────

  private async takeProjects(changed: ID[]): Promise<void> {
    if (this.answered.projects) {
      for (const id of changed) this.jobs.poke(`project:${id}`);
      return;
    }
    const mine = new Set((await this.local.listProjects().catch(() => [])).map((p) => p.id));
    if (this.stopped) return;
    const theirs = [...this.projects.heads].sort((a, b) => b[1].at - a[1].at);
    for (const [id, head] of theirs) if (!head.gone && !mine.has(id)) this.missing.add(id);
    this.settle('projects');
    // The newest first. (One deleted here is still among theirs until the account has been told.)
    for (const id of new Set([...theirs.map(([id]) => id), ...mine])) this.jobs.poke(`project:${id}`);
  }

  private async syncProject(id: ID): Promise<void> {
    for (let round = 0; round < 6; round++) {
      const head = this.projects.heads.get(id);
      const state = await this.projectState(id);
      const lineage = state.lineage ?? '';
      // False too when an old copy came back over one this device has: that is put right by saving again.
      const news = !!head && head.rev !== state.rev && !covers(lineage, head.lineage);
      if (state.gone) {
        if (!news || head.gone) return this.deleteThere(id, head, lineage);
        // Changed on another device, unseen when it was deleted here: work is kept.
        await this.setProjectState(id, () => undefined);
        continue;
      }
      if (head?.gone) {
        this.missing.delete(id);
        const mine = await this.local.getProject(id);
        if (!mine || (!state.pending && mine.rev === state.local && covers(head.lineage, lineage))) return this.deleteHere(id, head, !!mine);
        // Changed here, unseen when it was deleted there: kept, by saving it again.
      } else if (news) {
        await this.pull(id, head);
        this.missing.delete(id);
        this.report();
        continue; // a merge leaves something to save
      } else if (head?.rev === state.rev && head && !state.pending) {
        return; // the same copy on both sides
      }
      if (this.readonly || (await this.push(id, head))) return;
    }
    throw new NewerCopyError('Another device keeps saving this project.');
  }

  private async deleteThere(id: ID, head: Head | undefined, lineage: Lineage): Promise<void> {
    this.missing.delete(id);
    this.copies.delete(id);
    if (this.readonly) return;
    if (head && !head.gone) {
      await this.projects.bury(id, { at: Date.now(), lineage: join(lineage, head.lineage) }, head.rev);
      this.wroteOnce = true;
    }
    // Until the account has listed its files, `tidy` does this.
    if (this.answered.media) for (const [key, file] of [...this.media.heads]) if (mediaOwner(key) === id) await this.media.erase(key, file);
    if (this.problem === 'full') this.jobs.flush(); // there is room again
  }

  private async deleteHere(id: ID, head: Head, exists: boolean): Promise<void> {
    if (exists) {
      await this.local.deleteProject(id);
      this.listener.notify?.({ type: 'project-deleted', id });
    }
    this.copies.delete(id);
    await this.setProjectState(id, ({ lineage }) => ({ rev: head.rev, lineage: join(head.lineage, lineage ?? ''), gone: true }));
  }

  /** Bring the account's copy here, merged with what only this device has. */
  private async pull(id: ID, head: Head): Promise<void> {
    let remote: Project;
    try {
      remote = unpackProject(await expand(await this.projects.read(id, head)));
    } catch (e) {
      if (codeOf(e)) throw e;
      // Usually it is just being replaced. If it stays broken, this device's copy takes its place.
      if ((this.fails.get(`project:${id}`) ?? 0) < MAX_TRIES - 2 || !(await this.local.getProject(id))) {
        throw e instanceof UnreadableCopyError ? e : new UnreadableCopyError(reason(e));
      }
      await this.setProjectState(id, (state) => ({ ...state, rev: head.rev, pending: newId() }));
      return;
    }
    for (let round = 0; round < 5; round++) {
      const state = await this.projectState(id);
      if (state.gone) return;
      const lineage = state.lineage ?? '';
      // Made knowing all that this device had saved: what it lacks was removed there.
      const follows = covers(head.lineage, lineage);
      const mine = await this.local.getProject(id);
      const same = !!mine && digest(packProject(mine)) === head.sum;
      let next = remote;
      let more = !follows;
      if (mine && !same && (!follows || state.pending || mine.rev !== state.local)) {
        const base = this.copies.get(id);
        const common = follows && base && base.rev === state.rev ? base.project : undefined;
        next = mergeCopies(withoutRev(mine), remote, common, { messages: MAX_MESSAGES, versions: LIMITS.versions });
        more ||= digest(packProject(next)) !== head.sum;
      }
      let rev = mine?.rev;
      if (!same) {
        try {
          rev = (await this.local.putProject(next, mine ? { expectRev: mine.rev ?? 0 } : undefined)) ?? undefined;
        } catch (e) {
          if (isProjectConflict(e)) continue; // saved here meanwhile: merge that too
          throw e;
        }
      }
      await this.setProjectState(id, (now) => {
        const pending = now.pending !== state.pending ? now.pending : more ? newId() : undefined;
        return now.gone ? now : { rev: head.rev, lineage: join(head.lineage, lineage), local: rev, ...(pending && { pending }) };
      });
      this.rememberCopy(id, head.rev, remote);
      if (!same) this.listener.notify?.({ type: 'project', id, ...(rev !== undefined && { rev }) });
      return;
    }
    throw new NewerCopyError('This project keeps changing on this device.');
  }

  /** Save this device's copy. False when the account holds one that must be taken in first. */
  private async push(id: ID, head: Head | undefined): Promise<boolean> {
    const { lineage = '', pending: seen } = await this.projectState(id);
    const mine = await this.local.getProject(id);
    if (!mine) {
      await this.setProjectState(id, (state) => (state.gone ? state : undefined));
      return true;
    }
    let copy = withoutRev(mine);
    let text = packProject(copy);
    let data = await compress(text);
    while (data.length > PROJECT_MAX && copy.versions.length) {
      copy = { ...copy, versions: copy.versions.slice(Math.ceil(copy.versions.length / 2)) };
      text = packProject(copy);
      data = await compress(text);
    }
    const sum = digest(text);
    let saved = head;
    if (!saved || saved.gone || saved.sum !== sum || !covers(saved.lineage, lineage)) {
      try {
        saved = await this.projects.write(id, data, { at: mine.updatedAt, sum, size: text.length, lineage: extend(lineage, this.device, mine.rev ?? 0) }, head?.rev);
      } catch (e) {
        if (e instanceof NewerCopyError) return false;
        throw e;
      }
      this.wroteOnce = true;
    }
    const { rev, lineage: now } = saved;
    this.rememberCopy(id, rev, copy);
    await this.setProjectState(id, (state) => {
      if (state.gone) return state;
      const changed = state.pending !== seen && state.pending;
      if (changed) this.poke(`project:${id}`);
      return { rev, lineage: now, local: mine.rev, ...(changed && { pending: changed }) };
    });
    // The account had nothing of this project (any more): its files may be missing there as well.
    if (!head || head.gone) await this.offerMedia(mine);
    return true;
  }

  // ───────────── shortcuts and settings ─────────────

  private takeLibrary(docs: readonly DbDoc[]): void {
    this.shelf.clear();
    this.oldShelf.clear();
    for (const doc of docs) {
      const data = doc.data();
      if (!data || typeof data.rev !== 'string') continue;
      if ((data.epoch ?? '') !== this.epoch) this.oldShelf.add(doc.id);
      else {
        this.shelf.set(doc.id, {
          rev: data.rev,
          at: typeof data.at === 'number' ? data.at : 0,
          gone: data.gone === true,
          value: data.value,
          ...(typeof data.z === 'string' && { z: data.z }),
          ...(isRecord(data.seed) && { seed: data.seed as unknown as SeedManifestEntry }),
          ...(typeof data.proposes === 'string' && { proposes: data.proposes }),
        });
      }
    }
    this.answered.library = true;
    this.jobs.poke('library');
  }

  /** This device's settings and shortcuts, and the seeding manifest's entries by shortcut id. */
  private async libraryRows(): Promise<{ rows: Map<ID, LibraryRow>; seeds: Map<ID, SeedManifestEntry> }> {
    const { local } = this;
    const [settings, settingsAt, shortcuts, proposals, manifest] = await Promise.all([
      local.loadSettings(),
      local.kvGet<number>(SETTINGS_AT_KEY),
      local.getAllShortcuts(),
      local.kvGet<Record<ID, ID>>(PROPOSALS_KEY),
      local.kvGet<SeedManifest>(SEED_MANIFEST_KEY),
    ]);
    const rows = new Map<ID, LibraryRow>();
    if (settings) {
      const value = Object.fromEntries(SETTINGS_FIELDS.map((key) => [key, settings[key]]));
      rows.set(SETTINGS_ID, { value, at: settingsAt ?? 0, sum: digest(canonical(value)), keep: settings.onboarded });
    }
    for (const s of shortcuts) {
      const proposes = proposals?.[s.id];
      const { uses, wins, losses, lastUsedAt } = s.stats;
      rows.set(s.id, {
        value: s,
        at: Math.max(s.updatedAt, lastUsedAt ?? 0),
        sum: digest(canonical([s, proposes ?? null])),
        keep: s.createdBy !== 'builtin' || s.version > 1 || s.status !== 'active' || uses + wins + losses > 0,
        ...(proposes && { proposes }),
      });
    }
    const seeds = new Map(Object.entries(readManifest(manifest).entries).map(([name, entry]) => [builtinId(name), entry]));
    return { rows, seeds };
  }

  private async syncLibrary(): Promise<void> {
    const { rows, seeds } = await this.libraryRows();
    const known: LibraryState = { ...(await this.local.kvGet<LibraryState>(LIBRARY_KEY)) };
    // A document that vanished from the account (its storage was emptied) is unknown again.
    for (const id of Object.keys(known)) if (known[id].rev && !this.shelf.has(id)) delete known[id];

    const learnt: LibraryState = {};
    const again = new Set<ID>();
    const tell = new Set<'settings' | 'shortcuts'>();
    for (const [id, doc] of [...this.shelf]) {
      const was = known[id];
      if (was?.rev === doc.rev) continue;
      if (was?.past?.includes(doc.rev)) {
        again.add(id); // an old write landed late, over a newer one
        continue;
      }
      const row = rows.get(id);
      const changedHere = was ? (row ? row.sum : GONE) !== was.sum : !!row?.keep;
      // Changed on both sides: the newest wins. (A deletion here has no time: then the account's wins.)
      if (changedHere && row && row.at > doc.at) continue;
      const sum = await this.applyLibrary(id, doc).catch((e: unknown) => console.warn(`[account] ${id} could not be taken in:`, reason(e)));
      if (!sum) continue;
      learnt[id] = revised(was, doc.rev, sum);
      if (sum === GONE) rows.delete(id);
      else rows.set(id, { value: null, at: doc.at, sum, keep: true });
      tell.add(id === SETTINGS_ID ? 'settings' : 'shortcuts');
    }
    // Remembered before anything is saved, so that a failed save doesn't take it all in again.
    if (tell.size) await this.local.kvUpdate<LibraryState>(LIBRARY_KEY, (now) => ({ ...now, ...learnt }));
    for (const type of tell) this.listener.notify?.({ type });
    if (!this.answered.start) this.settle('start');
    if (this.readonly) return;

    Object.assign(known, learnt);
    const out: [ID, LibraryRow | null][] = [];
    for (const [id, row] of rows) if (again.has(id) || (known[id] ? known[id].sum !== row.sum : row.keep)) out.push([id, row]);
    for (const [id, was] of Object.entries(known)) if (id !== SETTINGS_ID && !rows.has(id) && (was.sum !== GONE || again.has(id))) out.push([id, null]);
    await eachLimited(out, async ([id, row]) => {
      try {
        const rev = await this.saveLibrary(id, row, seeds.get(id));
        if (rev) await this.local.kvUpdate<LibraryState>(LIBRARY_KEY, (now) => ({ ...now, [id]: revised(now?.[id], rev, row ? row.sum : GONE) }));
      } catch (e) {
        // One document the account won't take must not hold up the others.
        if (codeOf(e) !== 'invalid_argument' || !this.wroteOnce) throw e;
        console.warn(`[account] ${id} was refused:`, reason(e));
      }
    });
  }

  /** Store one of the account's library documents here. Resolves its digest (undefined: unusable). */
  private async applyLibrary(id: ID, doc: LibraryDoc): Promise<string | undefined> {
    const { local } = this;
    const { seed } = doc;
    if (seed) {
      // Seeding must treat this built-in as installed: not put back if deleted, upgraded if unedited.
      const name = id.slice(builtinId('').length);
      await this.local.kvUpdate<SeedManifest>(SEED_MANIFEST_KEY, (raw) => {
        const manifest = readManifest(raw);
        return { ...manifest, entries: { ...manifest.entries, [name]: seed } };
      });
    }
    if (doc.gone) {
      await local.deleteShortcut(id);
      return GONE;
    }
    const value: unknown = doc.z ? JSON.parse(await expand(doc.z)) : structuredClone(doc.value);
    if (!isRecord(value)) return undefined;
    if (id === SETTINGS_ID) {
      const change = (stored: Settings | undefined) => ({ ...stored, ...value }) as Settings;
      if (local.updateSettings) await local.updateSettings(change);
      else await local.saveSettings(change(await local.loadSettings()));
      await local.kvSet(SETTINGS_AT_KEY, doc.at);
      return digest(canonical(value));
    }
    const shortcut = value as unknown as Shortcut;
    if (shortcut.id !== id || typeof shortcut.name !== 'string' || typeof shortcut.content !== 'string' || !isRecord(shortcut.stats)) return undefined;
    await local.putShortcut(shortcut);
    await this.local.kvUpdate<Record<ID, ID>>(PROPOSALS_KEY, (all) => {
      if (all?.[id] === doc.proposes) return all;
      const { [id]: _old, ...rest } = all ?? {};
      return doc.proposes ? { ...rest, [id]: doc.proposes } : rest;
    });
    return digest(canonical([shortcut, doc.proposes ?? null]));
  }

  /** Save one row (null: it was deleted). Resolves its revision, or undefined when it can't be saved. */
  private async saveLibrary(id: ID, row: LibraryRow | null, seed: SeedManifestEntry | undefined): Promise<string | undefined> {
    const doc: LibraryDoc = { rev: newId(), at: row ? row.at : Date.now(), gone: !row, value: null, ...(seed && { seed }), ...(row?.proposes && { proposes: row.proposes }) };
    if (row) {
      // Plain JSON only: optional fields can hold undefined.
      const text = JSON.stringify(row.value);
      if (text.length <= PLAIN_MAX) doc.value = JSON.parse(text);
      else {
        doc.z = await compress(text);
        if (doc.z.length > DOC_MAX) {
          console.warn(`[account] ${id} is too large for the account; it stays on this device.`);
          return undefined;
        }
      }
    }
    await this.library.doc(id).set({ v: 1, epoch: this.epoch, ...doc });
    this.shelf.set(id, doc);
    this.wroteOnce = true;
    return doc.rev;
  }

  // ───────────── media ─────────────

  private async syncMedia(): Promise<void> {
    const todo = (await this.local.kvGet<MediaTodo>(MEDIA_KEY)) ?? {};
    if (this.readonly) return;
    for (const [key, what] of Object.entries(todo)) {
      const head = this.media.heads.get(key) ?? this.media.remains.get(key);
      if (what === 'gone') {
        if (head) await this.media.erase(key, head);
      } else {
        const blob = await this.local.getBlob(mediaOwner(key), mediaAsset(key));
        const others = [...this.media.heads].reduce((n, [other, h]) => (other === key ? n : n + h.size), 0);
        if (blob && others + blob.size <= MEDIA_TOTAL_MAX) {
          const data = bytesToBase64(new Uint8Array(await blob.arrayBuffer()));
          await this.media.write(key, data, { at: Date.now(), sum: '', size: blob.size, type: blob.type }, 'any');
          this.wroteOnce = true;
        }
      }
      await this.local.kvUpdate<MediaTodo>(MEDIA_KEY, (now) => {
        if (now?.[key] !== what) return now; // changed again meanwhile
        const { [key]: _done, ...rest } = now;
        return Object.keys(rest).length ? rest : undefined;
      });
      this.report();
    }
  }

  private async offerMedia(project: Project): Promise<void> {
    for (const { id } of project.assets) {
      if (this.answered.media && this.media.heads.has(mediaKey(project.id, id))) continue;
      const blob = await this.local.getBlob(project.id, id);
      if (blob) await this.mediaChanged(project.id, id, blob);
    }
  }

  /** An asset's bytes from the account, kept on this device from then on. */
  fetchMedia(projectId: ID, assetId: ID): Promise<Blob | undefined> {
    const key = mediaKey(projectId, assetId);
    let work = this.fetching.get(key);
    if (!work) {
      work = this.fetchMediaNow(projectId, assetId, key).finally(() => this.fetching.delete(key));
      this.fetching.set(key, work);
    }
    return work;
  }

  private async fetchMediaNow(projectId: ID, assetId: ID, key: string): Promise<Blob | undefined> {
    if (!(await this.waitFor('media', 6000))) return undefined;
    for (let attempt = 0; attempt < 3 && !this.stopped; attempt++) {
      if (attempt) await pause(800 * attempt);
      const head = this.media.heads.get(key);
      if (!head) return undefined;
      try {
        const blob = new Blob([base64ToBytes(await this.media.read(key, head))], { type: head.type ?? '' });
        await this.local.putBlob(projectId, assetId, blob).catch(() => undefined);
        return blob;
      } catch (e) {
        console.warn('[account] a file could not be read:', reason(e));
      }
    }
    return undefined;
  }

  // ───────────── upkeep ─────────────

  private tidyLater(): void {
    this.later(() => this.jobs.poke('tidy'), this.timings.tidyMs ?? TIDY_MS);
  }

  /** Remove what no longer means anything. */
  private async tidy(): Promise<void> {
    if (!this.has('start') || !this.has('media')) return this.tidyLater();
    if (this.readonly) return;
    const yesterday = Date.now() - DAY;
    for (const records of [this.projects, this.media]) {
      for (const [id, head] of [...records.remains]) if (head.at < yesterday) await records.erase(id, head);
    }
    for (const id of [...this.oldShelf]) {
      await this.library.doc(id).delete();
      this.oldShelf.delete(id);
    }
    const old = Date.now() - TOMBSTONE_DAYS * DAY;
    for (const [id, head] of [...this.projects.heads]) if (head.gone && head.at < old) await this.projects.erase(id, head);
    for (const [key, file] of [...this.media.heads]) {
      const owner = this.projects.heads.get(mediaOwner(key));
      // Without a trace of the project it may just not have been saved yet: a day is enough for that.
      if (owner?.gone || (!owner && file.at < yesterday && !(await this.local.getProject(mediaOwner(key))))) await this.media.erase(key, file);
    }
  }

  /**
   * "Reset app": start a new library in the account, which voids everything saved before, then
   * remove the old documents. Rejects, with nothing deleted, when the account can't be reached.
   * Where nothing is kept in the account, there is nothing to do.
   */
  async wipe(): Promise<void> {
    const { root } = this;
    if (this.stopped || this.readonly) return this.stop();
    if (!root) throw new Error('It is still connecting.');
    const epoch = newId();
    const wipeMs = this.timings.wipeMs ?? WIPE_MS;
    // `enter` sees it land, even if the answer to the write is lost, and must not take it for another device's reset.
    const landed = new Promise<void>((resolve) => (this.reset = { epoch, landed: resolve }));
    try {
      await Promise.race([
        root.set({ v: 1, epoch }),
        landed,
        pause(wipeMs).then(() => {
          throw new Error('It did not answer.');
        }),
      ]);
    } catch (e) {
      // Should it get there after all, `enter` starts this device over as well.
      this.reset = undefined;
      throw e;
    }
    this.leave();
    if (this.epoch === undefined) return;
    // Whatever isn't removed in time, the next start removes (`tidy`).
    const skip = () => undefined;
    const clean = async () => {
      for (const records of [this.projects, this.media]) await eachLimited([...records.heads, ...records.remains], ([id, head]) => records.erase(id, head).catch(skip));
      await eachLimited([...this.shelf.keys(), ...this.oldShelf], (id) => this.library.doc(id).delete().catch(skip));
    };
    await Promise.race([clean(), pause(wipeMs / 2)]);
  }
}
