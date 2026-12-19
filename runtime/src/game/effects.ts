/**
 * Pooled game-feel particles (dust puffs, sparks, pops, confetti, skid marks) drawn in the world
 * layer above entities. Deterministic (seeded) and allocation-free once warm.
 */
import { Rand } from './util/rng';
import { parseColor } from './util/color';

export type BurstKind = 'pop' | 'dust' | 'spark' | 'confetti' | 'skid' | 'smoke' | 'ring';

export interface BurstOptions {
  color?: string | string[];
  count?: number;
  speed?: number;
  size?: number;
  kind?: BurstKind;
  /** Degrees; default: all directions. */
  angle?: number;
  spread?: number;
  life?: number;
  gravity?: number;
}

const MAX = 700;
const KIND_ID: Record<BurstKind, number> = { pop: 0, dust: 1, spark: 2, confetti: 3, skid: 4, smoke: 5, ring: 6 };
const CONFETTI = ['#ff5d73', '#ffd23f', '#4cc9f0', '#7bd389', '#b388ff', '#ff9f1c'];
const DUST_COLS = ['#e8e2d8'], SKID_COLS = ['#1b1b1b'], WHITE_COLS = ['#ffffff'];
/** Per kind: count, speed, size, life, gravity. */
const BURST_DEFAULTS: Record<BurstKind, readonly [number, number, number, number, number]> = {
  pop: [14, 340, 9, 0.55, 600],
  dust: [7, 120, 14, 0.45, -60],
  spark: [12, 520, 4, 0.3, 300],
  confetti: [40, 700, 10, 1.6, 900],
  skid: [1, 0, 7, 1.4, 0],
  smoke: [8, 90, 22, 0.9, -90],
  ring: [1, 0, 12, 0.35, 0],
};

export class Effects {
  private readonly x = new Float32Array(MAX);
  private readonly y = new Float32Array(MAX);
  private readonly vx = new Float32Array(MAX);
  private readonly vy = new Float32Array(MAX);
  private readonly life = new Float32Array(MAX);
  private readonly max = new Float32Array(MAX);
  private readonly size = new Float32Array(MAX);
  private readonly rot = new Float32Array(MAX);
  private readonly spin = new Float32Array(MAX);
  private readonly grav = new Float32Array(MAX);
  private readonly kind = new Uint8Array(MAX);
  private readonly col = new Uint16Array(MAX);
  private readonly colors: string[] = [];
  private readonly colorIdx = new Map<string, number>();
  private n = 0;
  private readonly rng: Rand;

  constructor(seed: unknown) {
    this.rng = new Rand(['fx', seed].join(':'));
  }

  get count(): number {
    return this.n;
  }

  private color(c: string): number {
    let i = this.colorIdx.get(c);
    if (i === undefined) {
      if (this.colors.length > 4000) {
        this.colors.length = 0;
        this.colorIdx.clear();
      }
      i = this.colors.length;
      this.colors.push(c);
      this.colorIdx.set(c, i);
    }
    return i;
  }

  clear(): void {
    this.n = 0;
  }

  burst(x: number, y: number, o: BurstOptions = {}): void {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    const kind = o.kind && o.kind in KIND_ID ? o.kind : 'pop';
    const d = BURST_DEFAULTS[kind];
    const count = Math.max(1, Math.min(200, Math.round(num(o.count, d[0]))));
    const speed = num(o.speed, d[1]);
    const size = num(o.size, d[2]);
    const life = num(o.life, d[3]);
    const g = num(o.gravity, d[4]);
    const palette = Array.isArray(o.color) ? o.color.filter((c) => parseColor(c)) : o.color && parseColor(o.color) ? [o.color] : null;
    const cols = palette && palette.length ? palette : kind === 'confetti' ? CONFETTI : kind === 'dust' || kind === 'smoke' ? DUST_COLS : kind === 'skid' ? SKID_COLS : WHITE_COLS;
    const hasAngle = typeof o.angle === 'number' && Number.isFinite(o.angle);
    const base = hasAngle ? ((o.angle as number) * Math.PI) / 180 : 0;
    const spread = hasAngle ? (num(o.spread, 60) * Math.PI) / 180 : Math.PI * 2;
    const r = this.rng;
    for (let i = 0; i < count; i++) {
      if (this.n >= MAX) this.removeAt(0);
      const k = this.n++;
      const a = base + (hasAngle ? (r.next() - 0.5) * spread : r.next() * spread);
      const sp = speed * (0.45 + r.next() * 0.75);
      this.x[k] = x + (kind === 'dust' ? (r.next() - 0.5) * size * 1.6 : 0);
      this.y[k] = y;
      this.vx[k] = Math.cos(a) * sp;
      this.vy[k] = Math.sin(a) * sp - (kind === 'confetti' ? speed * 0.5 : 0);
      this.max[k] = this.life[k] = life * (0.7 + r.next() * 0.6);
      this.size[k] = size * (0.7 + r.next() * 0.6);
      this.rot[k] = r.next() * Math.PI * 2;
      this.spin[k] = (r.next() - 0.5) * 14;
      this.grav[k] = g;
      this.kind[k] = KIND_ID[kind];
      this.col[k] = this.color(cols[Math.floor(r.next() * cols.length)]!);
    }
  }

