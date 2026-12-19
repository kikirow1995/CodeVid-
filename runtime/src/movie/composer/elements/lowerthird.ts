/**
 * Lower third: accent bar draws on, a glass panel wipes open, name and role slide in behind a
 * mask; the exit plays it backwards.
 */
import { EASES } from '../../util/ease';
import { isColor, luminance } from '../../util/color';
import { clamp, isObj, num, str } from '../../util/validate';
import type { NElement } from '../spec';
import { baseText } from '../theme';
import { TextLayout, readStyle } from '../text';
import { MovieElement, type ElEnv } from './base';

export class LowerThirdElement extends MovieElement {
  private readonly name: TextLayout;
  private readonly role: TextLayout | null;
  private readonly accent: string;
  private readonly panel: string;
  private readonly light: boolean;

  constructor(n: NElement, env: ElEnv, autoIn: number) {
    super(n, env, { layer: 'ui', entrance: 'none', enterDur: 0, autoIn });
    const raw = n.raw;
    const { th } = env;
    const name = str(raw.name ?? raw.title ?? raw.text, '');
    const role = str(raw.role ?? raw.subtitle ?? raw.caption, '');
    if (!name) {
      env.warn(`lt-name-${env.sceneId}-${n.id}`, `CV.movie: lowerThird "${n.id}" needs a name — skipped.`);
      this.failed = true;
    }
    this.accent = isColor(raw.accent) ? (raw.accent as string) : th.accent;
    // Dark glass by default; a light card when the scene itself is very light.
    this.light = env.bgLum > 0.72 && !env.busyBg;
    this.panel = isColor(raw.panel) ? (raw.panel as string) : this.light ? 'rgba(255,255,255,0.92)' : 'rgba(12,13,26,0.78)';
    const ink = isColor(raw.color) ? (raw.color as string) : luminance(this.panel) > 0.5 ? '#16131f' : '#ffffff';
    const nameStyle = baseText(th, 'name', ink);
    nameStyle.align = 'left';
    nameStyle.maxWidth = th.W * 0.6;
    const roleStyle = baseText(th, 'role', ink);
    roleStyle.align = 'left';
    roleStyle.alpha = 0.78;
    roleStyle.maxWidth = th.W * 0.6;
    this.name = new TextLayout(name, readStyle(isObj(raw.style) ? raw.style : undefined, nameStyle));
    this.role = role ? new TextLayout(role, readStyle(raw.roleStyle, roleStyle)) : null;
    this.exitDur = 0.5;
    this.prop('x', this.coord(raw.x, 'x', th.mx));
    // Above the caption band when this scene has narration; otherwise low in the frame.
    const low = Math.min(th.H - th.my, th.bottom - th.H * 0.045) - 70 * th.u;
    this.prop('y', this.coord(raw.y, 'y', env.captionSafe ? Math.min(low, th.H * (th.H > th.W ? 0.62 : 0.66)) : low));
    this.checkAnims();
  }

  protected paint(ctx: CanvasRenderingContext2D, _t: number, _st: number, ein: number, eout: number): void {
    const { th } = this.env;
    const N = this.name.ensure();
    const R = this.role ? this.role.ensure() : null;
    const u = th.u;
    const padX = 30 * u;
    const padY = 18 * u;
    const gap = R ? 8 * u : 0;
    const innerW = Math.max(N.width, R ? R.width : 0);
    const w = innerW + padX * 2;
    const h = N.height + (R ? gap + R.height : 0) + padY * 2;
    const barW = 8 * u;
    // timeline (seconds since entrance / exit)
    const x = eout >= 0 ? 1 - clamp(eout / this.exitDur) : 1;
    const bar = EASES.outCubic(clamp(ein / 0.35)) * EASES.outCubic(clamp(x * 1.6));
    const open = EASES.outExpo(clamp((ein - 0.15) / 0.55)) * EASES.inOutCubic(clamp(x * 1.25 - 0.1));
    const nameIn = EASES.outCubic(clamp((ein - 0.3) / 0.55));
    const roleIn = EASES.outCubic(clamp((ein - 0.45) / 0.55));
    const top = -h / 2;
    if (bar <= 0) return;
    // accent bar grows from the middle
    ctx.fillStyle = this.accent;
    const bh = h * bar;
    ctx.fillRect(0, -bh / 2, barW, bh);
    if (open <= 0) return;
    // panel wipes open from the bar
    ctx.save();
    ctx.beginPath();
    ctx.rect(barW, top, w * open, h);
    ctx.clip();
    ctx.fillStyle = this.panel;
    ctx.fillRect(barW, top, w, h);
    // text slides in from the left inside the panel mask
    const tx = barW + padX;
    ctx.save();
    ctx.globalAlpha *= nameIn;
    ctx.translate(tx - (1 - nameIn) * 40 * u, top + padY + N.height / 2);
    drawStatic(ctx, N);
    ctx.restore();
    if (R) {
      ctx.save();
      ctx.globalAlpha *= roleIn;
      ctx.translate(tx - (1 - roleIn) * 40 * u, top + padY + N.height + gap + R.height / 2);
      drawStatic(ctx, R);
      ctx.restore();
    }
    ctx.restore();
  }
}

/** Plain (non-animated) text block draw at the current origin. */
export function drawStatic(ctx: CanvasRenderingContext2D, L: TextLayout): void {
  const s = L.style;
  ctx.font = L.font;
  if ('letterSpacing' in ctx) (ctx as unknown as { letterSpacing: string }).letterSpacing = L.ls;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = s.color;
  const a = ctx.globalAlpha;
  ctx.globalAlpha = a * s.alpha;
  if (s.shadow) {
    ctx.shadowColor = s.shadow.color;
    ctx.shadowBlur = s.shadow.blur;
    ctx.shadowOffsetX = s.shadow.x;
    ctx.shadowOffsetY = s.shadow.y;
  }
  for (const ln of L.lines) ctx.fillText(ln.text, ln.x, ln.y);
  if (s.shadow) {
    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
  }
  ctx.globalAlpha = a;
}
