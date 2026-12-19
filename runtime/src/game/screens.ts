/**
 * Title / game-over / win / pause screens and the default score & lives HUD, drawn on the
 * canvas (ui layer) so recordings include them.
 */
import type { ModuleCtx } from './context';
import { Effects } from './effects';
import { label, measure, fontString, easeOutBack, easeOutCubic } from './text';
import { rrect } from './entity-draw';
import { luma, adjust } from './util/color';

export type Phase = 'title' | 'playing' | 'over' | 'won';

export interface ScreenState {
  phase: Phase;
  /** Clock time when the phase began. */
  phaseAt: number;
  paused: boolean;
  pausedAt: number;
  score: number;
  best: number;
  newBest: boolean;
  lives: number;
  maxLives: number;
  showLives: boolean;
  screens: boolean;
  hud: boolean;
  title: string;
  subtitle: string;
  overText: string;
  winText: string;
  hint: string;
  scoreChangedAt: number;
  playerHealth: { value: number; max: number } | null;
}

export class Screens {
  private readonly confetti = new Effects('screens');
  private lastPhase: Phase | null = null;
  private confettiClock = 0;
  private vignette: { key: string; g: CanvasGradient } | null = null;
  private shownHealth = -1;

  constructor(private readonly mod: ModuleCtx) {}

