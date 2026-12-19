import type { NoiseApi } from '../../api';
import type { Gfx } from '../context';
import { naturalSize, type ImageResolver } from '../draw/image';
import { outBack } from '../util/ease';
import { parseList, type Rgba } from '../util/color';
import { TAU, clamp, num } from '../util/num';
import { mulberry32, noise1 } from '../util/rng';
import type { FullOptions, ScreenMode } from './presets';
import { SPRITE_INFO, SPRITE_SHAPES, spriteSet, type SpriteSet, type SpriteShape } from './sprites';

const DEG = Math.PI / 180;
const NOISE_FREQ = 1 / 260;

/** Low/high of a loose range value ([a,b], number) without allocating. */
function lo(v: unknown, def: number): number {
  if (typeof v === 'number') return Number.isFinite(v) ? v : def;
  if (Array.isArray(v)) return num(v[0], def);
  return def;
}
function hi(v: unknown, def: number): number {
  if (typeof v === 'number') return Number.isFinite(v) ? v : def;
  if (Array.isArray(v)) return num(v.length > 1 ? v[1] : v[0], def);
  return def;
}

export interface SystemEnv {
  gfx: Gfx;
  images: ImageResolver;
}

/** Placement + transform of the owning emitter for one step. */
export interface EmitterFrame {
  x: number;
  y: number;
  prevX: number;
  prevY: number;
  rotation: number;
  scale: number;
  emitting: boolean;
}

/**
 * One particle system: structure-of-arrays pool (allocated lazily at `max`, released when idle),
 * seeded RNG, stable compaction (draw order never jumps), curl-noise turbulence and a single
 * drawImage per particle from a pre-tinted sprite table.
 */
export class ParticleSystem {
  o: FullOptions;
  n = 0;
  private cap = 0;
  private px = new Float32Array(0);
  private py = new Float32Array(0);
  private vx = new Float32Array(0);
  private vy = new Float32Array(0);
  private age = new Float32Array(0);
  private life = new Float32Array(0);
  private s0 = new Float32Array(0);
  private s1 = new Float32Array(0);
  private rot = new Float32Array(0);
  private spin = new Float32Array(0);
  private ph = new Float32Array(0);
  private dep = new Float32Array(0);
  private col = new Uint16Array(0);

  private readonly rng: () => number;
  private readonly zSeed: number;
  private acc = 0;
  private idleFor = 0;
  private burstAt = NaN;
  private burstCount = 0;

  private sprites: SpriteSet | null = null;
  private spriteShape: SpriteShape | '' = '';
  private spriteBy = '';
  private spriteColors: unknown[] = [];
  private parsedColors: Rgba[] = [];

  constructor(
    private readonly env: SystemEnv,
    opts: FullOptions,
    seed: number,
    readonly screen: ScreenMode,
  ) {
    this.o = opts;
    this.rng = mulberry32(seed);
    this.zSeed = (seed % 1000) * 0.37;
  }

  /** Grow (or shrink) the pool to options.max, keeping live particles. */
  private ensureCap(): void {
    const want = clamp(Math.round(num(this.o.max, 400)), 1, 6000);
    if (want === this.cap) return;
    const keep = Math.min(this.n, want);
    const grow = <T extends Float32Array | Uint16Array>(a: T, make: (n: number) => T): T => {
      const b = make(want);
      b.set(a.subarray(0, keep));
      return b;
    };
    const f = (k: number) => new Float32Array(k);
    this.px = grow(this.px, f);
    this.py = grow(this.py, f);
    this.vx = grow(this.vx, f);
    this.vy = grow(this.vy, f);
    this.age = grow(this.age, f);
    this.life = grow(this.life, f);
    this.s0 = grow(this.s0, f);
    this.s1 = grow(this.s1, f);
    this.rot = grow(this.rot, f);
    this.spin = grow(this.spin, f);
    this.ph = grow(this.ph, f);
    this.dep = grow(this.dep, f);
    this.col = grow(this.col, (k) => new Uint16Array(k));
    this.cap = want;
    this.n = keep;
  }

  private release(): void {
    if (!this.cap) return;
    const z = new Float32Array(0);
    this.px = this.py = this.vx = this.vy = this.age = this.life = this.s0 = this.s1 = this.rot = this.spin = this.ph = this.dep = z;
    this.col = new Uint16Array(0);
    this.cap = 0;
    this.n = 0;
  }

  get pendingBurst(): boolean {
    return this.burstCount > 0;
  }

