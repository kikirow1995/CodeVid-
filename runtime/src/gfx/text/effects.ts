import type { TextEffect } from '../../api';
import { isJoined } from '../draw/text-direction';
import { inCubic, inOutSine, inQuad, outBack, outBounce, outCubic, outElastic, outExpo, outQuart } from '../util/ease';
import { clamp01 } from '../util/num';
import { hash3 } from '../util/rng';

/**
 * Per-glyph kinetic text effects. Each effect maps a unit's progress p∈[0,1] (0 = not yet
 * visible, 1 = at rest) to an offset/scale/rotation/alpha plus a few render flags. Everything
 * is a pure function of clock time, so seeking and frame-stepped renders are exact.
 */

export const TEXT_EFFECTS: readonly TextEffect[] = Object.freeze([
  'none', 'fade', 'pop', 'slideUp', 'slideDown', 'slideLeft', 'slideRight', 'typewriter',
  'wave', 'glitch', 'blurIn', 'scaleIn', 'neon', 'bounce', 'rotateIn', 'scramble',
  'highlight', 'flicker', 'drop', 'elastic',
] as TextEffect[]);

const EFFECT_SET = new Set<string>(TEXT_EFFECTS);

export function isEffect(v: unknown): v is TextEffect {
  return typeof v === 'string' && EFFECT_SET.has(v);
}

/** Mutable per-glyph state (one instance reused for every glyph). */
export interface GlyphFx {
  dx: number;
  dy: number;
  sx: number;
  sy: number;
  rot: number;
  alpha: number;
  /** Gaussian-ish blur radius in design units (0 = sharp). */
  blur: number;
  /** RGB-split distance in design units (glitch). */
  ghost: number;
  /** Horizontal slice offset (glitch); slice line at `sliceAt` (0 top … 1 baseline). */
  slice: number;
  sliceAt: number;
  /** Draw as an unlit neon tube (dim, no glow). */
  dim: boolean;
  /** Show a random character instead of the real one. */
  scramble: boolean;
  /** Needs the line mask (masked slide reveals). */
  clip: boolean;
}

export function resetFx(o: GlyphFx): void {
  o.dx = 0;
  o.dy = 0;
  o.sx = 1;
  o.sy = 1;
  o.rot = 0;
  o.alpha = 1;
  o.blur = 0;
  o.ghost = 0;
  o.slice = 0;
  o.sliceAt = 0.5;
  o.dim = false;
  o.scramble = false;
  o.clip = false;
}

export function makeFx(): GlyphFx {
  const o = {} as GlyphFx;
  resetFx(o);
  return o;
}

/** Inputs shared by all glyphs of a text for one frame. */
export interface FxEnv {
  /** Font size (design units). */
  size: number;
  /** Line advance (design units). */
  advance: number;
  /** Clock time (for flicker/glitch buckets). */
  t: number;
  seed: number;
}

/** Effects whose look persists after the entrance (handled by the renderer). */
export function isLookEffect(e: TextEffect): boolean {
  return e === 'neon' || e === 'highlight' || e === 'typewriter';
}

/** Glyph index salt so different glyphs flicker independently. */
function rnd(env: FxEnv, gi: number, bucket: number, k: number): number {
  return hash3(env.seed + k * 7717, gi, bucket);
}

/**
 * Entrance state at progress p (p=1 → identity). Exits without a dedicated motion play this
 * backwards (p = 1 - exitProgress).
 */
