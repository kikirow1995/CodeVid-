/**
 * THE stage: a design-unit 2D canvas letterboxed into a fixed full-viewport root. The buffer is
 * CSS size × min(devicePixelRatio, maxPixelRatio) within a pixel budget (or a forced render height
 * for headless/record). A separate visible "display" canvas exists only when a post-processor is
 * installed or autoClear is off (so overlays never burn into persistent trails); otherwise
 * display === canvas and nothing is copied.
 */
import type { AspectName, Color, Off, StageOptions, Vec2 } from '../api';
import { ORDER, type PostProcessor, type StageInternal } from '../kernel';
import { clamp, even, isNum } from './util';

export interface StageHost {
  readonly bootAspect: AspectName;
  readonly realSetTimeout: (fn: () => void, ms: number) => number;
  addDraw(fn: (ctx: CanvasRenderingContext2D) => void, order: number): Off;
  postProcessor(): PostProcessor | null;
  onChange(kind: 'created' | 'resized'): void;
  requestRender(): void;
  parseColor(c: string): { a: number } | null;
  reportError(err: unknown): void;
  warn(key: string, msg: string): void;
}

const DESIGN: Record<AspectName, [number, number]> = {
  '16:9': [1920, 1080],
  '9:16': [1080, 1920],
  '1:1': [1080, 1080],
  '4:5': [1080, 1350],
  '21:9': [2520, 1080],
};

/** Viewport-fit buffers stay within this budget (≈ 2730×1536); forced render heights may go higher. */
const MAX_PIXELS = 4_200_000;
const MAX_DIM = 4096;
const MAX_FORCED_DIM = 8192;

function designSize(aspect: AspectName | number | string | undefined, warn: StageHost['warn']): [number, number] {
  if (typeof aspect === 'string') {
    if (aspect in DESIGN) return DESIGN[aspect as AspectName];
    const m = /^\s*(\d+(?:\.\d+)?)\s*[:/x]\s*(\d+(?:\.\d+)?)\s*$/.exec(aspect);
    if (m && Number(m[1]) > 0 && Number(m[2]) > 0) return sizeFor(Number(m[1]) / Number(m[2]));
    warn(`aspect:${aspect}`, `CV.stage: unknown aspect "${aspect}" — using 16:9`);
    return DESIGN['16:9'];
  }
  if (isNum(aspect) && aspect > 0) return sizeFor(aspect);
  if (aspect !== undefined) warn(`aspect:${String(aspect)}`, `CV.stage: aspect must be '16:9', '9:16', '1:1', '4:5', '21:9' or a number`);
  return DESIGN['16:9'];
}

function sizeFor(ratio: number): [number, number] {
  const r = clamp(ratio, 0.2, 5);
  return r >= 1 ? [Math.round(1080 * r), 1080] : [1080, Math.round(1080 / r)];
}

function styleCanvas(c: HTMLCanvasElement, cls: string): void {
  c.className = cls;
  const s = c.style;
  s.position = 'absolute';
  s.display = 'block';
  s.margin = '0';
  s.padding = '0';
  s.border = '0';
  s.outline = 'none';
}

export class StageImpl implements StageInternal {
  readonly canvas: HTMLCanvasElement;
  readonly ctx: CanvasRenderingContext2D;
  readonly root: HTMLElement;
  private displayCanvas: HTMLCanvasElement | null = null;
  private displayContext: CanvasRenderingContext2D | null = null;
  private w = 1920;
  private h = 1080;
  private bw = 2;
  private bh = 2;
  private sx = 1;
  private sy = 1;
  private _autoClear = true;
  private bg: Color = '#000';
  private bgCache: { key: string; opaque: boolean; visible: boolean } = { key: '', opaque: true, visible: true };
  private fit: 'contain' | 'cover' = 'contain';
  private maxPixelRatio = 2;
  private smoothing = true;
  private renderHeight: number | null;
  private dirty = true;
  private ready = false;
  private cssKey = '';
  private list: { source: HTMLCanvasElement; order: number; alpha: number }[] = [];

