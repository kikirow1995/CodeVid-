/**
 * Frame side of the bridge (bridge-protocol.ts): posting to the host, receiving host messages
 * (only from window.parent with this document's channel), host controls, host captures and the
 * throttled cv:time playhead report.
 */
import type { Off } from '../api';
import type { FrameMessage, HostMessage, HostMessageType } from '../bridge-protocol';
import type { CoreKernel } from './kernel-impl';
import { isNum } from './util';

type AnyHandler = (msg: HostMessage) => void;

const TIME_INTERVAL_MS = 250;
const CAPTURE_FALLBACK_MS = 300;

export class Bridge {
  private handlers = new Map<HostMessageType, AnyHandler[]>();
  private readonly hosted: boolean;
  private lastTime = -Infinity;

  constructor(private k: CoreKernel) {
    let parentWin: Window | null = null;
    try {
      parentWin = window.parent && window.parent !== window ? window.parent : null;
    } catch {
      parentWin = null;
    }
    this.hosted = !!parentWin;
    window.addEventListener('message', (ev: MessageEvent) => {
      if (!this.hosted || ev.source !== window.parent) return;
      const msg = ev.data as HostMessage | null;
      if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') return;
      if (!('channel' in msg) || msg.channel !== k.boot.channel) return;
      const list = this.handlers.get(msg.type);
      if (!list) return;
      for (const fn of list) {
        try {
          fn(msg);
        } catch (err) {
          k.reportError(err, 'runtime');
        }
      }
    });
  }

  /** No-op when there is no host (standalone document). */
  post(msg: FrameMessage): void {
    if (!this.hosted) return;
    try {
      window.parent.postMessage(msg, '*');
    } catch (err) {
      // Never let a non-cloneable payload break the runtime; report it once on the real console.
      this.k.diag.console.warn('[CodeVid] could not post', msg.type, err);
    }
  }

  onHost<T extends HostMessageType>(type: T, fn: (msg: Extract<HostMessage, { type: T }>) => void): Off {
    if (typeof fn !== 'function') return () => {};
    const h = fn as unknown as AnyHandler;
    this.handlers.set(type, [...(this.handlers.get(type) ?? []), h]);
    return () => {
      const list = this.handlers.get(type);
      if (list) this.handlers.set(type, list.filter((x) => x !== h));
    };
  }

  /** Wire host:control and host:capture, and the cv:time reporter (interactive only). */
  install(): void {
    const k = this.k;
    this.onHost('host:control', (m) => this.control(m.action, m.value));
    this.onHost('host:capture', (m) => this.capture(m.id, { height: m.height, format: m.format, quality: m.quality }));
    if (k.mode !== 'interactive') return;
    k.driver.onFrameEnd(() => {
      if (k.clock.playing) this.sendTime(false);
    });
    const now = () => this.sendTime(true);
    for (const ev of ['play', 'pause', 'seek', 'end', 'restart'] as const) k.onEvent(ev, now);
  }

  /** cv:time — at most ~4×/s while playing; `force` for state changes. */
  sendTime(force: boolean): void {
    const k = this.k;
    if (k.mode !== 'interactive' || !this.hosted) return;
    const now = k.real.now();
    if (!force && now - this.lastTime < TIME_INTERVAL_MS) return;
    this.lastTime = now;
    const c = k.clock;
    this.post({
      type: 'cv:time',
      channel: k.boot.channel,
      time: Math.round(c.time * 1000) / 1000,
      duration: c.duration,
      playing: c.playing,
      fps: Math.round(k.driver.fps),
      frame: c.frame,
    });
  }

  private control(action: string, value: number | undefined): void {
    const k = this.k;
    const c = k.clock;
    const audio = (k.cv as { audio?: { muted: boolean; volume: number } }).audio;
    switch (action) {
      case 'play':
        c.play();
        break;
      case 'pause':
        c.pause();
        break;
      case 'toggle':
        c.toggle();
        break;
      case 'restart':
        c.restart();
        break;
      case 'seek':
        if (isNum(value)) c.seek(value);
        break;
      case 'mute':
      case 'unmute': {
        const muted = action === 'mute';
        if (audio) {
          try {
            audio.muted = muted;
          } catch (err) {
            k.reportError(err, 'runtime');
          }
        }
        k.media.setMuted(muted);
        break;
      }
      case 'volume':
        if (isNum(value) && audio) {
          try {
            audio.volume = Math.min(1, Math.max(0, value));
          } catch (err) {
            k.reportError(err, 'runtime');
          }
        }
        break;
      case 'rate':
        if (isNum(value)) c.rate = value;
        break;
      case 'debug':
        k.debug.fps(value === undefined ? !k.debug.fpsOn : value !== 0);
        break;
      default:
        k.warn(`control:${action}`, `[CodeVid] unknown host control "${action}"`);
    }
    this.sendTime(true);
  }

  /**
   * Capture right after the next rendered frame (WebGL canvases are only readable in that task);
   * if no frame renders soon (finished headless run), grab what is there now. A canvas the piece
   * draws itself is only filled by its own requestAnimationFrame loop, so that runs once as well.
   */
  private capture(id: string, opts: { height?: number; format?: string; quality?: number }): void {
    const k = this.k;
    let done = false;
    let off: Off = () => {};
    const take = () => {
      if (done) return;
      done = true;
      off();
      k.real.clearTimeout(timer);
      k.captureNow(opts).then(
        (r) => this.post({ type: 'cv:capture-result', channel: k.boot.channel, id, frame: r.frame, ...(r.error ? { error: r.error } : {}) }),
        (err) => this.post({ type: 'cv:capture-result', channel: k.boot.channel, id, error: err instanceof Error ? err.message : String(err) }),
      );
    };
    off = k.driver.onFrameEnd(take);
    const timer = k.real.setTimeout(take, CAPTURE_FALLBACK_MS);
    k.driver.requestRender(true);
  }
}