  /** Queue a burst (after this system's delay) or spawn it now. */
  burst(count: number, t: number, f: EmitterFrame): void {
    const c = Math.max(0, Math.floor(num(count, 0)));
    if (!c) return;
    const delay = Math.max(0, num(this.o.delay, 0));
    if (delay > 0) {
      this.burstAt = t + delay;
      this.burstCount += c;
      return;
    }
    for (let i = 0; i < c; i++) this.spawn(f.x, f.y, 0, f);
  }

  private screenPos(f: EmitterFrame, out: { x: number; y: number }): void {
    const st = this.env.gfx.k.currentStage;
    const W = st ? st.width : 1920;
    const H = st ? st.height : 1080;
    const r = this.rng;
    const o = this.o;
    const big = Math.max(hi(o.size, 10), lo(o.size, 10)) * f.scale * 2 + 20;
    const a = num(o.angle, 90) * DEG;
    switch (this.screen) {
      case 'top': {
        const sa = Math.sin(a);
        const drift = sa > 0.05 ? (H * Math.cos(a)) / sa : 0;
        const sway = num(o.sway, 0) * 2;
        const x0 = Math.min(0, -drift) - W * 0.05 - sway;
        const x1 = W + Math.max(0, -drift) + W * 0.05 + sway;
        out.x = x0 + (x1 - x0) * r();
        out.y = -big - r() * 40;
        return;
      }
      case 'bottom': {
        const sa = -Math.sin(a);
        const drift = sa > 0.05 ? (H * Math.cos(a)) / sa : 0;
        const x0 = Math.min(0, -drift) - W * 0.04;
        const x1 = W + Math.max(0, -drift) + W * 0.04;
        out.x = x0 + (x1 - x0) * r();
        out.y = H + big + r() * 30;
        return;
      }
      case 'center': {
        const ang = r() * TAU;
        const d = Math.sqrt(r()) * num(o.area?.r, 40);
        out.x = W / 2 + Math.cos(ang) * d;
        out.y = H / 2 + Math.sin(ang) * d;
        return;
      }
      default: {
        // spawn anywhere, extended upstream by the steady drift so density stays uniform
        const life = (lo(o.life, 1) + hi(o.life, 1)) / 2;
        const spread = Math.min(360, Math.abs(num(o.spread, 0)));
        const dirK = spread >= 180 ? 0 : Math.cos((spread * DEG) / 2);
        const sp = ((lo(o.speed, 0) + hi(o.speed, 0)) / 2) * f.scale * dirK;
        const k = clamp(num(o.drag, 0), 0, 20);
        const g = o.gravity;
        const gx = (g && typeof g === 'object' ? num(g.x, 0) : 0) * f.scale;
        const gy = (g && typeof g === 'object' ? num(g.y, 0) : 0) * f.scale;
        let vx = Math.cos(a) * sp;
        let vy = Math.sin(a) * sp;
        if (k > 0) {
          vx = (vx + gx / k) / 2;
          vy = (vy + gy / k) / 2;
        } else {
          vx += gx * life * 0.5;
          vy += gy * life * 0.5;
        }
        const dx = clamp(vx * life, -W, W);
        const dy = clamp(vy * life, -H, H);
        const x0 = Math.min(0, -dx);
        const x1 = W + Math.max(0, -dx);
        const y0 = Math.min(0, -dy);
        const y1 = H + Math.max(0, -dy);
        out.x = x0 + (x1 - x0) * r();
        out.y = y0 + (y1 - y0) * r();
      }
    }
  }

  private readonly tmp = { x: 0, y: 0 };

