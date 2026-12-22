/**
 * Start-up: CV.start callbacks (with their preloads) run in order after DOMContentLoaded; 'started'
 * waits for them plus every hold (asset decodes, fonts, page load), bounded by an 8 s total cap
 * so a stuck promise can never keep the piece from showing.
 */
import type { CoreKernel } from './kernel-impl';
import { isNum } from './util';

const START_CAP_MS = 8000;
const PAGE_LOAD_CAP_MS = 3000;
const FONTS_CAP_MS = 4000;
const URLISH = /^(data:|blob:|https?:)/i;
const FILE_EXT = /\.[a-z0-9]{2,5}$/i;

interface Hold {
  label: string;
  done: boolean;
  promise: Promise<unknown>;
}

interface StartFn {
  fn: () => void | Promise<void>;
  preload: string[];
}

export class StartSequence {
  private holds: Hold[] = [];
  private queue: StartFn[] = [];
  private running = false;
  /** The start callbacks queue has been drained (later CV.start calls run immediately). */
  private drained = false;
  private done = false;

  constructor(private k: CoreKernel) {}

  /** The wait is over: nothing can delay the first frame any more. */
  get finished(): boolean {
    return this.done;
  }

  hold(p: Promise<unknown>, label: string): void {
    if (this.done || !p || typeof (p as Promise<unknown>).then !== 'function') return;
    const h: Hold = { label: String(label || 'hold'), done: false, promise: p };
    const settle = () => {
      h.done = true;
    };
    p.then(settle, settle);
    this.holds.push(h);
  }

  /** CV.start(fn, preload?) */
  register(fn: () => void | Promise<void>, preload?: string[]): void {
    const k = this.k;
    if (typeof fn !== 'function') {
      k.warn('start-fn', 'CV.start(fn, preload?): fn must be a function');
      return;
    }
    const list = Array.isArray(preload) ? preload.filter((n): n is string => typeof n === 'string' && !!n.trim()) : [];
    if (preload !== undefined && !Array.isArray(preload)) k.warn('start-preload', 'CV.start(fn, preload): preload must be an array of asset names / font families');
    const entry = { fn, preload: list };
    if (this.drained) {
      // Late call (after start-up): run right away, nothing to hold any more.
      void this.runOne(entry);
      return;
    }
    this.queue.push(entry);
  }

  /** Called once at DOMContentLoaded: callbacks, holds, then the first frame (kernel). */
  async run(): Promise<void> {
    if (this.running) return;
    this.running = true;
    const k = this.k;
    const capEnd = k.real.now() + START_CAP_MS;
    this.hold(pageLoaded(k), 'page load');
    const fonts = (document as Document & { fonts?: FontFaceSet }).fonts;
    if (fonts && fonts.ready) this.hold(capped(k, fonts.ready, FONTS_CAP_MS), 'fonts');

    // CV.start callbacks, in order (each may register more, or hold more).
    const callbacks = (async () => {
      while (this.queue.length) await this.runOne(this.queue.shift()!);
      this.drained = true;
    })();
    this.hold(callbacks, 'CV.start');

    // Holds may be added while we wait (decodes started by start callbacks / the first draw).
    for (;;) {
      const pending = this.holds.filter((h) => !h.done);
      if (!pending.length) break;
      const left = capEnd - k.real.now();
      if (left <= 0) {
        const labels = [...new Set(pending.map((h) => h.label))].join(', ');
        const msg = `Start-up waited ${START_CAP_MS / 1000} s for: ${labels} — starting anyway`;
        k.log('warn', `[CodeVid] ${msg}`);
        k.diag.report(msg, 'timeout');
        break;
      }
      await Promise.race([Promise.all(pending.map((h) => h.promise.then(noop, noop))), sleep(k, left)]);
    }
    this.drained = true;
    this.holds = [];
    this.done = true;
    // Anything still queued (registered during the wait) runs now, without holding.
    while (this.queue.length) void this.runOne(this.queue.shift()!);
  }

  private async runOne(entry: StartFn): Promise<void> {
    const k = this.k;
    try {
      if (entry.preload.length) await this.preload(entry.preload);
      await entry.fn();
    } catch (err) {
      k.reportError(err, 'start');
    }
  }

  /** Asset names load by kind; names without a file extension are treated as font families. */
  private async preload(names: string[]): Promise<void> {
    const k = this.k;
    const assetNames: string[] = [];
    const families: string[] = [];
    for (const n of names) {
      if (k.assets.find(n) || URLISH.test(n) || FILE_EXT.test(n.trim())) assetNames.push(n);
      else families.push(n);
    }
    const jobs: Promise<unknown>[] = [];
    if (assetNames.length) jobs.push(k.cv.load.all(assetNames));
    if (families.length) jobs.push(this.loadFonts(families));
    await Promise.all(jobs.map((j) => j.catch((err) => k.log('warn', `[CodeVid] CV.start preload: ${err instanceof Error ? err.message : String(err)}`))));
  }

  private loadFonts(families: string[]): Promise<unknown> {
    const k = this.k;
    const fontsApi = (k.cv as { fonts?: { load?: (f: string[]) => Promise<void> } }).fonts;
    if (fontsApi && typeof fontsApi.load === 'function') return capped(k, Promise.resolve(fontsApi.load(families)), FONTS_CAP_MS);
    const set = (document as Document & { fonts?: FontFaceSet }).fonts;
    if (!set || typeof set.load !== 'function') return Promise.resolve();
    const loads = families.map((f) => set.load(`16px "${f.split(':')[0].trim()}"`).catch(noop));
    return capped(k, Promise.all(loads), FONTS_CAP_MS);
  }
}

function noop(): void {}

function sleep(k: CoreKernel, ms: number): Promise<void> {
  return new Promise((r) => k.real.setTimeout(r, Math.max(0, ms)));
}

function capped<T>(k: CoreKernel, p: Promise<T>, ms: number): Promise<T | void> {
  return Promise.race([p.catch(noop), sleep(k, isNum(ms) ? ms : 0)]);
}

/** window 'load' (images, stylesheets and fonts referenced by the page), bounded. */
function pageLoaded(k: CoreKernel): Promise<void> {
  if (document.readyState === 'complete') return Promise.resolve();
  return new Promise<void>((resolve) => {
    const done = () => {
      window.removeEventListener('load', done);
      document.removeEventListener('readystatechange', check);
      resolve();
    };
    const check = () => {
      if (document.readyState === 'complete') done();
    };
    window.addEventListener('load', done);
    document.addEventListener('readystatechange', check);
    k.real.setTimeout(done, PAGE_LOAD_CAP_MS);
  });
}