  draw(ctx: CanvasRenderingContext2D, t: number, dt: number, s: ScreenState): void {
    const st = this.mod.stage();
    if (!st) return;
    ctx.save();
    try {
      st.resetTransform();
      const W = st.width, H = st.height;
      const u = Math.min(W, H) / 1080;
      const fonts = this.mod.fonts();
      if (s.phase !== this.lastPhase) {
        if (s.phase === 'won') {
          this.confetti.burst(W * 0.5, H * 0.32, { kind: 'confetti', count: 90, speed: 1100 * u, size: 16 * u, gravity: 1300 * u });
          this.confettiClock = 0;
        }
        if (s.phase !== 'won') this.confetti.clear();
        this.lastPhase = s.phase;
      }
      if (s.hud && s.phase === 'playing') this.drawHud(ctx, t, dt, s, W, H, u, fonts.display);
      if (!s.screens) return;
      if (s.phase === 'playing' && !s.paused) return;
      const age = t - (s.phase === 'playing' ? s.pausedAt : s.phaseAt);
      const accent = this.mod.accent('#ffcc33');
      const tint = s.phase === 'over' ? 'rgba(26,6,14,' : s.phase === 'won' ? 'rgba(6,20,16,' : 'rgba(6,8,20,';
      ctx.fillStyle = tint + (0.42 + 0.18 * easeOutCubic(age / 0.4)).toFixed(3) + ')';
      ctx.fillRect(0, 0, W, H);
      this.drawVignette(ctx, W, H);
      if (s.phase === 'won') {
        this.confettiClock += dt;
        if (this.confettiClock > 0.9) {
          this.confettiClock = 0;
          this.confetti.burst(W * (0.25 + 0.5 * ((t * 7.3) % 1)), H * 0.2, { kind: 'confetti', count: 30, speed: 800 * u, size: 15 * u, gravity: 1300 * u });
        }
        this.confetti.update(dt);
        this.confetti.draw(ctx);
      }
      let title = s.title, sub = s.subtitle, cta = 'Tap to play', color1 = '#ffffff', color2 = '#ffe7a8';
      if (s.phase === 'over') {
        title = s.overText;
        sub = '';
        cta = 'Tap to retry';
        color1 = '#ffd0d6';
        color2 = '#ff5d73';
      } else if (s.phase === 'won') {
        title = s.winText;
        sub = '';
        cta = 'Tap to play again';
        color1 = '#fff7c2';
        color2 = '#ffc93c';
      } else if (s.phase === 'playing') {
        title = 'Paused';
        sub = '';
        cta = 'Tap to resume';
      }
      const drop = easeOutBack(Math.min(1, age / 0.65));
      const titleY = H * (s.phase === 'title' ? 0.36 : 0.32) - (1 - drop) * 90 * u + Math.sin(t * 1.7) * 6 * u;
      let size = (s.phase === 'title' ? 150 : 140) * u;
      const font = (sz: number) => fontString(sz, 900, fonts.display);
      const tw = measure(ctx, title, font(size));
      if (tw > W * 0.86) size *= (W * 0.86) / tw;
      ctx.save();
      ctx.globalAlpha *= Math.min(1, age / 0.25);
      const grad = ctx.createLinearGradient(0, titleY - size * 0.5, 0, titleY + size * 0.5);
      grad.addColorStop(0, color1);
      grad.addColorStop(1, color2);
      label(ctx, title, W / 2, titleY + 10 * u, { size, weight: 900, family: fonts.display, color: 'rgba(0,0,0,0.35)', align: 'center', baseline: 'middle' });
      label(ctx, title, W / 2, titleY, { size, weight: 900, family: fonts.display, color: grad, align: 'center', baseline: 'middle', outline: 12 * u, outlineColor: 'rgba(10,8,30,0.65)' });
      ctx.restore();
      let y = titleY + size * 0.72;
      if (sub) {
        ctx.save();
        ctx.globalAlpha *= 0.9 * Math.min(1, Math.max(0, (age - 0.15) / 0.4));
        label(ctx, sub, W / 2, y, { size: 50 * u, weight: 600, family: fonts.body, color: '#ffffff', align: 'center', baseline: 'middle', outline: 6 * u });
        ctx.restore();
        y += 70 * u;
      }
      if (s.phase === 'over' || s.phase === 'won') {
        const a = Math.min(1, Math.max(0, (age - 0.25) / 0.35));
        ctx.save();
        ctx.globalAlpha *= a;
        label(ctx, `Score ${fmt(s.score)}`, W / 2, y + 10 * u, { size: 70 * u, weight: 800, family: fonts.display, color: '#ffffff', align: 'center', baseline: 'middle', outline: 8 * u, shadow: 4 * u });
        const bestTxt = s.newBest && s.score > 0 ? '★ New best!' : `Best ${fmt(s.best)}`;
        label(ctx, bestTxt, W / 2, y + 82 * u, { size: 40 * u, weight: 700, family: fonts.body, color: s.newBest && s.score > 0 ? '#ffd23f' : 'rgba(255,255,255,0.78)', align: 'center', baseline: 'middle', outline: 5 * u });
        ctx.restore();
        y += 110 * u;
      }
      const ctaDelay = s.phase === 'over' || s.phase === 'won' ? 0.8 : 0.3;
      if (age > ctaDelay) {
        const a = Math.min(1, (age - ctaDelay) / 0.3);
        const pulse = 1 + 0.045 * Math.sin(t * 5.2);
        const py = Math.max(y + 70 * u, H * 0.68);
        const fsz = 46 * u;
        const w = measure(ctx, cta, fontString(fsz, 800, fonts.display)) + 96 * u, h = fsz * 1.9;
        ctx.save();
        ctx.globalAlpha *= a;
        ctx.translate(W / 2, py);
        ctx.scale(pulse, pulse);
        ctx.fillStyle = 'rgba(0,0,0,0.3)';
        rrect(ctx, -w / 2, -h / 2 + 8 * u, w, h, h / 2);
        ctx.fill();
        const pg = ctx.createLinearGradient(0, -h / 2, 0, h / 2);
        pg.addColorStop(0, adjust(accent, 0.12));
        pg.addColorStop(1, adjust(accent, -0.08));
        ctx.fillStyle = pg;
        rrect(ctx, -w / 2, -h / 2, w, h, h / 2);
        ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,0.3)';
        rrect(ctx, -w / 2 + h * 0.25, -h / 2 + h * 0.1, w - h * 0.5, h * 0.22, h * 0.11);
        ctx.fill();
        label(ctx, cta, 0, 2 * u, { size: fsz, weight: 800, family: fonts.display, color: luma(accent) > 0.6 ? '#1b1530' : '#ffffff', align: 'center', baseline: 'middle' });
        ctx.restore();
      }
      if (s.hint && s.phase === 'title' && age > 0.5) {
        ctx.save();
        ctx.globalAlpha *= 0.72 * Math.min(1, (age - 0.5) / 0.4);
        label(ctx, s.hint, W / 2, H * 0.86, { size: 32 * u, weight: 600, family: fonts.body, color: '#ffffff', align: 'center', baseline: 'middle', outline: 5 * u });
        ctx.restore();
      }
    } catch (err) {
      this.mod.report(err, 'game screens');
    } finally {
      ctx.restore();
    }
  }

  private drawVignette(ctx: CanvasRenderingContext2D, W: number, H: number): void {
    const key = `${W}x${H}`;
    if (!this.vignette || this.vignette.key !== key) {
      const g = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.25, W / 2, H / 2, Math.hypot(W, H) * 0.6);
      g.addColorStop(0, 'rgba(0,0,0,0)');
      g.addColorStop(1, 'rgba(0,0,0,0.55)');
      this.vignette = { key, g };
    }
    ctx.fillStyle = this.vignette.g;
    ctx.fillRect(0, 0, W, H);
  }

  private drawHud(ctx: CanvasRenderingContext2D, t: number, dt: number, s: ScreenState, W: number, H: number, u: number, family: string): void {
    const m = Math.max(20, Math.min(W, H) * 0.045);
    // Score: coin badge + number (bumps when it changes).
    const r = 26 * u;
    const bump = t - s.scoreChangedAt;
    const k = bump >= 0 && bump < 0.3 ? 1 + 0.22 * (1 - easeOutCubic(bump / 0.3)) : 1;
    ctx.save();
    ctx.translate(m + r, m + r);
    ctx.scale(k, k);
    ctx.fillStyle = 'rgba(0,0,0,0.3)';
    ctx.beginPath();
    ctx.arc(0, 4 * u, r, 0, Math.PI * 2);
    ctx.fill();
    const cg = ctx.createLinearGradient(0, -r, 0, r);
    cg.addColorStop(0, '#ffe680');
    cg.addColorStop(1, '#f0a020');
    ctx.fillStyle = cg;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = 4 * u;
    ctx.strokeStyle = '#b86e10';
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.8)';
    ctx.fillRect(-r * 0.18, -r * 0.5, r * 0.22, r * 0.75);
    label(ctx, fmt(s.score), r + 16 * u, 2 * u, { size: 62 * u, weight: 900, family, color: '#ffffff', baseline: 'middle', outline: 8 * u, shadow: 4 * u });
    ctx.restore();
    // Lives: hearts top-right (lost ones as outlines).
    let rowY = m + r;
    if (s.showLives) {
      const n = Math.min(8, Math.max(s.maxLives, s.lives));
      const hs = 28 * u, gap = hs * 2.3;
      for (let i = 0; i < n; i++) {
        const x = W - m - hs - i * gap;
        const full = n - 1 - i < s.lives;
        heart(ctx, x, rowY, hs, full, t + i * 0.2);
      }
      rowY += hs * 2.2;
    }
    if (s.playerHealth && s.playerHealth.max > 1) {
      const target = Math.max(0, s.playerHealth.value) / s.playerHealth.max;
      this.shownHealth = this.shownHealth < 0 ? target : this.shownHealth + (target - this.shownHealth) * (1 - Math.exp(-12 * dt));
      const bw = 260 * u, bh = 22 * u, x = W - m - bw, y = rowY - bh / 2;
      ctx.fillStyle = 'rgba(8,10,24,0.55)';
      rrect(ctx, x - 3 * u, y - 3 * u, bw + 6 * u, bh + 6 * u, bh);
      ctx.fill();
      const col = target > 0.5 ? '#5ee07a' : target > 0.25 ? '#ffc93c' : '#ff5d5d';
      ctx.fillStyle = col;
      if (this.shownHealth > 0) {
        rrect(ctx, x, y, Math.max(bh, bw * this.shownHealth), bh, bh / 2);
        ctx.fill();
      }
    } else this.shownHealth = -1;
  }
}