  /** Spawn one particle at (x,y) (+ area offset), pre-aged by `preAge` seconds. */
  private spawn(x: number, y: number, preAge: number, f: EmitterFrame): void {
    if (this.n >= this.cap) {
      this.ensureCap();
      if (this.n >= this.cap) return;
    }
    const o = this.o;
    const r = this.rng;
    const i = this.n++;
    const sc = f.scale;
    if (this.screen) {
      this.screenPos(f, this.tmp);
      x = this.tmp.x;
      y = this.tmp.y;
    } else {
      const area = o.area;
      if (area && typeof area === 'object') {
        const ar = num(area.r, 0);
        if (ar > 0) {
          const a = r() * TAU;
          const d = Math.sqrt(r()) * ar * sc;
          x += Math.cos(a) * d;
          y += Math.sin(a) * d;
        } else {
          x += (r() - 0.5) * num(area.w, 0) * sc;
          y += (r() - 0.5) * num(area.h, 0) * sc;
        }
      }
    }
    const depth = clamp(num(o.depth, 0), 0, 0.95);
    const dep = depth > 0 ? 1 - depth * r() : 1;
    const spread = num(o.spread, 0);
    const ang = (num(o.angle, -90) + (r() - 0.5) * spread) * DEG + f.rotation;
    const sp = (lo(o.speed, 100) + (hi(o.speed, 100) - lo(o.speed, 100)) * r()) * sc * dep;
    const sv = clamp(num(o.sizeVar, 0), 0, 0.95);
    const sizeK = (1 + (r() * 2 - 1) * sv) * (0.35 + 0.65 * dep) * sc;
    const spinLo = lo(o.spin, 0);
    const spinHi = hi(o.spin, 0);
    const spinMax = Math.max(Math.abs(spinLo), Math.abs(spinHi));
    const vx = Math.cos(ang) * sp;
    const vy = Math.sin(ang) * sp;
    this.px[i] = x + vx * preAge;
    this.py[i] = y + vy * preAge;
    this.vx[i] = vx;
    this.vy[i] = vy;
    const l0 = Math.max(0.01, lo(o.life, 1));
    this.life[i] = l0 + (Math.max(l0, hi(o.life, l0)) - l0) * r();
    this.age[i] = Math.max(0, preAge);
    this.s0[i] = Math.max(0, lo(o.size, 10) * sizeK);
    this.s1[i] = Math.max(0, hi(o.size, 10) * sizeK);
    this.rot[i] = spinMax > 0 ? (r() - 0.5) * Math.min(TAU, spinMax * 2) : 0;
    this.spin[i] = spinLo + (spinHi - spinLo) * r();
    this.ph[i] = r();
    this.dep[i] = dep;
    const nc = Array.isArray(o.colors) ? o.colors.length : 1;
    this.col[i] = Math.floor(r() * Math.max(1, nc)) % 65535;
  }

  /** Advance the simulation by dt (emission, forces, ageing, culling). */
  step(dt: number, t: number, f: EmitterFrame, noise: NoiseApi | undefined): void {
    if (!(dt > 0)) return;
    const o = this.o;
    this.integrate(dt, t, f, noise);
    // continuous emission, interpolated along the emitter's path and pre-aged within the frame
    const rate = Math.max(0, num(o.rate, 0));
    if (f.emitting && rate > 0) {
      this.acc += rate * dt;
      let k = Math.floor(this.acc);
      this.acc -= k;
      if (k > 0) {
        this.ensureCap();
        k = Math.min(k, this.cap);
        for (let j = 0; j < k; j++) {
          const u = (j + 1) / k;
          this.spawn(f.prevX + (f.x - f.prevX) * u, f.prevY + (f.y - f.prevY) * u, (1 - u) * dt, f);
        }
      }
    }
    if (this.burstCount > 0 && t >= this.burstAt) {
      const c = this.burstCount;
      this.burstCount = 0;
      this.burstAt = NaN;
      for (let j = 0; j < c; j++) this.spawn(f.x, f.y, 0, f);
    }
    if (!this.n && !f.emitting && !this.burstCount) {
      this.idleFor += dt;
      if (this.idleFor > 2) this.release();
    } else this.idleFor = 0;
  }

