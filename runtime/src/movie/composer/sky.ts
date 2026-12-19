/**
 * Sky backgrounds: day, sunset, night (stars + moon), space (nebula), storm (lightning + rain),
 * dawn (mist) and underwater (light rays + bubbles). Static parts (cloud sprites, star fields,
 * nebula) are rendered once to offscreen canvases; motion is computed from scene time only.
 */
import { hash01, Prng } from '../util/rng';
import { clamp } from '../util/validate';
import type { Bounds } from './camera';
import type { SkyName } from './spec';

type Stops = [number, string][];

interface SkyDef {
  stops: Stops;
  lum: number;
}

const DEFS: Record<SkyName, SkyDef> = {
  day: { stops: [[0, '#2a78dc'], [0.5, '#6fb1f0'], [0.85, '#bfe0fb'], [1, '#e4f2ff']], lum: 0.42 },
  sunset: { stops: [[0, '#1c2154'], [0.32, '#5a3576'], [0.58, '#c4546a'], [0.8, '#f88d57'], [1, '#ffd185']], lum: 0.33 },
  night: { stops: [[0, '#02051a'], [0.55, '#0b1436'], [1, '#1b2a57']], lum: 0.05 },
  space: { stops: [[0, '#020208'], [0.6, '#05061a'], [1, '#0b0a24']], lum: 0.03 },
  storm: { stops: [[0, '#151a24'], [0.55, '#2a323f'], [1, '#48525f']], lum: 0.14 },
  dawn: { stops: [[0, '#28386a'], [0.42, '#86699c'], [0.72, '#eaa0a0'], [1, '#ffe0b2']], lum: 0.44 },
  underwater: { stops: [[0, '#1ba3b9'], [0.38, '#0b6e8e'], [1, '#03233a']], lum: 0.2 },
};

function canvas(w: number, h: number): { c: HTMLCanvasElement; x: CanvasRenderingContext2D } | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.ceil(w));
  c.height = Math.max(1, Math.ceil(h));
  const x = c.getContext('2d');
  return x ? { c, x } : null;
}

/** A soft cartoon cloud: overlapping puffs, lit from above, flat base. */
function cloudSprite(seed: number, w: number, h: number, light: string, shade: string, px: number): HTMLCanvasElement | null {
  const cv = canvas(w * px, h * px);
  if (!cv) return null;
  const { x } = cv;
  x.scale(px, px);
  const r = new Prng(seed);
  const puffs: [number, number, number][] = [];
  const n = 5 + r.int(0, 3);
  for (let i = 0; i < n; i++) {
    const u = (i + 0.5) / n;
    const pr = h * (0.22 + 0.2 * Math.sin(Math.PI * u) + r.range(-0.03, 0.05));
    puffs.push([w * (0.12 + 0.76 * u) + r.range(-6, 6), h * 0.68 - pr * 0.55 - r.range(0, h * 0.08), pr]);
  }
  // Keep the tallest puff inside the sprite (a clipped top reads as a hard edge).
  let top = Infinity;
  for (const p of puffs) top = Math.min(top, p[1] - p[2]);
  const shift = Math.max(0, h * 0.03 - top);
  for (const p of puffs) p[1] += shift;
  const baseY = h * 0.55 + shift;
  const path = () => {
    x.beginPath();
    for (const [cx, cy, pr] of puffs) {
      x.moveTo(cx + pr, cy);
      x.arc(cx, cy, pr, 0, Math.PI * 2);
    }
    // flat-ish base as a capsule tucked under the end puffs (no hard corners)
    const bh = h * 0.17;
    const br = bh / 2;
    const bx0 = w * 0.17;
    const bx1 = w * 0.83;
    x.moveTo(bx0, baseY);
    x.lineTo(bx1, baseY);
    x.arc(bx1, baseY + br, br, -Math.PI / 2, Math.PI / 2);
    x.lineTo(bx0, baseY + bh);
    x.arc(bx0, baseY + br, br, Math.PI / 2, Math.PI * 1.5);
    x.closePath();
  };
  path();
  x.fillStyle = shade;
  x.fill();
  // lit top: same puffs shifted up, clipped to the cloud
  x.save();
  path();
  x.clip();
  x.translate(0, -h * 0.09);
  path();
  x.fillStyle = light;
  x.fill();
  x.restore();
  return cv.c;
}

interface Cloud {
  img: HTMLCanvasElement;
  x: number;
  y: number;
  w: number;
  h: number;
  speed: number;
  alpha: number;
}

