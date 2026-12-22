/**
 * One sandboxed preview frame, one load (runtime/src/bridge-protocol.ts lifecycle):
 *
 *   iframe src = preview.html ──▶ 'cv:boot-ready' (from THIS frame's window)
 *   payload (document + boot) ready ──▶ post 'host:load' (asset buffers transferred)
 *   then only messages from this frame's window carrying this load's channel are delivered.
 *
 * Reloads use a fresh FrameLoader (and a fresh iframe element): stale messages of older loads
 * can never match, and frame navigations never add entries to the app's session history.
 * Timeouts turn a silent frame into a failure the owner can show ("could not load").
 *
 * A healthy frame fires exactly two load events: preview.html, then the document written into it.
 * One more means the piece sent its frame somewhere else (location changes, meta refresh). The
 * loader then stops listening and reports it, and the owner removes the frame, so another page can
 * neither stay on screen inside the app nor keep talking to it.
 */
import type { CVBoot, FrameMessage, HostMessage } from '../../runtime/src/bridge-protocol';
import { transferList } from './boot';
import { MESSAGES, errorMessage } from './errors';

export const FRAME_SANDBOX = 'allow-scripts allow-pointer-lock';
export const FRAME_ALLOW = 'autoplay; fullscreen; gamepad; accelerometer; gyroscope';

export interface PreviewTimings {
  /** preview.html must announce itself (cv:boot-ready) within this long after the frame starts loading… */
  bootReadyMs: number;
  /** …or within this long after the frame's load event. */
  bootReadyAfterLoadMs: number;
  /** The runtime must post cv:ready within this long after host:load. */
  readyMs: number;
  /** Interactive: the piece must post cv:started within this long after cv:ready. */
  startedMs: number;
  captureMs: number;
  /** Real time the host waits on top of a headless run's own timeoutMs. */
  headlessMarginMs: number;
  /** A recording fails when its frame stays silent this long. */
  recordIdleMs: number;
  /** cv:time state notifications are throttled to one per interval (~15/s). */
  stateIntervalMs: number;
}

export const DEFAULT_TIMINGS: PreviewTimings = {
  bootReadyMs: 20000,
  bootReadyAfterLoadMs: 5000,
  readyMs: 20000,
  startedMs: 45000,
  captureMs: 15000,
  headlessMarginMs: 15000,
  recordIdleMs: 90000,
  stateIntervalMs: 66,
};

/** Timers and the window that receives frame messages (injectable for tests). */
export interface FrameEnv {
  win: Pick<Window, 'addEventListener' | 'removeEventListener'>;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(id: unknown): void;
  /** Monotonic milliseconds. */
  now(): number;
}

export function browserFrameEnv(): FrameEnv {
  return {
    win: window,
    setTimeout: (fn, ms) => window.setTimeout(fn, ms),
    clearTimeout: (id) => window.clearTimeout(id as number),
    now: () => performance.now(),
  };
}

/** preview.html, then the document written into it. */
const EXPECTED_LOADS = 2;
/** After location.reload(), preview.html announces itself (`rebooted`): time to wait for that. */
const REBOOT_GRACE_MS = 250;

export interface FramePayload {
  html: string;
  boot: CVBoot;
}

export type FrameFailure =
  | { stage: 'prepare'; message: string; error: unknown }
  | { stage: 'boot'; message: string }
  | { stage: 'post'; message: string; error: unknown }
  | { stage: 'ready'; message: string }
  /** The piece navigated its frame away. The loader is disposed; the owner must remove the iframe. */
  | { stage: 'navigated'; message: string };

export interface FrameHandlers {
  /** A message of this load: right window, right channel. Never 'cv:boot-ready'. */
  message(msg: FrameMessage): void;
  failure(f: FrameFailure): void;
  /** host:load was posted. */
  loaded?(boot: CVBoot): void;
  /** preview.html announced itself again after the document was written: the piece reloaded or navigated its frame. */
  rebooted?(): void;
}

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
/** Host → frame messages after load (the loader adds the channel). */
export type HostCommand = DistributiveOmit<Exclude<HostMessage, { type: 'host:load' }>, 'channel'>;

export function createFrameElement(doc: Document, title: string): HTMLIFrameElement {
  const f = doc.createElement('iframe');
  // sandbox must be set before the first navigation: no allow-same-origin, ever.
  f.setAttribute('sandbox', FRAME_SANDBOX);
  f.setAttribute('allow', FRAME_ALLOW);
  f.setAttribute('title', title);
  return f;
}

/**
 * A frame for headless checks and exports. It stays inside the viewport (opacity 0) because
 * browsers throttle frames that are hidden or off-screen.
 */
export function createHiddenFrame(doc: Document, title: string): HTMLIFrameElement {
  const f = createFrameElement(doc, title);
  f.setAttribute('aria-hidden', 'true');
  f.tabIndex = -1;
  const s = f.style;
  s.position = 'fixed';
  s.left = '0';
  s.top = '0';
  s.width = '320px';
  s.height = '180px';
  s.border = '0';
  s.opacity = '0';
  s.pointerEvents = 'none';
  s.zIndex = '-1';
  return f;
}

function isFrameMessage(d: unknown): d is FrameMessage {
  if (!d || typeof d !== 'object') return false;
  const type = (d as { type?: unknown }).type;
  if (typeof type !== 'string' || !type.startsWith('cv:')) return false;
  return type === 'cv:boot-ready' || typeof (d as { channel?: unknown }).channel === 'string';
}