  private integrate(dt: number, t: number, f: EmitterFrame, noise: NoiseApi | undefined): void {
    const n = this.n;
    if (!n) return;
    const o = this.o;
    const sc = f.scale;
    // drag = exponential damping rate per second (0.2 ≈ loses 18 %/s; 1 ≈ 63 %/s; never freezes)
    const drag = clamp(num(o.drag, 0), 0, 20);
    const dragF = drag > 0 ? Math.exp(-drag * dt) : 1;
    const accel = num(o.accel, 0);
    const accF = accel ? Math.exp(accel * dt) : 1;
    const g = o.gravity;
    const gx = (typeof g === 'object' && g ? num(g.x, 0) : 0) * sc;
    const gy = (typeof g === 'number' ? g : typeof g === 'object' && g ? num(g.y, 0) : 0) * sc;
    const turb = num(o.turbulence, 0) * sc;
    const sway = num(o.sway, 0) * sc;
    const swayF = 1.3;
    const z = t * 0.35 + this.zSeed;
    const simplex3 = noise && typeof noise.simplex3 === 'function' ? noise.simplex3 : null;
    const e = 0.35;
    // culling bounds for screen-filling effects
    let cull = false;
    let cx0 = 0;
    let cy0 = 0;
    let cx1 = 0;
    let cy1 = 0;
    if (this.screen) {
      const st = this.env.gfx.k.currentStage;
      const W = st ? st.width : 1920;
      const H = st ? st.height : 1080;
      const m = Math.max(hi(o.size, 10), lo(o.size, 10)) * sc * 3 + 200;
      cull = true;
      cx0 = -m - W;
      cx1 = W * 2 + m;
      cy0 = this.screen === 'top' || this.screen === 'fill' ? -m - H : -m;
      cy1 = this.screen === 'bottom' || this.screen === 'fill' ? H * 2 + m : H + m;
    }
    const { px, py, vx, vy, age, life, rot, spin, ph, dep } = this;
    let w = 0;
    for (let r = 0; r < n; r++) {
      const a = age[r] + dt;
      if (a >= life[r]) continue;
      let x = px[r];
      let y = py[r];
      const d = dep[r];
      const ux = (vx[r] + gx * d * dt) * dragF * accF;
      const uy = (vy[r] + gy * d * dt) * dragF * accF;
      let dx = ux * dt;
      let dy = uy * dt;
      if (turb) {
        const nx = x * NOISE_FREQ;
        const ny = y * NOISE_FREQ;
        let cxv: number;
        let cyv: number;
        if (simplex3) {
          cxv = (simplex3(nx, ny + e, z) - simplex3(nx, ny - e, z)) / (2 * e);
          cyv = -(simplex3(nx + e, ny, z) - simplex3(nx - e, ny, z)) / (2 * e);
        } else {
          cxv = noise1(ny * 3 + z, 11) * 1.4;
          cyv = noise1(nx * 3 - z, 23) * 1.4;
        }
        dx += cxv * turb * d * dt;
        dy += cyv * turb * d * dt;
      }
      if (sway) dx += Math.cos(a * swayF + ph[r] * TAU) * sway * swayF * d * dt;
      x += dx;
      y += dy;
      if (cull && (x < cx0 || x > cx1 || y < cy0 || y > cy1)) continue;
      if (w !== r) {
        this.s0[w] = this.s0[r];
        this.s1[w] = this.s1[r];
        life[w] = life[r];
        ph[w] = ph[r];
        dep[w] = d;
        spin[w] = spin[r];
        this.col[w] = this.col[r];
      }
      px[w] = x;
      py[w] = y;
      vx[w] = ux;
      vy[w] = uy;
      age[w] = a;
      rot[w] = rot[r] + spin[w] * dt;
      w++;
    }
    this.n = w;
  }

  private syncSprites(): SpriteSet | null {
    const o = this.o;
    let shape = o.shape as SpriteShape;
    if (!SPRITE_SHAPES.includes(shape)) {
      this.env.gfx.warn('particles:shape:' + String(shape), `unknown particle shape "${String(shape)}" — using 'circle'`);
      shape = 'circle';
      o.shape = 'circle';
    }
    const by = o.colorBy === 'particle' ? 'particle' : 'life';
    const cols = Array.isArray(o.colors) ? o.colors : typeof o.colors === 'string' ? [o.colors as unknown as string] : [];
    let same = this.sprites !== null && shape === this.spriteShape && by === this.spriteBy && cols.length === this.spriteColors.length;
    if (same) {
      for (let i = 0; i < cols.length; i++) {
        if (cols[i] !== this.spriteColors[i]) {
          same = false;
          break;
        }
      }
    }
    if (same) return this.sprites;
    this.parsedColors = parseList(cols, ['#ffffff']);
    this.sprites = shape === 'image' ? null : spriteSet(shape, this.parsedColors, by === 'particle');
    this.spriteShape = shape;
    this.spriteBy = by;
    this.spriteColors = cols.slice();
    return this.sprites;
  }