function heart(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, full: boolean, t: number): void {
  const beat = full ? 1 + 0.05 * Math.max(0, Math.sin(t * 6)) : 1;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(beat, beat);
  ctx.beginPath();
  ctx.moveTo(0, r * 0.85);
  ctx.bezierCurveTo(-r * 1.3, -r * 0.05, -r * 0.62, -r * 1.0, 0, -r * 0.38);
  ctx.bezierCurveTo(r * 0.62, -r * 1.0, r * 1.3, -r * 0.05, 0, r * 0.85);
  ctx.closePath();
  if (full) {
    const g = ctx.createLinearGradient(0, -r, 0, r);
    g.addColorStop(0, '#ff8fa3');
    g.addColorStop(1, '#e8304f');
    ctx.fillStyle = g;
    ctx.fill();
  } else {
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.fill();
  }
  ctx.lineWidth = r * 0.16;
  ctx.strokeStyle = full ? '#8c1028' : 'rgba(255,255,255,0.55)';
  ctx.stroke();
  if (full) {
    ctx.fillStyle = 'rgba(255,255,255,0.7)';
    ctx.beginPath();
    ctx.ellipse(-r * 0.42, -r * 0.35, r * 0.16, r * 0.1, -0.6, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function fmt(n: number): string {
  const v = Math.round(n);
  return Math.abs(v) >= 10000 ? v.toLocaleString('en-US') : String(v);
}
