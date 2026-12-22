/**
 * The interactive player: mount(container, project) → PreviewController.
 *
 * Every (re)load gets a fresh sandboxed iframe stacked on top of the visible one with opacity 0;
 * it is revealed when its piece posts cv:started, then the old frame is removed. Seeking back,
 * restarting and live code updates therefore never flash black, stale frames can never talk
 * to the controller, and no navigation lands in the app's history (Android back keeps working).
 *
 * The stage box is letterboxed to the project aspect inside the container (CSS aspect-ratio,
 * refined by a ResizeObserver); the runtime scales its own stage inside the frame.
 */
import type { CapturedFrame, CVBoot, FrameMessage, RecordBootOptions, SerializedError } from '../../runtime/src/bridge-protocol';
import type { BuiltDocument, MountOptions, PreviewController, PreviewProject, PreviewState } from '../services';
import type { AspectRatio, RecordOptions, RecordResult } from '../types';
import { createBoot, recordBootOptions } from './boot';
import type { PreviewContext, RecordFn } from './context';
import { projectKind, type DocumentMode } from './document';
import { MESSAGES, abortReason, onAbort } from './errors';
import { recordedHow } from './record';
import { FrameLoader, createFrameElement, type FrameFailure, type FramePayload } from './frame';
import { addError, appendLog, hostError, initialPreviewState, reduceFrameMessage, syntaxErrorsAsSerialized } from './state';

interface Layer {
  seq: number;
  iframe: HTMLIFrameElement;
  loader: FrameLoader;
  /** The boot posted with host:load (null until then). */
  boot: CVBoot | null;
  started: boolean;
  /** When it started (env.now()). */
  startedAt: number;
  record: boolean;
  /** acorn found syntax errors in this load's document: the browser's vaguer reports are dropped. */
  syntaxErrors: boolean;
}

interface LoadRequest {
  startAt: number;
  paused: boolean;
  rebuild: boolean;
  record?: RecordBootOptions;
}

type CaptureOptions = NonNullable<Parameters<PreviewController['capture']>[0]>;

interface PendingCapture {
  opts: CaptureOptions;
  resolve(frame: CapturedFrame): void;
  reject(err: unknown): void;
  timer: unknown;
  /** Load the request was posted to (0 = not yet). */
  sentSeq: number;
}

interface Recording {
  seq: number;
  resolve(r: RecordResult): void;
  reject(err: unknown): void;
  onProgress?: (p: number) => void;
  offAbort: () => void;
  idle: unknown;
  stopRequested: boolean;
}

/** Ignore a contradicting play state from cv:time this soon after a local play/pause. */
const COMMAND_GRACE_MS = 400;
const REBOOT_WINDOW_MS = 10000;
const MAX_REBOOTS = 3;
/** A piece that restarts itself within a second of starting, this many times in a row, never plays. */
const QUICK_RESTART_MS = 1000;
const MAX_QUICK_RESTARTS = 4;

const ASPECTS: Record<AspectRatio, [number, number]> = { '16:9': [16, 9], '9:16': [9, 16], '1:1': [1, 1], '4:5': [4, 5], '21:9': [21, 9] };

function aspectOf(a: AspectRatio): [number, number] {
  return ASPECTS[a] ?? ASPECTS['16:9'];
}

