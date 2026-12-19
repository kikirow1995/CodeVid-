import type { FontsApi } from '../api';
import type { Gfx } from './context';
import { isGenericFamily, primaryFamily } from './draw/text-layout';

/**
 * CV.fonts: Google Fonts loading ('Family', 'Family:400,700', 'Family:400italic', or a raw css2
 * axis spec 'Family:wght@100..900') with a 4 s budget; failures resolve anyway and are reported
 * in k.fontsFailed. Text APIs call ensure() so a web font named in a style is fetched
 * automatically (held before start; awaited by frame-stepped renders afterwards).
 */

export const STACKS = Object.freeze({
  display: "'Inter', system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif",
  body: "'Inter', system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif",
  mono: "'JetBrains Mono', ui-monospace, 'SF Mono', Menlo, Consolas, 'Roboto Mono', monospace",
  handwritten: "'Caveat', 'Patrick Hand', 'Segoe Print', 'Chalkboard SE', 'Comic Sans MS', cursive",
  pixel: "'Press Start 2P', 'VT323', ui-monospace, Menlo, monospace",
  serif: "'Playfair Display', Georgia, 'Times New Roman', serif",
});

/** Families shipped with the default stacks: their auto-load failures are not reported. */
const STACK_FONTS = new Set(['inter', 'jetbrains mono', 'caveat', 'press start 2p', 'playfair display']);

/** Installed on phones/desktops (or not on Google Fonts): never fetched automatically. */
const SYSTEM = new Set([
  'arial', 'arial black', 'helvetica', 'helvetica neue', 'times', 'times new roman', 'georgia', 'courier',
  'courier new', 'verdana', 'tahoma', 'trebuchet ms', 'impact', 'comic sans ms', 'segoe ui', 'segoe print',
  'segoe ui emoji', 'sf pro', 'sf pro display', 'sf pro text', 'sf pro rounded', 'sf mono', 'new york', 'menlo',
  'monaco', 'consolas', 'lucida grande', 'lucida console', 'lucida sans unicode', 'gill sans', 'futura', 'avenir',
  'avenir next', 'optima', 'palatino', 'palatino linotype', 'baskerville', 'didot', 'american typewriter',
  'chalkboard', 'chalkboard se', 'marker felt', 'noteworthy', 'papyrus', 'copperplate', 'apple color emoji',
  'noto color emoji', 'apple sd gothic neo', 'hiragino sans', 'pingfang sc', 'microsoft yahei', 'simsun',
  'yu gothic', 'garamond', 'cambria', 'calibri', 'candara', 'franklin gothic medium', 'rockwell',
  'brush script mt', 'zapfino', 'snell roundhand', 'bradley hand', 'cochin', 'hoefler text', 'charter',
  'iowan old style', 'athelas', 'seravek', 'droid sans', 'droid serif', 'droid sans mono', 'system-ui',
]);

const BUDGET_MS = 4000;

interface FamilySpec {
  family: string;
  /** css2 axis spec after "family=Name:" (empty = default weight). */
  axis: string;
  weights: string[];
  italic: boolean;
}