  private removeAt(i: number): void {
    const last = --this.n;
    if (i === last) return;
    this.x[i] = this.x[last]!; this.y[i] = this.y[last]!; this.vx[i] = this.vx[last]!; this.vy[i] = this.vy[last]!;
    this.life[i] = this.life[last]!; this.max[i] = this.max[last]!; this.size[i] = this.size[last]!;
    this.rot[i] = this.rot[last]!; this.spin[i] = this.spin[last]!; this.grav[i] = this.grav[last]!;
    this.kind[i] = this.kind[last]!; this.col[i] = this.col[last]!;
  }

  update(dt: number): void {
    if (!(dt > 0)) return;
    for (let i = 0; i < this.n; i++) {
      this.life[i]! -= dt;
      if (this.life[i]! <= 0) {
        this.removeAt(i);
        i--;
        continue;
      }
      const kd = this.kind[i]!;
      const drag = kd === 1 || kd === 5 ? 3.5 : kd === 3 ? 1.6 : 1.2;
      const f = Math.exp(-drag * dt);
      this.vx[i]! *= f;
      this.vy[i]! = this.vy[i]! * f + this.grav[i]! * dt;
      this.x[i]! += this.vx[i]! * dt;
      this.y[i]! += this.vy[i]! * dt;
      this.rot[i]! += this.spin[i]! * dt;
    }
  }

  draw(ctx: CanvasRenderingContext2D): void {
    if (!this.n) return;
    ctx.save();
    const baseAlpha = ctx.globalAlpha;
    for (let i = 0; i < this.n; i++) {
      const p = 1 - this.life[i]! / this.max[i]!; // 0 → 1 over life
      const kd = this.kind[i]!;
      const s = this.size[i]!;
      const x = this.x[i]!, y = this.y[i]!;
      ctx.fillStyle = this.colors[this.col[i]!]!;
      ctx.globalCompositeOperation = kd === 2 ? 'lighter' : 'source-over';
      switch (kd) {
        case 0: { // pop: shrinking discs
          ctx.globalAlpha = baseAlpha * (1 - p * p);
          const r = s * (1 - p * 0.8);
          ctx.beginPath();
          ctx.arc(x, y, r, 0, Math.PI * 2);
          ctx.fill();
          break;
        }
        case 1:
        case 5: { // dust/smoke: growing soft puffs
          ctx.globalAlpha = baseAlpha * (kd === 1 ? 0.55 : 0.4) * (1 - p);
          ctx.beginPath();
          ctx.arc(x, y, s * (0.6 + p * 0.9), 0, Math.PI * 2);
          ctx.fill();
          break;
        }
        case 2: { // spark streaks
          ctx.globalAlpha = baseAlpha * (1 - p);
          ctx.strokeStyle = ctx.fillStyle;
          ctx.lineWidth = s * (1 - p * 0.5);
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(x - this.vx[i]! * 0.035, y - this.vy[i]! * 0.035);
          ctx.stroke();
          break;
        }
        case 3: { // confetti: tumbling ribbons
          ctx.globalAlpha = baseAlpha * Math.min(1, (1 - p) * 3);
          const w = s * Math.abs(Math.cos(this.rot[i]!));
          ctx.save();
          ctx.translate(x, y);
          ctx.rotate(this.rot[i]! * 0.5);
          ctx.fillRect(-w / 2, -s * 0.3, w, s * 0.6);
          ctx.restore();
          break;
        }
        case 4: { // skid marks stay put and fade
          ctx.globalAlpha = baseAlpha * 0.28 * (1 - p);
          ctx.beginPath();
          ctx.arc(x, y, s, 0, Math.PI * 2);
          ctx.fill();
          break;
        }
        case 6: { // expanding ring
          ctx.globalAlpha = baseAlpha * (1 - p);
          ctx.strokeStyle = ctx.fillStyle;
          ctx.lineWidth = Math.max(1, s * 0.35 * (1 - p));
          ctx.beginPath();
          ctx.arc(x, y, s * (1 + p * 5), 0, Math.PI * 2);
          ctx.stroke();
          break;
        }
      }
    }
    ctx.restore();
  }
}

function num(v: unknown, d: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : d;
}