const num = (v: unknown, fallback = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

function setStyles(el: HTMLElement, styles: Record<string, string>): void {
  for (const [k, v] of Object.entries(styles)) el.style.setProperty(k, v);
}

/** Inputs that change what the frame shows (the title is cosmetic and does not reload). */
export function samePreviewInputs(a: PreviewProject, b: PreviewProject): boolean {
  if (a === b) return true;
  if (a.id !== b.id || a.aspect !== b.aspect || a.style !== b.style || a.durationSec !== b.durationSec) return false;
  if ((a.seed ?? 0) !== (b.seed ?? 0) || projectKind(a) !== projectKind(b)) return false;
  if (a.files !== b.files) {
    const keys = Object.keys(a.files);
    if (keys.length !== Object.keys(b.files).length) return false;
    for (const k of keys) {
      const other = b.files[k];
      if (!other || other.content !== a.files[k].content) return false;
    }
  }
  if (a.assets !== b.assets) {
    if (a.assets.length !== b.assets.length) return false;
    for (let i = 0; i < a.assets.length; i++) {
      const x = a.assets[i];
      const y = b.assets[i];
      if (x.id !== y.id || x.name !== y.name || x.status !== y.status || x.size !== y.size || x.mime !== y.mime) return false;
    }
  }
  return true;
}

export class PreviewHost implements PreviewController {
  private project: PreviewProject;
  private built: { doc: BuiltDocument; mode: DocumentMode; project: PreviewProject } | null = null;
  /** The visible frame. */
  private front: Layer | null = null;
  /** The newest load (=== front unless a reload is in flight). */
  private current: Layer | null = null;
  private lastIframe: HTMLIFrameElement | null = null;
  private st: PreviewState;
  private readonly prefs: { playing: boolean; muted: boolean; volume: number; rate: number; debug: boolean };
  private readonly captures = new Map<string, PendingCapture>();
  private captureSeq = 0;
  private rec: Recording | null = null;
  private pendingProject: PreviewProject | null = null;
  private destroyed = false;
  private constructing = true;
  private seq = 0;
  private ended = false;
  private lastTimeAt = 0;
  private commandAt = -Infinity;
  private startedTimer: unknown = null;
  private emitTimer: unknown = null;
  private lastEmit = -Infinity;
  private reboots: number[] = [];
  private quickRestarts = 0;
  private readonly root: HTMLDivElement;
  private readonly box: HTMLDivElement;
  private ratio: number;
  private flow = false;
  private ro: ResizeObserver | null = null;
  private restorePosition: string | null = null;
  private stopRunning: () => void;

  constructor(
    private readonly ctx: PreviewContext,
    private readonly container: HTMLElement,
    project: PreviewProject,
    private readonly opts: MountOptions,
    private readonly recordFallback: RecordFn,
  ) {
    this.project = project;
    this.prefs = { playing: opts.autoplay !== false, muted: opts.muted === true, volume: 1, rate: 1, debug: opts.debug === true };
    this.st = initialPreviewState(this.prefs.muted);
    this.stopRunning = ctx.running(project.id);
    const [w, h] = aspectOf(project.aspect);
    this.ratio = w / h;

    const doc = ctx.doc;
    this.root = doc.createElement('div');
    this.root.className = 'cv-preview';
    setStyles(this.root, {
      position: 'absolute',
      left: '0',
      top: '0',
      width: '100%',
      height: '100%',
      display: 'flex',
      'align-items': 'center',
      'justify-content': 'center',
      overflow: 'hidden',
      background: '#000',
    });
    this.box = doc.createElement('div');
    this.box.className = 'cv-preview-stage';
    setStyles(this.box, {
      position: 'relative',
      flex: 'none',
      width: '100%',
      'max-width': '100%',
      'max-height': '100%',
      'aspect-ratio': `${w} / ${h}`,
      overflow: 'hidden',
      background: '#000',
    });
    this.root.appendChild(this.box);
    try {
      if (doc.defaultView?.getComputedStyle(container).position === 'static') {
        this.restorePosition = container.style.position;
        container.style.position = 'relative';
      }
    } catch {
      // computed style unavailable: leave the container alone
    }
    container.appendChild(this.root);
    this.observeSize();

    this.load({ startAt: 0, paused: !this.prefs.playing, rebuild: true });
    queueMicrotask(() => {
      this.constructing = false;
      this.emit(true);
    });
  }

  // ───────────────────────────── PreviewController ─────────────────────────────

  get iframe(): HTMLIFrameElement {
    return (this.front ?? this.current)?.iframe ?? this.lastIframe!;
  }

  get state(): PreviewState {
    return this.st;
  }

  update(project: PreviewProject): void {
    if (this.destroyed) return;
    if (this.rec) {
      this.pendingProject = project;
      return;
    }
    const prev = this.project;
    if (samePreviewInputs(prev, project)) {
      this.project = project;
      if (this.built?.project === prev) this.built = { ...this.built, project };
      if (project.title !== prev.title) this.iframe.setAttribute('title', this.frameTitle());
      return;
    }
    const startAt = prev.id === project.id ? this.currentTime() : 0;
    if (prev.id !== project.id) {
      this.stopRunning();
      this.stopRunning = this.ctx.running(project.id);
    }
    this.project = project;
    this.built = null;
    this.setAspect(project.aspect);
    this.load({ startAt, paused: !this.prefs.playing, rebuild: true });
  }

  reload(o?: { startAt?: number; paused?: boolean }): void {
    if (this.destroyed || this.rec) return;
    if (typeof o?.paused === 'boolean') this.prefs.playing = !o.paused;
    const startAt = Math.max(0, num(o?.startAt));
    this.load({ startAt, paused: !this.prefs.playing, rebuild: !this.built || this.built.project !== this.project });
  }

  play(): void {
    if (this.ended) {
      this.restart();
      return;
    }
    this.setPlaying(true);
  }

  pause(): void {
    this.setPlaying(false);
  }

  toggle(): void {
    if (this.st.playing) this.pause();
    else this.play();
  }

  restart(): void {
    if (this.destroyed || this.rec) return;
    this.prefs.playing = true;
    this.load({ startAt: 0, paused: false, rebuild: false });
  }

  seek(t: number): void {
    if (this.destroyed || this.rec || !Number.isFinite(t)) return;
    const d = this.st.duration;
    const target = Math.max(0, d !== undefined ? Math.min(t, d) : t);
    const layer = this.current;
    this.ended = false;
    if (layer?.started && target + 1e-3 >= this.currentTime()) {
      // Forward: fast-forward in virtual time, in place.
      this.command('seek', target);
      this.lastTimeAt = this.ctx.env.now();
      this.st = { ...this.st, time: target };
      this.emit(true);
      return;
    }
    // Backward (or not started yet): a fresh document replays deterministically up to t.
    this.load({ startAt: target, paused: !this.prefs.playing, rebuild: false });
  }

  setMuted(muted: boolean): void {
    if (this.destroyed) return;
    this.prefs.muted = !!muted;
    if (!this.rec) this.command(this.prefs.muted ? 'mute' : 'unmute');
    if (this.st.muted !== this.prefs.muted) {
      this.st = { ...this.st, muted: this.prefs.muted };
      this.emit(true);
    }
  }

  setVolume(v: number): void {
    if (this.destroyed || !Number.isFinite(v)) return;
    this.prefs.volume = clamp01(v);
    if (!this.rec) this.command('volume', this.prefs.volume);
  }

  setRate(rate: number): void {
    if (this.destroyed || !Number.isFinite(rate) || rate <= 0) return;
    this.prefs.rate = Math.min(16, Math.max(1 / 16, rate));
    if (!this.rec) this.command('rate', this.prefs.rate);
  }

  capture(o: CaptureOptions = {}): Promise<CapturedFrame> {
    if (this.destroyed) return Promise.reject(new Error(MESSAGES.closed));
    if (this.st.status === 'error') return Promise.reject(new Error(this.lastHostError() ?? MESSAGES.frameNoAnswer));
    return new Promise<CapturedFrame>((resolve, reject) => {
      const id = `cap-${++this.captureSeq}`;
      const timer = this.ctx.env.setTimeout(() => {
        if (this.captures.delete(id)) reject(new Error(MESSAGES.captureTimeout));
      }, this.ctx.timings.captureMs);
      this.captures.set(id, { opts: o, resolve, reject, timer, sentSeq: 0 });
      this.flushCaptures();
    });
  }

  recordRealtime(o: RecordOptions & { onProgress?(p: number): void; signal?: AbortSignal }): Promise<RecordResult> {
    if (this.destroyed || !this.root.isConnected) {
      // No visible frame to record in: render in a hidden frame instead.
      const onProgress = o.onProgress;
      return this.recordFallback(this.project, { ...o, method: 'realtime', onProgress: onProgress ? (p: number) => onProgress(p) : undefined });
    }
    if (this.rec) return Promise.reject(new Error(MESSAGES.recordBusy));
    if (o.signal?.aborted) return Promise.reject(abortReason(o.signal));
    return new Promise<RecordResult>((resolve, reject) => {
      const rec: Recording = { seq: 0, resolve, reject, onProgress: o.onProgress, offAbort: () => {}, idle: null, stopRequested: false };
      this.rec = rec;
      this.load({ startAt: 0, paused: false, rebuild: true, record: recordBootOptions(o, 'realtime') });
      rec.seq = this.seq;
      this.armRecordIdle();
      const signal = o.signal;
      rec.offAbort = onAbort(signal, () => {
        this.sendRecordStop();
        this.finishRecording(abortReason(signal!));
      });
    });
  }

  stopRecording(): void {
    if (!this.rec) return;
    this.rec.stopRequested = true;
    this.sendRecordStop();
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.stopRunning();
    const env = this.ctx.env;
    this.clearStartedTimer();
    if (this.emitTimer !== null) env.clearTimeout(this.emitTimer);
    this.emitTimer = null;
    this.ro?.disconnect();
    this.ro = null;
    env.win.removeEventListener('resize', this.layout);
    const err = new Error(MESSAGES.closed);
    this.rejectCaptures(err);
    const rec = this.rec;
    if (rec) {
      this.rec = null;
      rec.offAbort();
      if (rec.idle !== null) env.clearTimeout(rec.idle);
      rec.reject(err);
    }
    for (const l of new Set([this.front, this.current])) if (l) this.removeLayer(l);
    this.front = this.current = null;
    this.root.remove();
    if (this.restorePosition !== null) this.container.style.position = this.restorePosition;
  }

  // ───────────────────────────── Loading ─────────────────────────────

  private frameTitle(): string {
    return `${this.project.title.trim() || 'Untitled'} – preview`;
  }

  private load(req: LoadRequest): void {
    if (this.destroyed) return;
    const seq = ++this.seq;
    this.clearStartedTimer();
    this.ended = false;
    this.lastTimeAt = 0;
    // A frame that is still loading is superseded.
    if (this.current && this.current !== this.front) this.removeLayer(this.current);
    // Freeze the visible frame while the new one loads: no overlapping audio, the picture holds.
    if (this.front) {
      this.front.loader.send({ type: 'host:control', action: 'pause' });
      this.front.loader.dispose();
    }
    this.st = {
      ...this.st,
      status: 'loading',
      time: req.startAt,
      playing: !req.paused,
      fps: 0,
      info: undefined,
      errors: [],
      logs: [],
      audioLocked: false,
      muted: this.prefs.muted,
      loadCount: this.st.loadCount + 1,
    };
    this.emit(true);

    const iframe = createFrameElement(this.ctx.doc, this.frameTitle());
    setStyles(iframe, { position: 'absolute', left: '0', top: '0', width: '100%', height: '100%', border: '0', display: 'block', background: '#000' });
    if (this.front) setStyles(iframe, { opacity: '0', 'pointer-events': 'none' });
    const layer: Layer = { seq, iframe, loader: null as unknown as FrameLoader, boot: null, started: false, startedAt: 0, record: !!req.record, syntaxErrors: false };
    layer.loader = new FrameLoader(iframe, this.ctx.env, this.ctx.timings, {
      message: (m) => this.onFrameMessage(layer, m),
      failure: (f) => this.onFrameFailure(layer, f),
      loaded: (boot) => {
        layer.boot = boot;
      },
      rebooted: () => this.onRebooted(layer),
    });
    this.current = layer;
    this.lastIframe = iframe;
    layer.loader.start(this.ctx.previewUrl(), this.payload(layer, req));
    this.box.appendChild(iframe);
  }

  private async payload(layer: Layer, req: LoadRequest): Promise<FramePayload> {
    const mode: DocumentMode = req.record ? 'record' : 'interactive';
    const project = this.project;
    let doc: BuiltDocument;
    const cached = this.built;
    if (!req.rebuild && cached && cached.mode === mode && cached.project === project) {
      doc = cached.doc;
    } else {
      doc = await this.ctx.build(project, mode);
      if (layer === this.current) this.built = { doc, mode, project };
    }
    const { assets, failed } = await this.ctx.bootAssets(project);
    if (layer !== this.current || this.destroyed) throw new Error('superseded');

    let errors = this.st.errors;
    let logs = this.st.logs;
    if (doc.syntaxErrors.length) {
      layer.syntaxErrors = true;
      for (const e of syntaxErrorsAsSerialized(doc.syntaxErrors)) errors = addError(errors, e);
    }
    for (const name of failed) logs = appendLog(logs, { level: 'warn', text: `[CodeVid] Asset "${name}" could not be read from storage, so it is missing in the preview.`, t: 0 });
    if (errors !== this.st.errors || logs !== this.st.logs) {
      this.st = { ...this.st, errors, logs };
      this.emit(true);
    }

    const rec = req.record;
    const boot = createBoot(project, {
      mode,
      muted: rec ? !rec.includeAudio : this.prefs.muted,
      volume: this.prefs.volume,
      autoplay: rec ? true : !req.paused,
      paused: rec ? false : req.paused,
      startAt: rec ? 0 : req.startAt,
      debug: this.prefs.debug,
      libs: doc.libs,
      assets,
      record: rec,
    });
    return { html: doc.html, boot };
  }

  private onFrameMessage(layer: Layer, m: FrameMessage): void {
    if (this.destroyed || layer !== this.current) return;
    if (this.rec && this.rec.seq === layer.seq && this.onRecordMessage(m)) return;
    switch (m.type) {
      case 'cv:ready':
        this.armStartedTimer(layer);
        break;
      case 'cv:started':
        layer.started = true;
        layer.startedAt = this.ctx.env.now();
        this.clearStartedTimer();
        this.promote(layer);
        if (!layer.record) this.applyPrefs(layer);
        if (this.rec?.stopRequested) this.sendRecordStop();
        break;
      case 'cv:ended':
        this.ended = true;
        this.prefs.playing = false;
        break;
      case 'cv:capture-result':
        this.settleCapture(m);
        return;
      case 'cv:request-reload':
        if (this.rec) return;
        this.quickRestarts = this.ctx.env.now() - layer.startedAt < QUICK_RESTART_MS ? this.quickRestarts + 1 : 0;
        if (this.quickRestarts > MAX_QUICK_RESTARTS) {
          this.quickRestarts = 0;
          layer.loader.dispose();
          this.fail(layer, MESSAGES.pieceRestartLoop, 'runtime');
          return;
        }
        this.prefs.playing = m.paused !== true;
        this.load({ startAt: Math.max(0, num(m.startAt)), paused: m.paused === true, rebuild: false });
        return;
      default:
        break;
    }
    const r = reduceFrameMessage(this.st, m, { suppressSyntaxErrors: layer.syntaxErrors });
    let next = r.state;
    if (m.type === 'cv:time' && layer.started) {
      this.lastTimeAt = this.ctx.env.now();
      if (next.playing !== this.prefs.playing) {
        if (this.ctx.env.now() - this.commandAt < COMMAND_GRACE_MS) next = { ...next, playing: this.prefs.playing };
        else this.prefs.playing = next.playing;
      }
    }
    if (next !== this.st) {
      this.st = next;
      this.emit(r.urgent);
    }
    if (m.type === 'cv:started') this.flushCaptures();
  }

  private onFrameFailure(layer: Layer, f: FrameFailure): void {
    if (this.destroyed || layer !== this.current) return;
    // Whatever page the piece opened goes away; the overlay explains, and Restart loads it afresh.
    if (f.stage === 'navigated') layer.iframe.remove();
    this.fail(layer, f.message, f.stage === 'prepare' ? 'start' : f.stage === 'navigated' ? 'runtime' : 'timeout');
  }

  private fail(layer: Layer, message: string, kind: SerializedError['kind']): void {
    this.clearStartedTimer();
    this.promote(layer);
    this.st = { ...this.st, status: 'error', playing: false, errors: addError(this.st.errors, hostError(message, kind, this.st.time)) };
    this.emit(true);
    this.rejectCaptures(new Error(message));
    if (this.rec && this.rec.seq === layer.seq) this.finishRecording(new Error(message));
  }

  private onRebooted(layer: Layer): void {
    if (this.destroyed || layer !== this.current) return;
    const now = this.ctx.env.now();
    this.reboots = this.reboots.filter((t) => now - t < REBOOT_WINDOW_MS);
    this.reboots.push(now);
    if (this.reboots.length > MAX_REBOOTS) {
      layer.loader.dispose();
      this.fail(layer, MESSAGES.pieceReloadLoop, 'runtime');
      return;
    }
    if (this.rec && this.rec.seq === layer.seq) {
      this.finishRecording(new Error('The piece reloaded its own page during the recording.'));
      return;
    }
    this.load({ startAt: 0, paused: !this.prefs.playing, rebuild: false });
  }

  /** Reveal a load's frame and drop the previous one. */
  private promote(layer: Layer): void {
    if (this.front === layer) return;
    const old = this.front;
    const hadFocus = !!old && this.ctx.doc.activeElement === old.iframe;
    layer.iframe.style.removeProperty('opacity');
    layer.iframe.style.removeProperty('pointer-events');
    this.front = layer;
    if (old) this.removeLayer(old);
    if (hadFocus) {
      try {
        layer.iframe.focus();
      } catch {
        // focus is best effort
      }
    }
  }

  private removeLayer(l: Layer): void {
    l.loader.dispose();
    l.iframe.remove();
  }

  /** Re-apply preferences that changed after this load's boot was made. */
  private applyPrefs(layer: Layer): void {
    const boot = layer.boot;
    const send = (action: 'play' | 'pause' | 'mute' | 'unmute' | 'volume' | 'rate', value?: number) =>
      layer.loader.send(value === undefined ? { type: 'host:control', action } : { type: 'host:control', action, value });
    if (!boot || boot.autoplay !== this.prefs.playing) send(this.prefs.playing ? 'play' : 'pause');
    if (!boot || boot.muted !== this.prefs.muted) send(this.prefs.muted ? 'mute' : 'unmute');
    if (!boot || boot.volume !== this.prefs.volume) send('volume', this.prefs.volume);
    if (this.prefs.rate !== 1) send('rate', this.prefs.rate);
  }

  private command(action: 'play' | 'pause' | 'seek' | 'mute' | 'unmute' | 'volume' | 'rate', value?: number): void {
    const layer = this.current;
    if (!layer?.started || layer.record) return; // applied from prefs once the piece starts
    layer.loader.send(value === undefined ? { type: 'host:control', action } : { type: 'host:control', action, value });
  }

  private setPlaying(on: boolean): void {
    if (this.destroyed || this.rec) return;
    this.prefs.playing = on;
    this.commandAt = this.ctx.env.now();
    this.command(on ? 'play' : 'pause');
    if (this.st.playing !== on) {
      this.st = { ...this.st, playing: on };
      this.emit(true);
    }
  }

  /** The playhead now, extrapolated from the last cv:time while playing. */
  private currentTime(): number {
    const s = this.st;
    if (!this.current?.started || !s.playing || !this.lastTimeAt) return s.time;
    const t = s.time + ((this.ctx.env.now() - this.lastTimeAt) / 1000) * this.prefs.rate;
    return s.duration !== undefined ? Math.min(t, s.duration) : t;
  }

  private armStartedTimer(layer: Layer): void {
    this.clearStartedTimer();
    this.startedTimer = this.ctx.env.setTimeout(() => {
      this.startedTimer = null;
      if (this.destroyed || layer !== this.current || layer.started) return;
      this.fail(layer, MESSAGES.pieceNotStarted, 'start');
    }, this.ctx.timings.startedMs);
  }

  private clearStartedTimer(): void {
    if (this.startedTimer !== null) this.ctx.env.clearTimeout(this.startedTimer);
    this.startedTimer = null;
  }

  private lastHostError(): string | undefined {
    for (let i = this.st.errors.length - 1; i >= 0; i--) if (this.st.errors[i].source === 'preview') return this.st.errors[i].message;
    return undefined;
  }

  // ───────────────────────────── Captures ─────────────────────────────

  private flushCaptures(): void {
    const layer = this.current;
    if (!layer?.started) return;
    for (const [id, c] of this.captures) {
      if (c.sentSeq === layer.seq) continue;
      const sent = layer.loader.send({ type: 'host:capture', id, height: c.opts.height, format: c.opts.format, quality: c.opts.quality });
      if (sent) c.sentSeq = layer.seq;
    }
  }

  private settleCapture(m: Extract<FrameMessage, { type: 'cv:capture-result' }>): void {
    const c = this.captures.get(m.id);
    if (!c) return;
    this.captures.delete(m.id);
    this.ctx.env.clearTimeout(c.timer);
    const f = m.frame;
    if (f && f.blob instanceof Blob) c.resolve({ t: num(f.t), blob: f.blob, width: num(f.width), height: num(f.height) });
    else c.reject(new Error(typeof m.error === 'string' && m.error ? m.error : 'The preview could not capture a frame.'));
  }

  private rejectCaptures(err: Error): void {
    for (const c of this.captures.values()) {
      this.ctx.env.clearTimeout(c.timer);
      c.reject(err);
    }
    this.captures.clear();
  }

  // ───────────────────────────── Recording in the visible frame ─────────────────────────────

  private onRecordMessage(m: FrameMessage): boolean {
    const rec = this.rec!;
    this.armRecordIdle();
    switch (m.type) {
      case 'cv:record-progress':
        if (rec.stopRequested) this.sendRecordStop();
        try {
          rec.onProgress?.(clamp01(num(m.progress)));
        } catch (err) {
          console.error('[preview] onProgress handler failed', err);
        }
        return true;
      case 'cv:record-result':
        if (!(m.blob instanceof Blob) || m.blob.size === 0) {
          this.finishRecording(new Error('The recording came out empty. Try again.'));
        } else {
          this.finishRecording(null, {
            blob: m.blob,
            mime: typeof m.mime === 'string' && m.mime ? m.mime : m.blob.type || 'video/webm',
            duration: num(m.duration),
            width: num(m.width),
            height: num(m.height),
            ...recordedHow(m),
          });
        }
        return true;
      case 'cv:record-error':
        this.finishRecording(new Error(typeof m.message === 'string' && m.message ? m.message : 'The recording failed.'));
        return true;
      default:
        return false;
    }
  }

  private sendRecordStop(): void {
    const layer = this.current;
    if (this.rec && layer && layer.seq === this.rec.seq) layer.loader.send({ type: 'host:record-stop' });
  }

  private armRecordIdle(): void {
    const rec = this.rec;
    if (!rec) return;
    if (rec.idle !== null) this.ctx.env.clearTimeout(rec.idle);
    rec.idle = this.ctx.env.setTimeout(() => {
      rec.idle = null;
      if (this.rec === rec) this.finishRecording(new Error(MESSAGES.recordStalled));
    }, this.ctx.timings.recordIdleMs);
  }

  /** Settle the recording, then return to the interactive player (applying an update that waited). */
  private finishRecording(err: unknown, result?: RecordResult): void {
    const rec = this.rec;
    if (!rec) return;
    this.rec = null;
    rec.offAbort();
    if (rec.idle !== null) this.ctx.env.clearTimeout(rec.idle);
    if (result) rec.resolve(result);
    else rec.reject(err ?? new Error('The recording failed.'));
    if (this.destroyed) return;
    const next = this.pendingProject;
    this.pendingProject = null;
    if (next) {
      this.project = next;
      this.setAspect(next.aspect);
    }
    this.prefs.playing = false;
    this.load({ startAt: 0, paused: true, rebuild: true });
  }

  // ───────────────────────────── State notifications ─────────────────────────────

  private emit(urgent: boolean): void {
    if (this.destroyed || this.constructing) return;
    const env = this.ctx.env;
    const now = env.now();
    const wait = this.ctx.timings.stateIntervalMs - (now - this.lastEmit);
    if (urgent || wait <= 0) {
      if (this.emitTimer !== null) env.clearTimeout(this.emitTimer);
      this.emitTimer = null;
      this.lastEmit = now;
      this.notify();
    } else if (this.emitTimer === null) {
      this.emitTimer = env.setTimeout(() => {
        this.emitTimer = null;
        this.lastEmit = env.now();
        this.notify();
      }, wait);
    }
  }

  private notify(): void {
    if (this.destroyed) return;
    try {
      this.opts.onState?.(this.st);
    } catch (err) {
      console.error('[preview] onState handler failed', err);
    }
  }

  // ───────────────────────────── Layout ─────────────────────────────

  private setAspect(aspect: AspectRatio): void {
    const [w, h] = aspectOf(aspect);
    this.ratio = w / h;
    this.box.style.setProperty('aspect-ratio', `${w} / ${h}`);
    this.layout();
  }

  private observeSize(): void {
    if (typeof ResizeObserver === 'function') {
      this.ro = new ResizeObserver(() => this.layout());
      this.ro.observe(this.root);
    } else {
      this.ctx.env.win.addEventListener('resize', this.layout);
    }
    this.layout();
  }

  /** Contain-fit the stage box in the container. A container without height falls back to width × aspect. */
  private readonly layout = (): void => {
    if (this.destroyed || this.flow) return;
    const w = this.root.clientWidth;
    const h = this.root.clientHeight;
    if (w <= 0) return; // hidden: keep the last size
    if (h <= 0) {
      this.flow = true;
      setStyles(this.root, { position: 'relative', height: 'auto' });
      setStyles(this.box, { width: '100%', height: 'auto' });
      return;
    }
    let bw = w;
    let bh = w / this.ratio;
    if (bh > h) {
      bh = h;
      bw = h * this.ratio;
    }
    setStyles(this.box, { width: `${Math.floor(bw)}px`, height: `${Math.floor(bh)}px` });
  };
}