function parseEntry(entry: string): FamilySpec | null {
  const raw = String(entry || '').trim();
  if (!raw) return null;
  const idx = raw.indexOf(':');
  const family = (idx >= 0 ? raw.slice(0, idx) : raw).trim().replace(/^["']|["']$/g, '').replace(/\+/g, ' ');
  if (!family || /[<>{};\\]/.test(family)) return null;
  const rest = idx >= 0 ? raw.slice(idx + 1).trim() : '';
  if (!rest) return { family, axis: '', weights: ['400'], italic: false };
  if (rest.includes('@')) {
    const weights = (/wght@([^&]*)/.exec(rest)?.[1] || '400').split(/[;,]/).map((w) => w.replace(/^[01],/, '').split('..')[0]);
    return { family, axis: rest, weights: weights.filter((w) => /^\d+$/.test(w)), italic: /ital/.test(rest) };
  }
  const normal = new Set<string>();
  const ital = new Set<string>();
  for (const tok of rest.split(/[,;]/)) {
    const t = tok.trim().toLowerCase();
    const m = /^(\d{3})?\s*(i|italic)?$/.exec(t);
    if (!m || (!m[1] && !m[2])) {
      if (t === 'bold') normal.add('700');
      else if (t === 'regular' || t === 'normal') normal.add('400');
      continue;
    }
    (m[2] ? ital : normal).add(m[1] || '400');
  }
  if (!normal.size && !ital.size) normal.add('400');
  const weights = [...new Set([...normal, ...ital])].sort();
  let axis: string;
  if (ital.size) {
    const tuples = [...[...normal].map((w) => `0,${w}`), ...[...ital].map((w) => `1,${w}`)].sort();
    axis = `ital,wght@${tuples.join(';')}`;
  } else {
    axis = `wght@${[...normal].sort().join(';')}`;
  }
  return { family, axis, weights, italic: ital.size > 0 };
}

function cssUrl(family: string, axis: string): string {
  const fam = encodeURIComponent(family).replace(/%20/g, '+');
  return `https://fonts.googleapis.com/css2?family=${fam}${axis ? ':' + axis : ''}&display=swap`;
}

/** Weight ranges ([min,max] pairs) of the @font-face rules registered for a family. */
function scanWeights(key: string): number[] {
  const out: number[] = [];
  try {
    const fonts = (document as Document & { fonts?: FontFaceSet }).fonts;
    if (!fonts || typeof fonts.forEach !== 'function') return out;
    fonts.forEach((face) => {
      if (face.family.replace(/["']/g, '').trim().toLowerCase() !== key) return;
      const parts = String(face.weight || '400')
        .trim()
        .split(/\s+/)
        .map((w) => (w === 'bold' ? 700 : w === 'normal' ? 400 : parseInt(w, 10)))
        .filter((w) => Number.isFinite(w));
      if (!parts.length) return;
      out.push(parts[0], parts.length > 1 ? parts[1] : parts[0]);
    });
  } catch {
    /* FontFaceSet iteration unsupported */
  }
  return out;
}

function titleCase(s: string): string {
  return s.replace(/\b([a-z])/g, (c) => c.toUpperCase());
}

export class Fonts implements FontsApi {
  readonly stacks = STACKS;
  private readonly links = new Map<string, Promise<boolean>>();
  /** family(lowercase) → weights already requested. */
  private readonly requested = new Map<string, Set<string>>();
  /** families the project loaded explicitly (their weights are the project's choice). */
  private readonly explicit = new Set<string>();
  private readonly failed = new Set<string>();

  /** family(lowercase) → available weight ranges [min,max,…] from loaded @font-face rules. */
  private readonly weightCache = new Map<string, number[]>();
  private weightEpoch = -1;

  constructor(private readonly gfx: Gfx) {}

  /**
   * The weight to request for `stack` when the caller only has a preference: `desired` if the
   * primary family offers it (or nothing is known yet), else the nearest available weight —
   * avoids faux-bold rendering of single-weight display fonts (Bebas Neue, Anton, Lobster…).
   */
  bestWeight(stack: string, desired: number): string {
    const name = primaryFamily(stack);
    if (!name || typeof document === 'undefined') return String(desired);
    const key = name.toLowerCase();
    if (this.weightEpoch !== this.gfx.fontEpoch) {
      this.weightCache.clear();
      this.weightEpoch = this.gfx.fontEpoch;
    }
    let ranges = this.weightCache.get(key);
    if (!ranges) {
      ranges = scanWeights(key);
      this.weightCache.set(key, ranges);
    }
    if (!ranges.length) return String(desired);
    let below = -1;
    let above = Infinity;
    for (let i = 0; i < ranges.length; i += 2) {
      const lo = ranges[i];
      const hi = ranges[i + 1];
      if (desired >= lo && desired <= hi) return String(desired);
      if (hi < desired && hi > below) below = hi;
      if (lo > desired && lo < above) above = lo;
    }
    return String(below >= 0 ? below : above);
  }

  load(families: string[]): Promise<void> {
    const list = Array.isArray(families) ? families : typeof families === 'string' ? [families] : [];
    if (!list.length) {
      this.gfx.warn('fonts:empty', "CV.fonts.load expects an array of family names, e.g. ['Bebas Neue', 'Inter:400,700']");
      return Promise.resolve();
    }
    const jobs: Promise<unknown>[] = [];
    for (const entry of list) {
      const spec = parseEntry(entry);
      if (!spec) {
        this.gfx.warn('fonts:bad:' + entry, `CV.fonts.load: ignoring invalid family "${entry}"`);
        continue;
      }
      this.explicit.add(spec.family.toLowerCase());
      jobs.push(this.loadFamily(spec, true));
    }
    return this.bounded(Promise.all(jobs), 'fonts');
  }

  /**
   * Make sure the primary family of a font stack is available (auto-fetch web fonts used by
   * text styles). Cheap when already requested.
   */
  ensure(stack: string, weight: string): void {
    const name = primaryFamily(stack);
    if (!name) return;
    const key = name.toLowerCase();
    if (isGenericFamily(key) || SYSTEM.has(key) || this.failed.has(key)) return;
    const w = /^\d{3}$/.test(weight) ? weight : '400';
    const have = this.requested.get(key);
    if (have && (have.has(w) || this.explicit.has(key))) return;
    const weights = key === 'inter' ? ['400', '500', '600', '700', '800', '900'] : w === '400' ? ['400'] : ['400', w];
    const spec: FamilySpec = { family: name, axis: `wght@${weights.join(';')}`, weights, italic: false };
    void this.bounded(this.loadFamily(spec, false), 'fonts');
  }

  private bounded(p: Promise<unknown>, label: string): Promise<void> {
    const out = Promise.race([
      p.then(
        () => undefined,
        () => undefined,
      ),
      new Promise<void>((resolve) => {
        this.gfx.k.real.setTimeout(() => resolve(), BUDGET_MS);
      }),
    ]);
    this.gfx.track(out, label);
    return out;
  }

  private async loadFamily(spec: FamilySpec, explicit: boolean): Promise<void> {
    const key = spec.family.toLowerCase();
    const set = this.requested.get(key) || new Set<string>();
    this.requested.set(key, set);
    spec.weights.forEach((w) => set.add(w));
    if (typeof document === 'undefined') return;
    let family = spec.family;
    let ok = await this.link(cssUrl(family, spec.axis));
    if (!ok && spec.axis) ok = await this.link(cssUrl(family, ''));
    if (!ok && titleCase(family) !== family) {
      family = titleCase(family);
      ok = await this.link(cssUrl(family, ''));
    }
    if (ok) ok = await this.faces(family, spec.weights.length ? spec.weights : ['400'], spec.italic);
    if (ok) {
      this.gfx.fontEpoch++;
      return;
    }
    this.failed.add(key);
    if (explicit || !STACK_FONTS.has(key)) {
      if (!this.gfx.k.fontsFailed.includes(spec.family)) this.gfx.k.fontsFailed.push(spec.family);
      this.gfx.warn('font:' + key, `font "${spec.family}" could not be loaded (offline or not a Google Font) — using fallbacks`);
    }
  }

  /** Insert the stylesheet once; resolves true on load, false on error/timeout. */
  private link(url: string): Promise<boolean> {
    let p = this.links.get(url);
    if (p) return p;
    p = new Promise<boolean>((resolve) => {
      let done = false;
      const finish = (v: boolean) => {
        if (done) return;
        done = true;
        resolve(v);
      };
      try {
        const el = document.createElement('link');
        el.rel = 'stylesheet';
        el.href = url;
        el.onload = () => finish(true);
        el.onerror = () => finish(false);
        (document.head || document.documentElement).appendChild(el);
      } catch {
        finish(false);
        return;
      }
      this.gfx.k.real.setTimeout(() => finish(false), BUDGET_MS);
    });
    this.links.set(url, p);
    return p;
  }

  /** Load the faces; true when at least one matching face actually loaded. */
  private async faces(family: string, weights: string[], italic: boolean): Promise<boolean> {
    const fonts = (document as Document & { fonts?: FontFaceSet }).fonts;
    if (!fonts || typeof fonts.load !== 'function') return true;
    const q = family.replace(/"/g, '');
    const jobs: Promise<FontFace[]>[] = [];
    for (const w of weights) {
      jobs.push(fonts.load(`${w} 32px "${q}"`).catch(() => [] as FontFace[]));
      if (italic) jobs.push(fonts.load(`italic ${w} 32px "${q}"`).catch(() => [] as FontFace[]));
    }
    try {
      const results = await Promise.all(jobs);
      return results.some((r) => Array.isArray(r) && r.length > 0);
    } catch {
      return false;
    }
  }
}