export class Sky {
  readonly lum: number;
  private grad: CanvasGradient | null = null;
  private clouds: Cloud[] = [];
  private stars: HTMLCanvasElement | null = null;
  private nebula: HTMLCanvasElement | null = null;
  private twinkles: { x: number; y: number; r: number; ph: number; sp: number }[] = [];
  private builtScale = 0;
  /** Static gradients by slot (glows, haze, mist, rays) — created once, reused every frame. */
  private readonly grads: (CanvasGradient | undefined)[] = [];

  constructor(
    readonly name: SkyName,
    private readonly W: number,
    private readonly H: number,
    private readonly seed: number,
  ) {
    this.lum = DEFS[name].lum;
    const r = new Prng(seed ^ 0x51ed);
    const nTw = name === 'space' ? 70 : name === 'night' ? 55 : name === 'dawn' ? 18 : 0;
    for (let i = 0; i < nTw; i++) {
      const top = name === 'dawn' ? 0.35 : name === 'night' ? 0.75 : 1;
      this.twinkles.push({ x: r.range(0, W), y: r.range(0, H * top), r: r.range(0.9, 2.4), ph: r.range(0, 6.28), sp: r.range(1.2, 3.5) });
    }
  }

  /** Build cached sprites at the current pixel density (re-built if it changes a lot). */
  private build(px: number): void {
    if (this.builtScale && Math.abs(px - this.builtScale) / this.builtScale < 0.25) return;
    this.builtScale = px;
    const { W, H, name } = this;
    const r = new Prng(this.seed ^ 0x9137);
    this.clouds = [];
    const cloudSpec =
      name === 'day' ? { n: 7, light: '#ffffff', shade: '#dbe7f5', y0: 0.06, y1: 0.5, sp: [6, 16], a: 0.95 }
      : name === 'sunset' ? { n: 6, light: '#ffc49a', shade: '#b0577a', y0: 0.12, y1: 0.55, sp: [4, 10], a: 0.85 }
      : name === 'storm' ? { n: 11, light: '#5a6373', shade: '#262c37', y0: -0.05, y1: 0.45, sp: [26, 60], a: 0.95 }
      : name === 'dawn' ? { n: 4, light: '#ffe6d6', shade: '#c79ab3', y0: 0.18, y1: 0.5, sp: [3, 8], a: 0.7 }
      : null;
    if (cloudSpec) {
      const variants: HTMLCanvasElement[] = [];
      for (let v = 0; v < 3; v++) {
        const img = cloudSprite(this.seed + v * 101, 420, 170, cloudSpec.light, cloudSpec.shade, Math.min(2, px * 0.6));
        if (img) variants.push(img);
      }
      if (variants.length) {
        for (let i = 0; i < cloudSpec.n; i++) {
          const s = r.range(0.55, name === 'storm' ? 1.9 : 1.25) * (W / 1920) * 1.4;
          this.clouds.push({
            img: variants[i % variants.length],
            x: r.range(-0.2, 1.1) * W,
            y: r.range(cloudSpec.y0, cloudSpec.y1) * H,
            w: 420 * s,
            h: 170 * s,
            speed: r.range(cloudSpec.sp[0], cloudSpec.sp[1]) * (0.6 + s * 0.4),
            alpha: cloudSpec.a * r.range(0.75, 1),
          });
        }
        // far clouds first
        this.clouds.sort((a, b) => a.w - b.w);
      }
    }
    if (name === 'night' || name === 'space' || name === 'dawn') {
      const q = Math.min(1.5, px);
      const cv = canvas(W * q, H * q);
      if (cv) {
        const { x } = cv;
        x.scale(q, q);
        const n = name === 'space' ? 900 : name === 'night' ? 520 : 140;
        const top = name === 'dawn' ? 0.45 : name === 'night' ? 0.85 : 1;
        for (let i = 0; i < n; i++) {
          const sx = r.range(0, W);
          const sy = Math.pow(r.next(), name === 'space' ? 1 : 1.4) * H * top;
          const big = r.chance(0.06);
          x.globalAlpha = clamp(r.range(0.25, 0.9) * (name === 'dawn' ? 1 - sy / (H * top) : 1));
          x.fillStyle = r.chance(0.15) ? '#ffe9c4' : r.chance(0.15) ? '#c9dcff' : '#ffffff';
          x.beginPath();
          x.arc(sx, sy, big ? r.range(1.4, 2.2) : r.range(0.5, 1.2), 0, Math.PI * 2);
          x.fill();
        }
        this.stars = cv.c;
      }
    }
    if (name === 'space') {
      const q = 0.25;
      const cv = canvas(W * q * 1.3, H * q * 1.3);
      if (cv) {
        const { x } = cv;
        x.scale(q, q);
        x.globalCompositeOperation = 'lighter';
        const cols = ['178,58,238', '58,92,255', '34,193,195', '255,80,140'];
        for (let i = 0; i < 14; i++) {
          const cx = r.range(0.05, 1.25) * W;
          const cy = r.range(0.05, 1.25) * H;
          const rr = r.range(0.18, 0.45) * W;
          const g = x.createRadialGradient(cx, cy, 0, cx, cy, rr);
          const c = cols[i % cols.length];
          g.addColorStop(0, `rgba(${c},${r.range(0.12, 0.3).toFixed(3)})`);
          g.addColorStop(0.5, `rgba(${c},${r.range(0.05, 0.12).toFixed(3)})`);
          g.addColorStop(1, `rgba(${c},0)`);
          x.fillStyle = g;
          x.fillRect(cx - rr, cy - rr, rr * 2, rr * 2);
        }
        this.nebula = cv.c;
      }
    }
  }