  constructor(
    private host: StageHost,
    opts: StageOptions | undefined,
    renderHeight: number | null,
  ) {
    this.renderHeight = renderHeight;
    this.root = document.createElement('div');
    this.root.className = 'cv-root';
    const rs = this.root.style;
    rs.cssText =
      'position:fixed;top:0;left:0;right:0;bottom:0;inset:0;background:#000;overflow:hidden;z-index:0;' +
      'touch-action:none;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;-webkit-tap-highlight-color:transparent;';
    this.canvas = document.createElement('canvas');
    styleCanvas(this.canvas, 'cv-stage');
    this.root.appendChild(this.canvas);
    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('CodeVid: 2D canvas is not available');
    this.ctx = ctx;
    this.attach();
    this.applyOptions(opts ?? {}, true);
    this.layout();
    host.addDraw(() => {
      if (this._autoClear) this.clearBuffer(this.ctx);
    }, ORDER.clear);
    this.watchViewport();
    this.ready = true;
    // A post-processor installed before the stage existed (e.g. CV.style.apply() before the first
    // CV.stage() / CV.onDraw) needs the display canvas too — not only autoClear:false.
    this.updateDisplay();
  }

  // ───────────── public Stage ─────────────

  get width(): number {
    return this.w;
  }
  get height(): number {
    return this.h;
  }
  get cx(): number {
    return this.w / 2;
  }
  get cy(): number {
    return this.h / 2;
  }
  get aspect(): number {
    return this.w / this.h;
  }
  get scale(): number {
    return this.sx;
  }
  get bufferWidth(): number {
    return this.bw;
  }
  get bufferHeight(): number {
    return this.bh;
  }
  get display(): HTMLCanvasElement {
    return this.displayCanvas ?? this.canvas;
  }
  get displayCtx(): CanvasRenderingContext2D {
    return this.displayContext ?? this.ctx;
  }
  get composites(): ReadonlyArray<{ source: HTMLCanvasElement; order: number; alpha: number }> {
    return this.list;
  }

  get background(): Color {
    return this.bg;
  }
  set background(c: Color) {
    if (c === undefined || c === null) return;
    this.bg = c;
    this.host.requestRender();
  }

  get autoClear(): boolean {
    return this._autoClear;
  }
  set autoClear(v: boolean) {
    this._autoClear = v !== false;
    this.updateDisplay();
  }

  toStage(clientX: number, clientY: number): Vec2 {
    const r = this.display.getBoundingClientRect();
    if (!r.width || !r.height) return { x: 0, y: 0 };
    return { x: ((clientX - r.left) / r.width) * this.w, y: ((clientY - r.top) / r.height) * this.h };
  }