export function entrance(effect: TextEffect, p: number, gi: number, env: FxEnv, o: GlyphFx): void {
  if (p >= 1) return;
  const S = env.size;
  const A = env.advance;
  if (p <= 0) {
    o.alpha = 0;
    return;
  }
  switch (effect) {
    case 'none':
      return;
    case 'fade':
      o.alpha = p * p * (3 - 2 * p);
      return;
    case 'pop': {
      const e = Math.max(0, outBack(p, 2.6));
      o.sx = o.sy = e;
      o.alpha = clamp01(p * 4);
      return;
    }
    case 'slideUp':
    case 'slideDown': {
      const e = outQuart(p);
      o.dy = (effect === 'slideUp' ? 1 : -1) * (1 - e) * A * 1.05;
      o.alpha = clamp01(p * 2.5);
      o.clip = true;
      return;
    }
    case 'slideLeft':
    case 'slideRight': {
      const e = outCubic(p);
      o.dx = (effect === 'slideLeft' ? 1 : -1) * (1 - e) * S * 1.6;
      o.alpha = clamp01(p * 1.8);
      return;
    }
    case 'typewriter':
      // instant per unit (the renderer adds the caret)
      return;
    case 'wave': {
      const e = outBack(p, 3.2);
      o.dy = (1 - e) * S * 0.55;
      o.sy = 1 + 0.22 * Math.sin(Math.PI * p);
      o.sx = 1 - 0.08 * Math.sin(Math.PI * p);
      o.alpha = clamp01(p * 3);
      return;
    }
    case 'glitch': {
      const bucket = Math.floor(env.t * 20);
      const on = rnd(env, gi, bucket, 1) < 0.2 + 0.95 * p;
      if (!on) {
        o.alpha = 0;
        return;
      }
      const k = 1 - p;
      o.dx = (rnd(env, gi, bucket, 2) - 0.5) * S * 0.45 * k;
      o.dy = (rnd(env, gi, bucket, 3) - 0.5) * S * 0.08 * k;
      o.ghost = S * (0.03 + 0.09 * rnd(env, gi, bucket, 4)) * Math.min(1, k * 1.6);
      if (rnd(env, gi, bucket, 5) < 0.45 * k) {
        o.slice = (rnd(env, gi, bucket, 6) - 0.5) * S * 0.35 * k;
        o.sliceAt = 0.25 + 0.5 * rnd(env, gi, bucket, 7);
      }
      o.scramble = rnd(env, gi, bucket, 8) < 0.35 * k;
      return;
    }
    case 'blurIn': {
      const e = outCubic(p);
      o.blur = (1 - e) * S * 0.42;
      o.sx = o.sy = 1 + (1 - e) * 0.28;
      o.alpha = clamp01(p * 1.6);
      return;
    }
    case 'scaleIn': {
      const e = outExpo(p);
      o.sx = o.sy = 1 + (1 - e) * 1.7;
      o.alpha = clamp01(p * 2.2);
      return;
    }
    case 'neon': {
      // tubes stutter on: lit/unlit at 22 Hz with the lit share growing, stable from 85 %
      if (p > 0.85) return;
      const bucket = Math.floor(env.t * 22);
      const on = rnd(env, gi, bucket, 11) < p * 1.25 - 0.05;
      if (!on) o.dim = true;
      return;
    }
    case 'bounce': {
      o.dy = -(1 - outBounce(p)) * A * 1.4;
      o.alpha = clamp01(p * 6);
      return;
    }
    case 'rotateIn': {
      const e = outBack(p, 1.6);
      o.rot = (1 - e) * -1.25;
      o.sx = o.sy = 0.4 + 0.6 * Math.min(1.08, e);
      o.dy = (1 - e) * S * 0.25;
      o.alpha = clamp01(p * 2.5);
      return;
    }
    case 'scramble':
      o.scramble = true;
      o.alpha = clamp01(p * 3) * 0.85;
      return;
    case 'highlight':
      // revealed by the marker sweep (renderer)
      return;
    case 'flicker': {
      if (p > 0.9) return;
      const bucket = Math.floor(env.t * 30);
      const r = rnd(env, gi, bucket, 21);
      o.alpha = r < p * 1.2 - 0.05 ? 0.55 + 0.45 * rnd(env, gi, bucket, 22) : 0;
      return;
    }
    case 'drop': {
      const hit = 0.55;
      if (p < hit) {
        const f = p / hit;
        o.dy = -(1 - f * f) * A * 1.35;
        o.sy = 1 + 0.12 * f;
        o.sx = 1 - 0.06 * f;
      } else {
        const k = (p - hit) / (1 - hit);
        const decay = Math.exp(-k * 5);
        o.dy = -Math.abs(Math.sin(k * Math.PI * 2.2)) * S * 0.12 * decay;
        o.sy = 1 - 0.24 * decay * Math.cos(k * 9);
        o.sx = 1 + 0.16 * decay * Math.cos(k * 9);
      }
      o.alpha = clamp01(p * 5);
      return;
    }
    case 'elastic': {
      o.sx = outElastic(p);
      o.sy = outElastic(clamp01(p * 1.1 - 0.05));
      o.alpha = clamp01(p * 5);
      return;
    }
  }
}

/**
 * Exit motions that continue in the effect's direction (slides keep going, drop falls away).
 * Returns false for effects that exit by playing their entrance backwards.
 */
export function exitMotion(effect: TextEffect, q: number, gi: number, env: FxEnv, o: GlyphFx): boolean {
  const S = env.size;
  const A = env.advance;
  switch (effect) {
    case 'slideUp':
    case 'slideDown': {
      const e = inCubic(q);
      o.dy += (effect === 'slideUp' ? -1 : 1) * e * A * 1.05;
      o.alpha *= 1 - clamp01((q - 0.6) / 0.4);
      o.clip = true;
      return true;
    }
    case 'slideLeft':
    case 'slideRight': {
      const e = inCubic(q);
      o.dx += (effect === 'slideLeft' ? -1 : 1) * e * S * 1.6;
      o.alpha *= 1 - clamp01((q - 0.2) / 0.8);
      return true;
    }
    case 'drop': {
      const e = inQuad(q);
      o.dy += e * A * 2.4;
      o.rot += (hash3(env.seed, gi, 91) - 0.5) * 0.9 * e;
      o.alpha *= 1 - clamp01((q - 0.55) / 0.45);
      return true;
    }
    case 'fade':
      o.alpha *= 1 - inOutSine(q);
      return true;
    default:
      return false;
  }
}

/** Random replacement glyph for scramble/glitch, matching the case of the original. */
const UPPER = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789#%&*+=?@$';
const LOWER = 'abcdefghijklmnopqrstuvwxyz0123456789#%&*+=?@$';
export function scrambleChar(orig: string, gi: number, t: number, seed: number): string {
  if (orig === ' ' || orig.trim() === '' || isJoined(orig)) return orig;
  const set = orig.toLowerCase() === orig && orig.toUpperCase() !== orig ? LOWER : UPPER;
  const bucket = Math.floor(t * 18);
  return set[Math.floor(hash3(seed + 313, gi, bucket) * set.length) % set.length];
}