  draw(ctx: CanvasRenderingContext2D, st: number, v: Bounds, px: number): void {
    this.build(px);
    const { W, H, name } = this;
    if (!this.grad) {
      const g = ctx.createLinearGradient(0, 0, 0, H);
      for (const [o, c] of DEFS[name].stops) g.addColorStop(o, c);
      this.grad = g;
    }
    ctx.fillStyle = this.grad;
    ctx.fillRect(v.x0, v.y0, v.x1 - v.x0, v.y1 - v.y0);
    switch (name) {
      case 'day':
        this.glow(ctx, 1, W * 0.8, H * 0.16, H * 0.62, 'rgba(255,248,215,0.6)', 'rgba(255,248,215,0)');
        this.disc(ctx, W * 0.8, H * 0.16, H * 0.055, '#fffbea');
        this.drawClouds(ctx, st, v);
        this.haze(ctx, v, 'rgba(255,255,255,0)', 'rgba(255,255,255,0.32)', 0.62);
        break;
      case 'sunset':
        this.glow(ctx, 1, W * 0.5, H * 0.8, H * 0.95, 'rgba(255,190,120,0.55)', 'rgba(255,140,90,0)');
        this.disc(ctx, W * 0.5, H * 0.8, H * 0.095, '#ffe7b0');
        this.drawClouds(ctx, st, v);
        this.haze(ctx, v, 'rgba(255,200,140,0)', 'rgba(255,200,140,0.35)', 0.7);
        break;
      case 'night':
        this.drawStars(ctx, st, 0);
        this.glow(ctx, 1, W * 0.8, H * 0.2, H * 0.4, 'rgba(200,215,255,0.25)', 'rgba(200,215,255,0)');
        this.moon(ctx, W * 0.8, H * 0.2, H * 0.062);
        this.haze(ctx, v, 'rgba(60,90,160,0)', 'rgba(60,90,160,0.35)', 0.65);
        break;
      case 'space':
        if (this.nebula) {
          ctx.save();
          ctx.globalAlpha = 0.95;
          ctx.globalCompositeOperation = 'lighter';
          const dx = -st * 4;
          ctx.drawImage(this.nebula, -W * 0.15 + dx, -H * 0.15, W * 1.3, H * 1.3);
          ctx.restore();
        }
        this.drawStars(ctx, st, -st * 2);
        break;
      case 'storm':
        this.drawClouds(ctx, st, v);
        this.rain(ctx, st, v);
        this.lightning(ctx, st, v);
        break;
      case 'dawn':
        this.drawStars(ctx, st, 0);
        this.glow(ctx, 1, W * 0.32, H * 0.88, H * 0.9, 'rgba(255,220,170,0.7)', 'rgba(255,200,160,0)');
        this.disc(ctx, W * 0.32, H * 0.88, H * 0.07, '#fff1d1');
        this.drawClouds(ctx, st, v);
        this.mist(ctx, st, v);
        break;
      case 'underwater':
        this.rays(ctx, st);
        this.bubbles(ctx, st);
        this.haze(ctx, v, 'rgba(2,20,34,0)', 'rgba(2,20,34,0.55)', 0.55);
        break;
    }
  }