  draw(ctx: CanvasRenderingContext2D): void {
    const n = this.n;
    if (!n) return;
    const o = this.o;
    const set = this.syncSprites();
    let img: CanvasImageSource | undefined;
    let imgAspect = 1;
    if (o.shape === 'image') {
      img = this.env.images.resolve(o.image);
      if (!img) return;
      const nat = naturalSize(img);
      if (!(nat.w > 0 && nat.h > 0)) return;
      imgAspect = nat.h / nat.w;
    } else if (!set) return;
    const m = ctx.getTransform();
    const ma = m.a;
    const mb = m.b;
    const mc = m.c;
    const md = m.d;
    const me = m.e;
    const mf = m.f;
    const baseAlpha = ctx.globalAlpha;
    ctx.globalCompositeOperation = (typeof o.blend === 'string' && o.blend) || 'source-over';
    const a0 = lo(o.alpha, 1);
    const a1 = hi(o.alpha, a0);
    const fin = clamp(num(o.fadeIn, 0), 0, 1);
    const fout = clamp(num(o.fadeOut, 0), 0, 1);
    const tw = clamp(num(o.twinkle, 0), 0, 1);
    const twS = num(o.twinkleSpeed, 4);
    const flutter = clamp(num(o.flutter, 0), 0, 1);
    const stretch = Math.max(0, num(o.stretch, 0.03));
    const aspect = o.shape === 'image' ? imgAspect : num(o.aspect, 1) * (set ? 1 / set.aspect : 1);
    const popIn = !!o.popIn;
    const shape = o.shape as SpriteShape;
    const stretched = !!SPRITE_INFO[shape]?.stretched;
    const flipX = shape === 'coin';
    const steps = set ? set.steps : 1;
    const palette = set ? set.palette : false;
    const depthOn = num(o.depth, 0) > 0;
    const { px, py, vx, vy, age, life, s0, s1, rot, ph, dep, col } = this;
    let plain = false;
    for (let i = 0; i < n; i++) {
      const lt = age[i] / life[i];
      let alpha = a0 + (a1 - a0) * lt;
      if (fin > 0 && lt < fin) alpha *= lt / fin;
      if (fout > 0 && lt > 1 - fout) alpha *= (1 - lt) / fout;
      if (tw > 0) alpha *= 1 - tw * (0.5 + 0.5 * Math.sin((age[i] * twS + ph[i]) * TAU));
      if (depthOn) alpha *= 0.45 + 0.55 * dep[i];
      if (alpha <= 0.004) continue;
      let size = s0[i] + (s1[i] - s0[i]) * lt;
      if (popIn) size *= outBack(Math.min(1, lt / Math.max(0.08, fin || 0.15)));
      if (!(size > 0.05)) continue;
      ctx.globalAlpha = baseAlpha * (alpha > 1 ? 1 : alpha);
      let back = 0;
      let fl = 1;
      if (flutter > 0) {
        const c = Math.cos(age[i] * (3 + ph[i] * 6) + ph[i] * TAU);
        fl = 1 - flutter + flutter * Math.max(0.12, Math.abs(c));
        back = c < 0 ? 1 : 0;
      }
      let sprite: CanvasImageSource;
      if (img) sprite = img;
      else {
        const sprites = (set as SpriteSet).sprites;
        if (palette) sprite = sprites[((col[i] % (steps >> 1)) << 1) + back];
        else sprite = sprites[steps > 1 ? Math.min(steps - 1, Math.floor(lt * steps)) : 0];
      }
      const x = px[i];
      const y = py[i];
      if (stretched) {
        const sp = Math.hypot(vx[i], vy[i]);
        let cs = 1;
        let sn = 0;
        if (sp > 1e-3) {
          cs = vx[i] / sp;
          sn = vy[i] / sp;
        }
        const len = Math.max(size * 3, sp * stretch);
        ctx.setTransform(ma * cs + mc * sn, mb * cs + md * sn, mc * cs - ma * sn, md * cs - mb * sn, ma * x + mc * y + me, mb * x + md * y + mf);
        ctx.drawImage(sprite, -len * 0.92, -size / 2, len, size);
        plain = false;
        continue;
      }
      const r = rot[i];
      let w = size;
      let h = size * aspect;
      if (fl !== 1) {
        if (flipX) w *= fl;
        else h *= fl;
      }
      if (r === 0) {
        if (!plain) {
          ctx.setTransform(ma, mb, mc, md, me, mf);
          plain = true;
        }
        ctx.drawImage(sprite, x - w / 2, y - h / 2, w, h);
      } else {
        const cs = Math.cos(r);
        const sn = Math.sin(r);
        ctx.setTransform(ma * cs + mc * sn, mb * cs + md * sn, mc * cs - ma * sn, md * cs - mb * sn, ma * x + mc * y + me, mb * x + md * y + mf);
        ctx.drawImage(sprite, -w / 2, -h / 2, w, h);
        plain = false;
      }
    }
    ctx.setTransform(ma, mb, mc, md, me, mf);
    ctx.globalAlpha = baseAlpha;
  }

  clear(): void {
    this.n = 0;
    this.acc = 0;
    this.burstCount = 0;
    this.burstAt = NaN;
  }
}