export class FrameLoader {
  private phase: 'idle' | 'waiting' | 'loaded' | 'ready' | 'disposed' = 'idle';
  private bootSeen = false;
  private payload: FramePayload | null = null;
  private channel: string | null = null;
  private loads = 0;
  private readonly timers = new Set<unknown>();

  constructor(
    readonly iframe: HTMLIFrameElement,
    private readonly env: FrameEnv,
    private readonly timings: Pick<PreviewTimings, 'bootReadyMs' | 'bootReadyAfterLoadMs' | 'readyMs'>,
    private readonly handlers: FrameHandlers,
  ) {}

  /**
   * Listen, then point the frame at preview.html. Call before the iframe is attached to the
   * document, so its first navigation is preview.html (no about:blank load event first).
   */
  start(url: string, payload: Promise<FramePayload>): void {
    if (this.phase !== 'idle') return;
    this.phase = 'waiting';
    this.env.win.addEventListener('message', this.onMessage);
    this.iframe.addEventListener('load', this.onLoad);
    this.arm(this.timings.bootReadyMs, this.onBootTimeout);
    payload.then(
      (p) => {
        if (this.phase !== 'waiting') return;
        this.payload = p;
        this.tryPost();
      },
      (err: unknown) => {
        if (this.phase === 'disposed') return;
        this.clearTimers();
        this.handlers.failure({ stage: 'prepare', message: errorMessage(err), error: err });
      },
    );
    this.iframe.src = url;
  }

  /** cv:ready arrived: the runtime listens for host messages. */
  get ready(): boolean {
    return this.phase === 'ready';
  }

  get loadChannel(): string | null {
    return this.channel;
  }

  /** Post a command on this load's channel. Returns false when the runtime is not listening yet. */
  send(cmd: HostCommand): boolean {
    const win = this.iframe.contentWindow;
    if (this.phase !== 'ready' || !this.channel || !win) return false;
    try {
      win.postMessage({ ...cmd, channel: this.channel } as HostMessage, '*');
      return true;
    } catch {
      return false;
    }
  }

  /** Stop listening and cancel timers. The owner removes the iframe. */
  dispose(): void {
    if (this.phase === 'disposed') return;
    this.phase = 'disposed';
    this.payload = null;
    this.clearTimers();
    this.env.win.removeEventListener('message', this.onMessage);
    this.iframe.removeEventListener('load', this.onLoad);
  }

  private readonly onMessage = (ev: Event): void => {
    const e = ev as MessageEvent;
    const win = this.iframe.contentWindow;
    if (!win || e.source !== win) return;
    const d: unknown = e.data;
    if (!isFrameMessage(d)) return;
    if (d.type === 'cv:boot-ready') {
      if (this.phase === 'waiting') {
        if (this.bootSeen) return;
        this.bootSeen = true;
        this.clearTimers();
        this.tryPost();
      } else if (this.phase === 'loaded' || this.phase === 'ready') {
        this.handlers.rebooted?.();
      }
      return;
    }
    if ((this.phase !== 'loaded' && this.phase !== 'ready') || d.channel !== this.channel) return;
    if (d.type === 'cv:ready' && this.phase === 'loaded') {
      this.phase = 'ready';
      this.clearTimers();
    }
    this.handlers.message(d);
  };

  private readonly onLoad = (): void => {
    this.loads++;
    // preview.html posts cv:boot-ready right after its load event; none at all means the page failed.
    if (this.phase === 'waiting' && !this.bootSeen) this.arm(this.timings.bootReadyAfterLoadMs, this.onBootTimeout);
    if ((this.phase === 'loaded' || this.phase === 'ready') && this.loads === EXPECTED_LOADS + 1) this.arm(REBOOT_GRACE_MS, this.onNavigated);
  };

  private readonly onNavigated = (): void => {
    if (this.phase !== 'loaded' && this.phase !== 'ready') return;
    this.dispose();
    this.handlers.failure({ stage: 'navigated', message: MESSAGES.pieceNavigated });
  };

  private readonly onBootTimeout = (): void => {
    if (this.phase !== 'waiting' || this.bootSeen) return;
    this.clearTimers();
    this.handlers.failure({ stage: 'boot', message: MESSAGES.frameNoAnswer });
  };

  private tryPost(): void {
    if (this.phase !== 'waiting' || !this.bootSeen || !this.payload) return;
    const { html, boot } = this.payload;
    this.payload = null;
    const win = this.iframe.contentWindow;
    if (!win) {
      this.handlers.failure({ stage: 'boot', message: MESSAGES.frameNoAnswer });
      return;
    }
    this.channel = boot.channel;
    try {
      const msg: HostMessage = { type: 'host:load', html, boot };
      win.postMessage(msg, '*', transferList(boot));
    } catch (err) {
      this.channel = null;
      this.handlers.failure({ stage: 'post', message: `The preview could not be started (${errorMessage(err)}).`, error: err });
      return;
    }
    this.phase = 'loaded';
    this.arm(this.timings.readyMs, () => {
      if (this.phase === 'loaded') this.handlers.failure({ stage: 'ready', message: MESSAGES.runtimeNoReady });
    });
    this.handlers.loaded?.(boot);
  }

  private arm(ms: number, fn: () => void): void {
    const id = this.env.setTimeout(() => {
      this.timers.delete(id);
      fn();
    }, ms);
    this.timers.add(id);
  }

  private clearTimers(): void {
    for (const id of this.timers) this.env.clearTimeout(id);
    this.timers.clear();
  }
}