  clear(color?: Color): void {
    const ctx = this.ctx;
    ctx.save();
    try {
      if (color === undefined) {
        this.clearBuffer(ctx);
        return;
      }
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
      const p = typeof color === 'string' ? this.host.parseColor(color) : null;
      if (p && p.a <= 0) ctx.clearRect(0, 0, this.bw, this.bh);
      else {
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, this.bw, this.bh);
      }
    } finally {
      ctx.restore();
    }
  }

  resetTransform(): void {
    this.ctx.setTransform(this.sx, 0, 0, this.sy, 0, 0);
  }

  composite(source: HTMLCanvasElement, opts?: { order?: number; alpha?: number }): Off {
    const ok = source && typeof (source as HTMLCanvasElement).getContext === 'function';
    if (!ok) {
      this.host.warn('composite-src', 'stage.composite(source): source must be a <canvas> element');
      return () => {};
    }
    const entry = {
      source,
      order: isNum(opts?.order) ? (opts!.order as number) : ORDER.composite,
      alpha: isNum(opts?.alpha) ? clamp(opts!.alpha as number, 0, 1) : 1,
    };
    const next = this.list.filter((e) => e.source !== source);
    next.push(entry);
    next.sort((a, b) => a.order - b.order);
    this.list = next;
    const off = this.host.addDraw((ctx) => {
      const s = entry.source;
      if (!s.width || !s.height || entry.alpha <= 0) return;
      if (entry.alpha < 1) ctx.globalAlpha = entry.alpha;
      ctx.drawImage(s, 0, 0, this.w, this.h);
    }, entry.order);
    let done = false;
    return () => {
      if (done) return;
      done = true;
      off();
      this.list = this.list.filter((e) => e !== entry);
    };
  }

  output(): HTMLCanvasElement {
    return this.display;
  }

  resize(): void {
    this.dirty = true;
    this.layout();
  }

  // ───────────── StageInternal ─────────────

  applyBaseTransform(ctx: CanvasRenderingContext2D): void {
    ctx.setTransform(this.sx, 0, 0, this.sy, 0, 0);
  }

  setRenderHeight(px: number | null): void {
    const v = px === null || px === undefined ? null : isNum(px) && px >= 2 ? Math.min(MAX_FORCED_DIM, px) : null;
    if (v === this.renderHeight) return;
    this.renderHeight = v;
    this.dirty = true;
    this.layout();
  }

  createBuffer(): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
    const canvas = document.createElement('canvas');
    canvas.width = this.bw;
    canvas.height = this.bh;
    const ctx = canvas.getContext('2d')!;
    this.applyBaseTransform(ctx);
    ctx.imageSmoothingEnabled = this.smoothing;
    return { canvas, ctx };
  }

  // ───────────── kernel side ─────────────

  configure(opts: StageOptions): void {
    this.applyOptions(opts, false);
    this.dirty = true;
    this.layout();
    this.host.requestRender();
  }

  /** Start of a rendered frame: pending layout, leaked save() states, clean ctx. */
  beginFrame(): void {
    if (this.dirty) this.layout();
    // Restore states leaked by unbalanced save() calls last frame (cheap no-ops on an empty stack).
    for (let i = 0; i < 16; i++) this.ctx.restore();
    if (this.displayContext) for (let i = 0; i < 16; i++) this.displayContext.restore();
    this.resetCtx(this.ctx);
  }

  /** Kernel reset between phase handlers. */
  readonly resetCtx = (ctx: CanvasRenderingContext2D): void => {
    ctx.setTransform(this.sx, 0, 0, this.sy, 0, 0);
    if (ctx.globalAlpha !== 1) ctx.globalAlpha = 1;
    if (ctx.globalCompositeOperation !== 'source-over') ctx.globalCompositeOperation = 'source-over';
    if (ctx.shadowBlur !== 0) ctx.shadowBlur = 0;
    if (ctx.shadowOffsetX !== 0) ctx.shadowOffsetX = 0;
    if (ctx.shadowOffsetY !== 0) ctx.shadowOffsetY = 0;
    const f = (ctx as { filter?: string }).filter;
    if (f !== undefined && f !== 'none') (ctx as { filter: string }).filter = 'none';
    if (ctx.imageSmoothingEnabled !== this.smoothing) ctx.imageSmoothingEnabled = this.smoothing;
  };

  /** Pipeline step 7: post-processor (or plain copy) onto the display canvas. */
  present(t: number, dt: number): void {
    const dctx = this.displayContext;
    if (!dctx) return;
    let src: CanvasImageSource = this.canvas;
    const pp = this.host.postProcessor();
    if (pp) {
      try {
        const out = pp(this.canvas, t, dt);
        if (out) src = out;
      } catch (err) {
        this.host.reportError(err);
      }
    }
    dctx.setTransform(1, 0, 0, 1, 0, 0);
    dctx.globalAlpha = 1;
    dctx.globalCompositeOperation = 'copy';
    try {
      dctx.drawImage(src, 0, 0, this.bw, this.bh);
    } catch (err) {
      this.host.reportError(err);
    }
    dctx.globalCompositeOperation = 'source-over';
  }

  /** Re-evaluate whether a separate display canvas is needed (post-processor / autoClear). */
  updateDisplay(): void {
    const need = !!this.host.postProcessor() || !this._autoClear;
    if (need && !this.displayCanvas) {
      const d = document.createElement('canvas');
      styleCanvas(d, 'cv-display');
      d.width = this.bw;
      d.height = this.bh;
      this.root.appendChild(d);
      this.displayCanvas = d;
      this.displayContext = d.getContext('2d');
      this.canvas.style.visibility = 'hidden';
      this.cssKey = '';
      this.dirty = true;
    } else if (!need && this.displayCanvas) {
      this.displayCanvas.remove();
      this.displayCanvas = null;
      this.displayContext = null;
      this.canvas.style.visibility = '';
    }
    this.host.requestRender();
  }

  private clearBuffer(ctx: CanvasRenderingContext2D): void {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const bg = this.bg;
    let info = this.bgCache;
    const key = typeof bg === 'string' ? bg : '';
    if (key !== info.key || typeof bg !== 'string') {
      const p = typeof bg === 'string' ? this.host.parseColor(bg) : null;
      info = { key, opaque: typeof bg !== 'string' || (!!p && p.a >= 1), visible: typeof bg !== 'string' || (!!p && p.a > 0) };
      this.bgCache = info;
    }
    if (!info.opaque) ctx.clearRect(0, 0, this.bw, this.bh);
    if (info.visible) {
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = bg as string;
      ctx.fillRect(0, 0, this.bw, this.bh);
    }
    ctx.setTransform(this.sx, 0, 0, this.sy, 0, 0);
  }

  private applyOptions(o: StageOptions, initial: boolean): void {
    if (!o || typeof o !== 'object') return;
    const sizeGiven = o.aspect !== undefined || o.width !== undefined || o.height !== undefined;
    if (initial || sizeGiven) {
      let [w, h] = designSize(o.aspect ?? (initial ? this.host.bootAspect : this.w / this.h), this.host.warn);
      const ow = isNum(o.width) && o.width > 0 ? o.width : undefined;
      const oh = isNum(o.height) && o.height > 0 ? o.height : undefined;
      if (ow && oh) [w, h] = [ow, oh];
      else if (ow) [w, h] = [ow, Math.round((ow * h) / w)];
      else if (oh) [w, h] = [Math.round((oh * w) / h), oh];
      this.w = w;
      this.h = h;
    }
    if (o.background !== undefined) this.bg = o.background;
    if (o.autoClear !== undefined) this._autoClear = o.autoClear !== false;
    if (isNum(o.maxPixelRatio)) this.maxPixelRatio = clamp(o.maxPixelRatio, 0.5, 4);
    if (o.fit === 'contain' || o.fit === 'cover') this.fit = o.fit;
    if (o.smoothing !== undefined) {
      this.smoothing = o.smoothing !== false;
      const r = this.smoothing ? '' : 'pixelated';
      this.canvas.style.imageRendering = r;
      if (this.displayCanvas) this.displayCanvas.style.imageRendering = r;
    }
    if (!initial) this.updateDisplay();
  }

  private attach(): void {
    const put = () => {
      const body = document.body;
      if (body) body.insertBefore(this.root, body.firstChild);
      else document.documentElement.appendChild(this.root);
    };
    put();
    if (!document.body) {
      document.addEventListener('DOMContentLoaded', () => {
        put();
        this.resize();
      }, { once: true });
    }
  }

  private watchViewport(): void {
    const mark = () => {
      this.dirty = true;
      this.host.requestRender();
    };
    if (typeof ResizeObserver === 'function') {
      try {
        new ResizeObserver(mark).observe(this.root);
      } catch {
        /* ignore */
      }
    }
    window.addEventListener('resize', mark);
    window.visualViewport?.addEventListener('resize', mark);
    window.addEventListener('orientationchange', () => {
      mark();
      // iOS reports the new size late.
      this.host.realSetTimeout(mark, 300);
    });
  }

  /** Fit the canvas into the viewport and size the buffer. */
  private layout(): void {
    this.dirty = false;
    const vw = this.root.clientWidth || window.innerWidth || 0;
    const vh = this.root.clientHeight || window.innerHeight || 0;
    const w = this.w;
    const h = this.h;
    let cssW: number;
    let cssH: number;
    let left = 0;
    let top = 0;
    if (vw < 2 || vh < 2) {
      cssH = 540;
      cssW = (540 * w) / h;
    } else {
      const s = this.fit === 'cover' ? Math.max(vw / w, vh / h) : Math.min(vw / w, vh / h);
      cssW = w * s;
      cssH = h * s;
      left = (vw - cssW) / 2;
      top = (vh - cssH) / 2;
    }
    const key = `${left.toFixed(2)},${top.toFixed(2)},${cssW.toFixed(2)},${cssH.toFixed(2)}`;
    let changed = false;
    if (key !== this.cssKey) {
      this.cssKey = key;
      for (const c of [this.canvas, this.displayCanvas]) {
        if (!c) continue;
        c.style.left = `${left}px`;
        c.style.top = `${top}px`;
        c.style.width = `${cssW}px`;
        c.style.height = `${cssH}px`;
      }
      changed = true;
    }
    let bw: number;
    let bh: number;
    if (this.renderHeight) {
      bh = even(this.renderHeight);
      bw = even((bh * w) / h);
      if (bw > MAX_FORCED_DIM) {
        bw = even(MAX_FORCED_DIM);
        bh = even((bw * h) / w);
      }
    } else {
      const dpr = Math.min(window.devicePixelRatio || 1, this.maxPixelRatio);
      bw = Math.max(2, Math.round(cssW * dpr));
      bh = Math.max(2, Math.round(cssH * dpr));
      const f = Math.min(1, Math.sqrt(MAX_PIXELS / (bw * bh)), MAX_DIM / Math.max(bw, bh));
      if (f < 1) {
        bw = Math.max(2, Math.round(bw * f));
        bh = Math.max(2, Math.round(bh * f));
      }
    }
    if (bw !== this.bw || bh !== this.bh) {
      this.resizeBuffers(bw, bh);
      changed = true;
    }
    this.sx = this.bw / w;
    this.sy = this.bh / h;
    this.applyBaseTransform(this.ctx);
    this.ctx.imageSmoothingEnabled = this.smoothing;
    if (this.displayContext) {
      this.applyBaseTransform(this.displayContext);
      this.displayContext.imageSmoothingEnabled = this.smoothing;
    }
    if (changed && this.ready) {
      this.host.onChange('resized');
      this.host.requestRender();
    }
  }

  private resizeBuffers(bw: number, bh: number): void {
    // Persistent pieces (autoClear off) keep their picture across resizes, scaled.
    let keep: HTMLCanvasElement | null = null;
    if (!this._autoClear && this.bw > 2 && this.bh > 2) {
      keep = document.createElement('canvas');
      keep.width = this.bw;
      keep.height = this.bh;
      keep.getContext('2d')?.drawImage(this.canvas, 0, 0);
    }
    this.bw = bw;
    this.bh = bh;
    this.canvas.width = bw;
    this.canvas.height = bh;
    if (this.displayCanvas) {
      this.displayCanvas.width = bw;
      this.displayCanvas.height = bh;
    }
    if (keep) {
      this.ctx.setTransform(1, 0, 0, 1, 0, 0);
      this.ctx.drawImage(keep, 0, 0, bw, bh);
    }
  }
}