  private glow(ctx: CanvasRenderingContext2D, slot: number, x: number, y: number, r: number, c0: string, c1: string): void {
    let g = this.grads[slot];
    if (!g) {
      g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, c0);
      g.addColorStop(1, c1);
      this.grads[slot] = g;
    }
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }

  private disc(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, c: string): void {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = c;
    ctx.fill();
  }

  private moon(ctx: CanvasRenderingContext2D, x: number, y: number, r: number): void {
    this.disc(ctx, x, y, r, '#f3f0e4');
    ctx.save();
    ctx.globalAlpha = 0.12;
    ctx.fillStyle = '#8c8aa0';
    ctx.beginPath();
    ctx.arc(x - r * 0.3, y - r * 0.2, r * 0.22, 0, Math.PI * 2);
    ctx.arc(x + r * 0.28, y + r * 0.25, r * 0.16, 0, Math.PI * 2);
    ctx.arc(x + r * 0.1, y - r * 0.45, r * 0.1, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  private haze(ctx: CanvasRenderingContext2D, v: Bounds, c0: string, c1: string, from: number): void {
    const H = this.H;
    let g = this.grads[2];
    if (!g) {
      g = ctx.createLinearGradient(0, H * from, 0, H);
      g.addColorStop(0, c0);
      g.addColorStop(1, c1);
      this.grads[2] = g;
    }
    ctx.fillStyle = g;
    ctx.fillRect(v.x0, H * from, v.x1 - v.x0, Math.max(0, v.y1 - H * from));
  }

  private drawClouds(ctx: CanvasRenderingContext2D, st: number, v: Bounds): void {
    const span = v.x1 - v.x0;
    for (const c of this.clouds) {
      const wrap = span + c.w * 2;
      let x = (((c.x + st * c.speed - v.x0 + c.w) % wrap) + wrap) % wrap;
      x += v.x0 - c.w;
      ctx.globalAlpha = c.alpha;
      ctx.drawImage(c.img, x, c.y, c.w, c.h);
    }
    ctx.globalAlpha = 1;
  }

  private drawStars(ctx: CanvasRenderingContext2D, st: number, dx: number): void {
    const { W, H } = this;
    if (this.stars) {
      const x = ((dx % W) + W) % W;
      ctx.drawImage(this.stars, x - W, 0, W, H);
      ctx.drawImage(this.stars, x, 0, W, H);
    }
    ctx.fillStyle = '#ffffff';
    for (const s of this.twinkles) {
      const a = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(st * s.sp + s.ph));
      ctx.globalAlpha = a;
      const x = (((s.x + dx) % W) + W) % W;
      ctx.fillRect(x - s.r / 2, s.y - s.r / 2, s.r, s.r);
      if (s.r > 2) {
        ctx.globalAlpha = a * 0.5;
        ctx.fillRect(x - s.r * 2, s.y - 0.4, s.r * 4, 0.8);
        ctx.fillRect(x - 0.4, s.y - s.r * 2, 0.8, s.r * 4);
      }
    }
    ctx.globalAlpha = 1;
  }

  private rain(ctx: CanvasRenderingContext2D, st: number, v: Bounds): void {
    const span = v.x1 - v.x0;
    const H = this.H;
    ctx.beginPath();
    for (let i = 0; i < 90; i++) {
      const sp = 900 + hash01(this.seed, i) * 500;
      const len = 26 + hash01(this.seed, i + 300) * 30;
      const y = ((hash01(this.seed, i + 100) * (H + 200) + st * sp) % (H + 200)) - 100;
      const x = v.x0 + ((hash01(this.seed, i + 200) * span - y * 0.18 + span) % span);
      ctx.moveTo(x, y);
      ctx.lineTo(x - len * 0.18, y + len);
    }
    ctx.strokeStyle = 'rgba(200,215,235,0.28)';
    ctx.lineWidth = 1.6;
    ctx.stroke();
  }

  private lightning(ctx: CanvasRenderingContext2D, st: number, v: Bounds): void {
    // Strikes every 3–6.5 s (seeded); each flashes twice and draws a jagged bolt.
    let t0 = 1.2;
    let i = 0;
    while (t0 + 6.5 < st && i < 500) {
      t0 += 3 + hash01(this.seed, i) * 3.5;
      i++;
    }
    let strike = -1;
    let k = i;
    for (let tt = t0; tt <= st; tt += 3 + hash01(this.seed, k) * 3.5, k++) strike = tt;
    if (strike < 0) return;
    const u = st - strike;
    if (u > 0.6) return;
    const flash = Math.max(0, 1 - u / 0.12) * 0.55 + Math.max(0, 1 - Math.abs(u - 0.22) / 0.08) * 0.4;
    if (flash > 0) {
      ctx.globalAlpha = flash;
      ctx.fillStyle = '#dce6ff';
      ctx.fillRect(v.x0, v.y0, v.x1 - v.x0, v.y1 - v.y0);
      ctx.globalAlpha = 1;
    }
    if (u < 0.3) {
      const r = new Prng(this.seed + Math.floor(strike * 100));
      let x = r.range(0.15, 0.85) * this.W;
      let y = 0;
      ctx.beginPath();
      ctx.moveTo(x, y);
      while (y < this.H * 0.62) {
        y += r.range(30, 70);
        x += r.range(-45, 45);
        ctx.lineTo(x, y);
      }
      ctx.save();
      ctx.globalAlpha = 1 - u / 0.3;
      ctx.strokeStyle = '#f2f6ff';
      ctx.lineWidth = 3.2;
      ctx.shadowColor = '#9fc3ff';
      ctx.shadowBlur = 24;
      ctx.stroke();
      ctx.restore();
    }
  }

  private mist(ctx: CanvasRenderingContext2D, st: number, v: Bounds): void {
    const H = this.H;
    let g = this.grads[3];
    if (!g) {
      // band centred on y = 0; each layer is translated into place
      g = ctx.createLinearGradient(0, -H * 0.08, 0, H * 0.08);
      g.addColorStop(0, 'rgba(255,240,235,0)');
      g.addColorStop(0.5, 'rgba(255,240,235,0.28)');
      g.addColorStop(1, 'rgba(255,240,235,0)');
      this.grads[3] = g;
    }
    ctx.fillStyle = g;
    for (let i = 0; i < 2; i++) {
      const y = H * (0.68 + i * 0.12) + Math.sin(st * 0.3 + i) * 6;
      ctx.translate(0, y);
      ctx.fillRect(v.x0, -H * 0.08, v.x1 - v.x0, H * 0.16);
      ctx.translate(0, -y);
    }
  }

  private rays(ctx: CanvasRenderingContext2D, st: number): void {
    const { W, H } = this;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < 7; i++) {
      const x = W * (0.08 + 0.14 * i + 0.04 * hash01(this.seed, i));
      const ang = 0.22 + Math.sin(st * 0.35 + i * 1.7) * 0.06;
      const w0 = W * (0.025 + 0.02 * hash01(this.seed, i + 9));
      const len = H * 1.25;
      const pulse = 0.6 + 0.4 * Math.sin(st * 0.6 + i * 2.1);
      let g = this.grads[4];
      if (!g) {
        g = ctx.createLinearGradient(0, 0, 0, len);
        g.addColorStop(0, 'rgba(190,245,255,0.2)');
        g.addColorStop(1, 'rgba(190,245,255,0)');
        this.grads[4] = g;
      }
      ctx.save();
      ctx.globalAlpha = pulse;
      ctx.translate(x, -H * 0.05);
      ctx.rotate(ang);
      ctx.beginPath();
      ctx.moveTo(-w0 / 2, 0);
      ctx.lineTo(w0 / 2, 0);
      ctx.lineTo(w0 * 1.6, len);
      ctx.lineTo(-w0 * 1.6, len);
      ctx.closePath();
      ctx.fillStyle = g;
      ctx.fill();
      ctx.restore();
    }
    // surface shimmer
    for (let i = 0; i < 3; i++) {
      ctx.beginPath();
      const y0 = H * (0.03 + i * 0.035);
      for (let x = -20; x <= W + 20; x += 40) {
        const y = y0 + Math.sin(x * 0.012 + st * (1.1 + i * 0.3) + i) * 7;
        if (x === -20) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = 'rgba(210,250,255,0.12)';
      ctx.lineWidth = 6 - i * 1.5;
      ctx.stroke();
    }
    ctx.restore();
  }

  private bubbles(ctx: CanvasRenderingContext2D, st: number): void {
    const { W, H } = this;
    ctx.save();
    ctx.lineWidth = 1.6;
    for (let i = 0; i < 26; i++) {
      const sp = 40 + hash01(this.seed, i + 40) * 70;
      const r = 3 + hash01(this.seed, i + 80) * 8;
      const span = H + 80;
      const y = H + 40 - ((hash01(this.seed, i + 120) * span + st * sp) % span);
      const x = hash01(this.seed, i + 160) * W + Math.sin(st * 1.6 + i) * 9;
      ctx.globalAlpha = 0.35 + 0.25 * hash01(this.seed, i + 200);
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.strokeStyle = '#d8fbff';
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x - r * 0.35, y - r * 0.35, r * 0.28, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
    }
    // drifting specks ("marine snow")
    ctx.fillStyle = '#cdeff5';
    for (let i = 0; i < 50; i++) {
      const x = (hash01(this.seed, i + 300) * W + st * (4 + hash01(this.seed, i + 350) * 8)) % W;
      const y = (hash01(this.seed, i + 400) * H + st * 6) % H;
      ctx.globalAlpha = 0.18 + 0.2 * hash01(this.seed, i + 450);
      ctx.fillRect(x, y, 2, 2);
    }
    ctx.restore();
  }
}
