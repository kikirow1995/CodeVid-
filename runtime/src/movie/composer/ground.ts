/**
 * Ground for outdoor scenes (`background: {sky: 'day', ground: 'grass'}`): soft far hills that
 * move with the background (half camera motion) and a near ground band, drawn with the world
 * camera, that characters stand on (feet at the default y = 90% of the stage height).
 * Paths and gradients are built once per scene.
 */
import { darken, isColor, lighten, mix } from '../util/color';
import { hash01 } from '../util/rng';
import type { Warn } from '../util/validate';
import type { Bounds } from './camera';
import type { SkyName } from './spec';
import type { Theme } from './theme';

export const GROUNDS: Record<string, string> = {
  grass: '#7cc25c', meadow: '#7cc25c', field: '#9ccf5a', forest: '#4f9a55', sand: '#e4c78e', beach: '#e4c78e', desert: '#dcae6e',
  snow: '#eef2f7', ice: '#d6e9f5', dirt: '#9b6c47', mud: '#7a5638', stone: '#8d919c', rock: '#8d919c', road: '#4a4f63',
  street: '#4a4f63', city: '#4a4f63', moon: '#b9bcc8', mars: '#c4643a', lava: '#5a2a24',
};

/** Ground colour from a spec value (true / preset name / colour). */
export function groundOf(v: unknown, sky: SkyName | undefined, warn: Warn, where: string): string | undefined {
  if (v === undefined || v === null || v === false) return undefined;
  if (v === true) return sky === 'space' ? GROUNDS.moon : sky === 'underwater' ? GROUNDS.sand : GROUNDS.grass;
  if (typeof v === 'string') {
    const key = v.trim().toLowerCase();
    if (GROUNDS[key]) return GROUNDS[key];
    if (isColor(v)) return v;
  }
  if (typeof v === 'object' && isColor((v as { color?: unknown }).color)) return (v as { color: string }).color;
  warn(`ground-${String(v)}`, `${where}: ground "${String(v)}" — use true, a colour or one of ${Object.keys(GROUNDS).join(', ')}.`);
  return GROUNDS.grass;
}

/** Light of the scene: tints the ground so it belongs to its sky. */
function tint(c: string, sky: SkyName | undefined): { far: string; near: string } {
  switch (sky) {
    case 'dawn':
      return { far: mix(c, '#f6c7b8', 0.5), near: mix(c, '#ffb38a', 0.12) };
    case 'sunset':
      return { far: mix(darken(c, 0.3), '#7d4a7e', 0.5), near: darken(mix(c, '#ff7a4a', 0.16), 0.12) };
    case 'night':
      return { far: mix(c, '#141b3d', 0.78), near: mix(c, '#101632', 0.62) };
    case 'storm':
      return { far: mix(c, '#56606e', 0.6), near: mix(c, '#3a4250', 0.38) };
    case 'underwater':
      return { far: mix(c, '#1f6f8f', 0.55), near: mix(c, '#2a7f99', 0.22) };
    case 'space':
      return { far: mix(c, '#2a2440', 0.55), near: c };
    default:
      return { far: mix(c, '#bfe2ff', 0.42), near: c };
  }
}

export class Ground {
  private far: Path2D | null = null;
  private near: Path2D | null = null;
  private edge: Path2D | null = null;
  private grad: CanvasGradient | null = null;
  private readonly farColor: string;
  private readonly nearColor: string;
  private readonly rim: string;

  constructor(
    color: string,
    sky: SkyName | undefined,
    private readonly th: Theme,
    private readonly seed: number,
  ) {
    const t = tint(color, sky);
    this.farColor = t.far;
    this.nearColor = t.near;
    this.rim = lighten(t.near, sky === 'night' ? 0.08 : 0.2);
  }

  /** Build the hill outlines once (covering any reasonable camera move). */
  private build(): boolean {
    if (this.far) return true;
    if (typeof Path2D === 'undefined') return false;
    const { W, H, floor } = this.th;
    const s = this.seed;
    const p1 = hash01(s, 1) * Math.PI * 2;
    const p2 = hash01(s, 2) * Math.PI * 2;
    const p3 = hash01(s, 3) * Math.PI * 2;
    const p4 = hash01(s, 4) * Math.PI * 2;
    const x0 = -W;
    const x1 = W * 2;
    const step = W / 60;
    const far = new Path2D();
    far.moveTo(x0, H * 2);
    for (let x = x0; x <= x1 + 1; x += step) {
      const y = floor - H * 0.125 + H * 0.038 * Math.sin((x / (W * 0.95)) * Math.PI * 2 + p1) + H * 0.014 * Math.sin((x / (W * 0.33)) * Math.PI * 2 + p2);
      far.lineTo(x, y);
    }
    far.lineTo(x1, H * 2);
    far.closePath();
    const near = new Path2D();
    const edge = new Path2D();
    near.moveTo(x0, H * 2);
    for (let x = x0; x <= x1 + 1; x += step) {
      const y = floor - H * 0.048 + H * 0.011 * Math.sin((x / (W * 1.3)) * Math.PI * 2 + p3) + H * 0.004 * Math.sin((x / (W * 0.41)) * Math.PI * 2 + p4);
      near.lineTo(x, y);
      if (x === x0) edge.moveTo(x, y);
      else edge.lineTo(x, y);
    }
    near.lineTo(x1, H * 2);
    near.closePath();
    this.far = far;
    this.near = near;
    this.edge = edge;
    return true;
  }

  /** Far hills (background pass). */
  drawFar(ctx: CanvasRenderingContext2D): void {
    if (!this.build()) return;
    ctx.fillStyle = this.farColor;
    ctx.fill(this.far as Path2D);
  }

  /** Near ground (world pass, full camera). */
  drawNear(ctx: CanvasRenderingContext2D, v: Bounds): void {
    if (!this.build()) return;
    const { H, u } = this.th;
    if (!this.grad) {
      const f = this.th.floor;
      const g = ctx.createLinearGradient(0, f - H * 0.07, 0, f + H * 0.15);
      g.addColorStop(0, lighten(this.nearColor, 0.05));
      g.addColorStop(1, darken(this.nearColor, 0.2));
      this.grad = g;
    }
    ctx.fillStyle = this.grad;
    ctx.fill(this.near as Path2D);
    // Below the prepared band (extreme camera moves): plain fill.
    if (v.y1 > H * 2) {
      ctx.fillStyle = darken(this.nearColor, 0.2);
      ctx.fillRect(v.x0, H * 2 - 1, v.x1 - v.x0, v.y1 - H * 2 + 1);
    }
    ctx.save();
    ctx.globalAlpha *= 0.55;
    ctx.strokeStyle = this.rim;
    ctx.lineWidth = 4 * u;
    ctx.lineJoin = 'round';
    ctx.stroke(this.edge as Path2D);
    ctx.restore();
  }
}
