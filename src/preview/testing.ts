/**
 * Test doubles for the preview host (used by *.test.ts only): a manual clock + message window
 * (FrameEnv), fake frame windows behind real happy-dom <iframe> elements, and helpers that play
 * the frame side of the bridge protocol with synthetic message events.
 */
import type { CVBoot, FrameMessage, HostMessage } from '../../runtime/src/bridge-protocol';
import type { BuiltDocument, PreviewProject } from '../services';
import type { AssetMeta } from '../types';
import type { PreviewContext } from './context';
import { DEFAULT_TIMINGS, type FrameEnv, type PreviewTimings } from './frame';

export class FakeFrameWindow {
  readonly posted: { msg: HostMessage; transfer?: Transferable[] }[] = [];
  url = '';
  navigations = 0;
  postMessage(msg: HostMessage, _origin: string, transfer?: Transferable[]): void {
    this.posted.push({ msg, transfer });
  }
  /** The last host:load (its boot carries the channel). */
  get load(): Extract<HostMessage, { type: 'host:load' }> | undefined {
    for (let i = this.posted.length - 1; i >= 0; i--) {
      const m = this.posted[i].msg;
      if (m.type === 'host:load') return m;
    }
    return undefined;
  }
  get boot(): CVBoot | undefined {
    return this.load?.boot;
  }
  commands(): HostMessage[] {
    return this.posted.map((p) => p.msg).filter((m) => m.type !== 'host:load');
  }
}

export interface FakeFrame {
  el: HTMLIFrameElement;
  win: FakeFrameWindow;
}

export interface ManualEnv {
  env: FrameEnv;
  advance(ms: number): void;
  readonly now: number;
  pendingTimers(): number;
}

/** Deterministic timers and an EventTarget standing in for the host window. */
export function manualEnv(): ManualEnv {
  let now = 0;
  let nextId = 1;
  const timers = new Map<number, { at: number; fn: () => void }>();
  const target = new EventTarget();
  const env: FrameEnv = {
    win: target as unknown as FrameEnv['win'],
    setTimeout: (fn, ms) => {
      const id = nextId++;
      timers.set(id, { at: now + Math.max(0, ms), fn });
      return id;
    },
    clearTimeout: (id) => {
      timers.delete(id as number);
    },
    now: () => now,
  };
  return {
    env,
    advance(ms) {
      const until = now + ms;
      for (;;) {
        let due: [number, { at: number; fn: () => void }] | null = null;
        for (const e of timers) if (e[1].at <= until && (!due || e[1].at < due[1].at)) due = e;
        if (!due) break;
        timers.delete(due[0]);
        now = due[1].at;
        due[1].fn();
      }
      now = until;
    },
    get now() {
      return now;
    },
    pendingTimers: () => timers.size,
  };
}

/**
 * Make document.createElement('iframe') return stand-ins backed by FakeFrameWindows. They are
 * plain custom elements: a happy-dom <iframe> would try (and fail, noisily) to load the page.
 */
export function fakeIframes(doc: Document): { frames: FakeFrame[]; restore(): void } {
  const frames: FakeFrame[] = [];
  const original = doc.createElement;
  doc.createElement = function (this: Document, tag: string, options?: ElementCreationOptions) {
    const isFrame = tag.toLowerCase() === 'iframe';
    const el = original.call(this, isFrame ? 'cv-test-iframe' : tag, options);
    if (isFrame) {
      const win = new FakeFrameWindow();
      Object.defineProperty(el, 'contentWindow', { configurable: true, get: () => (el.isConnected ? win : null) });
      Object.defineProperty(el, 'src', {
        configurable: true,
        get: () => win.url,
        set: (v: string) => {
          win.url = String(v);
          win.navigations++;
        },
      });
      frames.push({ el: el as HTMLIFrameElement, win });
    }
    return el;
  } as Document['createElement'];
  return {
    frames,
    restore() {
      doc.createElement = original;
    },
  };
}

export function messageEvent(source: unknown, data: unknown): Event {
  const ev = new Event('message');
  Object.defineProperty(ev, 'data', { value: data });
  Object.defineProperty(ev, 'source', { value: source });
  return ev;
}

/** Frame → host helpers. */
export function frameSays(env: FrameEnv, frame: FakeFrame, msg: Partial<FrameMessage> & { type: FrameMessage['type'] }, channel?: string): void {
  const ch = channel ?? frame.win.boot?.channel;
  const data = msg.type === 'cv:boot-ready' ? { type: 'cv:boot-ready', v: 1 } : { channel: ch, ...msg };
  (env.win as unknown as EventTarget).dispatchEvent(messageEvent(frame.win, data));
}

export const flush = () => new Promise<void>((r) => setTimeout(r, 0));

export function info(over: Record<string, unknown> = {}) {
  return {
    version: 'test',
    mode: 'interactive' as const,
    stage: { width: 1920, height: 1080, aspect: 16 / 9 },
    duration: 8,
    uses: { three: false, audio: false, game: false, movie: false, fx: [], stage: true, extraCanvases: 0 },
    assetsMissing: [],
    fontsFailed: [],
    ...over,
  };
}

export function asset(over: Partial<AssetMeta> = {}): AssetMeta {
  return { id: 'a1', name: 'hero.png', kind: 'image', mime: 'image/png', size: 4, source: 'upload', status: 'ready', createdAt: 0, ...over };
}

export function project(over: Partial<PreviewProject> = {}): PreviewProject {
  return {
    id: 'p1',
    title: 'Test piece',
    aspect: '16:9',
    style: 'cinematic',
    durationSec: 8,
    files: { 'main.js': { path: 'main.js', content: 'CV.onDraw(() => {});', updatedAt: 0 } },
    assets: [],
    seed: 42,
    ...over,
  };
}

export interface TestContext {
  ctx: PreviewContext;
  builds: { project: PreviewProject; mode: string }[];
  manual: ManualEnv;
  /** Projects whose code runs in a frame right now. */
  running: string[];
}

/** A PreviewContext whose builds return `doc` and whose assets are fixed buffers. */
export function testContext(opts: { doc?: Partial<BuiltDocument>; assets?: { name: string; bytes: number[] }[]; timings?: Partial<PreviewTimings>; buildError?: Error } = {}): TestContext {
  const manual = manualEnv();
  const builds: { project: PreviewProject; mode: string }[] = [];
  const running: string[] = [];
  const ctx: PreviewContext = {
    doc: document,
    env: manual.env,
    timings: { ...DEFAULT_TIMINGS, ...opts.timings },
    previewUrl: () => 'http://app.test/preview.html',
    running: (id) => {
      running.push(id);
      return () => void running.splice(running.indexOf(id), 1);
    },
    build: async (p, mode) => {
      builds.push({ project: p, mode });
      if (opts.buildError) throw opts.buildError;
      return { html: `<!doctype html><title>${mode}</title>`, libs: [], uses3d: false, syntaxErrors: [], ...opts.doc };
    },
    readAssets: async () => ({ blobs: [], failed: [] }),
    bootAssets: async () => ({
      assets: (opts.assets ?? []).map((a) => {
        const buffer = new Uint8Array(a.bytes).buffer;
        return { name: a.name, mime: 'application/octet-stream', kind: 'other' as const, size: buffer.byteLength, buffer };
      }),
      failed: [],
    }),
  };
  return { ctx, builds, manual, running };
}
