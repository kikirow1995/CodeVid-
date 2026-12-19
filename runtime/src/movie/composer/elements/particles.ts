/**
 * Particles element: a CV.particles emitter owned by the scene. It is created when the scene
 * becomes live (ambient presets arrive pre-populated), starts emitting at `in`, stops at `out`
 * and lets the remaining particles fade. Without the gfx particles module the element is skipped
 * with one warning.
 */
import type { Emitter, ParticlePreset } from '../../../api';
import { hashString } from '../../util/rng';
import { isObj, pick, toNum } from '../../util/validate';
import type { NElement } from '../spec';
import { MovieElement, adopt, type ElEnv } from './base';

export const PARTICLE_PRESETS: readonly ParticlePreset[] = [
  'fire', 'smoke', 'sparks', 'rain', 'snow', 'confetti', 'magic', 'dust', 'explosion', 'bubbles', 'stars', 'fireflies',
  'leaves', 'embers', 'steam', 'hearts', 'coins', 'warp', 'petals', 'glitter', 'debris', 'splash', 'trail',
];

const PRESET_ALIASES: Record<string, ParticlePreset> = {
  flame: 'fire', flames: 'fire', spark: 'sparks', raindrops: 'rain', snowfall: 'snow', snowflakes: 'snow', party: 'confetti',
  sparkle: 'glitter', sparkles: 'glitter', magicdust: 'magic', fairy: 'magic', boom: 'explosion', fireworks: 'explosion',
  blast: 'explosion', bubble: 'bubbles', star: 'stars', starfield: 'stars', firefly: 'fireflies', leaf: 'leaves',
  autumn: 'leaves', ember: 'embers', ash: 'embers', vapor: 'steam', mist: 'steam', heart: 'hearts', love: 'hearts',
  coin: 'coins', money: 'coins', hyperspace: 'warp', speed: 'warp', petal: 'petals', sakura: 'petals', blossom: 'petals',
  rubble: 'debris', water: 'splash',
};

/** Option keys accepted directly on the element as well as inside `options`. */
const FLAT_KEYS = ['rate', 'burst', 'max', 'life', 'speed', 'angle', 'spread', 'gravity', 'drag', 'size', 'colors', 'color', 'shape', 'area', 'turbulence', 'spin', 'sway', 'blend'];

type ParticlesFn = (preset: ParticlePreset, opts?: Record<string, unknown>) => Emitter;

export class ParticlesElement extends MovieElement {
  private em: Emitter | null = null;
  private emitting = false;
  private readonly preset: ParticlePreset;
  private readonly opts: Record<string, unknown>;
  private readonly positioned: boolean;
  private readonly scaled: boolean;

  constructor(n: NElement, env: ElEnv, autoIn: number) {
    super(n, env, { layer: 'fx', entrance: 'none', enterDur: 0, autoIn });
    const raw = n.raw;
    const { warn } = env;
    this.exitDur = 1.4;
    const p = pick(raw.preset ?? raw.effect ?? raw.kind, PARTICLE_PRESETS, PRESET_ALIASES);
    if (!p) warn(`particles-preset-${String(raw.preset)}`, `CV.movie: unknown particle preset "${String(raw.preset)}" — using "dust". Presets: ${PARTICLE_PRESETS.join(', ')}.`);
    this.preset = p || 'dust';
    const opts: Record<string, unknown> = isObj(raw.options) ? { ...raw.options } : {};
    for (const key of FLAT_KEYS) if (raw[key] !== undefined && opts[key] === undefined) opts[key] = raw[key];
    // Stable randomness per element, independent of creation order.
    if (opts.seed === undefined) opts.seed = (env.seed ^ hashString(`${env.sceneId}/${n.id}`)) % 100000;
    this.opts = opts;
    const animXY = n.animate.some((a) => a.keys.includes('x') || a.keys.includes('y'));
    const px = raw.x === undefined || raw.x === null ? undefined : this.coord(raw.x, 'x', NaN);
    const py = raw.y === undefined || raw.y === null ? undefined : this.coord(raw.y, 'y', NaN);
    const hasX = px !== undefined && Number.isFinite(px);
    const hasY = py !== undefined && Number.isFinite(py);
    this.positioned = hasX || hasY || animXY;
    this.scaled = toNum(raw.scale) !== undefined || n.animate.some((a) => a.keys.includes('scale'));
    this.prop('x', hasX ? (px as number) : env.th.W / 2);
    this.prop('y', hasY ? (py as number) : env.th.H / 2);
    const sc = toNum(raw.scale);
    this.prop('scale', sc !== undefined && sc > 0 ? sc : 1);
    if (typeof (env.k.cv as { particles?: unknown }).particles !== 'function') {
      warn('particles-missing', 'CV.movie: particles need the gfx particles module (CV.particles) — particle elements are skipped.');
      this.failed = true;
    }
    this.checkAnims();
  }

  private create(st: number): void {
    const fn = (this.env.k.cv as { particles?: ParticlesFn }).particles;
    if (!fn) return;
    const o: Record<string, unknown> = { ...this.opts, layer: this.layer };
    if (this.positioned) {
      o.x = this.num('x');
      o.y = this.num('y');
    }
    if (this.scaled) o.scale = this.num('scale');
    // Already running when the scene appears → let the emitter pre-populate (ambient presets).
    const running = st >= this.inT && this.inT <= 0.05;
    o.autoStart = running;
    try {
      this.em = adopt(this.env, fn(this.preset, o));
      this.emitting = running;
    } catch (err) {
      this.env.report(err);
      this.failed = true;
    }
  }

  update(dt: number, t: number, st: number): void {
    if (this.failed) return;
    if (st >= this.until) {
      this.release();
      return;
    }
    if (!this.em) this.create(st);
    const em = this.em;
    if (!em) return;
    const on = st >= this.inT && (this.outT === undefined || st < this.outT);
    if (on !== this.emitting) {
      this.emitting = on;
      try {
        if (on) em.start();
        else em.stop();
      } catch (err) {
        this.env.report(err);
      }
    }
    this.evalProps(st);
    if (this.positioned) {
      em.x = this.num('x');
      em.y = this.num('y');
    }
    if (this.scaled) em.scale = this.num('scale');
    const gfx = this.env.gfx;
    if (gfx) gfx.updateNode(em, dt, t);
  }

  protected draw(ctx: CanvasRenderingContext2D, t: number, _st: number, a: number): void {
    const em = this.em;
    const gfx = this.env.gfx;
    if (!em || !gfx) return;
    em.alpha = a;
    gfx.renderNode(ctx, em, t);
  }

  /** Drop the emitter (scene no longer live, or time jumped backwards). */
  release(): void {
    const em = this.em;
    this.em = null;
    this.emitting = false;
    if (em && !em.destroyed) {
      try {
        em.destroy();
      } catch {
        /* already gone */
      }
    }
  }

  reset(): void {
    this.release();
  }

  destroy(): void {
    this.release();
    super.destroy();
  }
}
