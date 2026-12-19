// core-timeline.js — a looping 6 s title card built only from core APIs:
// CV.timeline (labels, stagger, from, yoyo), OKLab color tweens, eases and an immediate-mode draw.
CV.stage({ aspect: '16:9', background: '#0a0c16' });
CV.duration(6);

const S = CV.current;
const pal = CV.color.palette('sunset');
const FONT = '"Inter", "Helvetica Neue", "Segoe UI", Arial, sans-serif';

// ── state the timeline animates ──
const orb = { r: 0, x: S.cx, y: S.cy - 20, color: pal[3], ring: 0, ringAlpha: 0 };
const bars = pal.slice(1).map((color, i) => ({ x: -1200, y: 150 + i * 34, w: 460 - i * 70, color, alpha: 0.95 }));
const letters = [...'MOTION'].map((ch) => ({ ch, y: 140, alpha: 0, rot: 0.25 }));
const line = { w: 0, color: pal[4] };
const sub = { alpha: 0, y: 24 };
const fade = { a: 0 };

// ── choreography ──
const tl = CV.timeline({ defaults: { duration: 0.8, ease: 'outCubic' } });
tl.to(orb, { r: 330 }, { duration: 1.4, ease: CV.ease.spring(120, 11), at: 0 })
  .fromTo(orb, { ring: 0, ringAlpha: 0.65 }, { ring: 520, ringAlpha: 0 }, { duration: 1.6, ease: 'outQuart', at: 0.15 })
  .stagger(bars, { x: 0 }, { each: 0.07, duration: 0.9, ease: 'outExpo', at: 0.2 })
  .label('title', 0.55)
  .stagger(letters, { y: 0, alpha: 1, rot: 0 }, { each: 0.06, duration: 0.9, ease: 'outBack', at: 'title' })
  .to(line, { w: 1 }, { duration: 0.9, ease: 'inOutCubic', at: 'title+=0.5' })
  .to(sub, { alpha: 1, y: 0 }, { duration: 0.7, at: '<0.25' })
  .to(orb, { color: pal[2] }, { duration: 1.1, ease: 'inOutSine', repeat: 1, yoyo: true, at: 2.1 })
  .to(line, { color: pal[3] }, { duration: 1.1, ease: 'inOutSine', repeat: 1, yoyo: true, at: 2.1 })
  .label('out', 4.7)
  .stagger(letters, { y: -90, alpha: 0 }, { each: 0.04, duration: 0.5, ease: 'inCubic', at: 'out' })
  .to(sub, { alpha: 0 }, { duration: 0.4, at: 'out' })
  .to(line, { w: 0 }, { duration: 0.5, ease: 'inCubic', at: 'out' })
  .stagger(bars, { x: 2400 }, { each: 0.05, duration: 0.7, ease: 'inQuart', at: 'out+=0.1', from: 'end' })
  .to(orb, { r: 0 }, { duration: 0.6, ease: 'inBack', at: 'out+=0.35' })
  .to(fade, { a: 1 }, { duration: 0.25, ease: 'linear', at: 5.75 });

// ── drawing (design units: 1920×1080) ──
let advances = null;
CV.onDraw((ctx, t) => {
  const W = S.width;
  const H = S.height;

  // background: vertical gradient + slow diagonal sheen
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#0a0c16');
  bg.addColorStop(1, '#1b1030');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // orb with soft glow + expanding ring
  if (orb.r > 0.5) {
    const g = ctx.createRadialGradient(orb.x, orb.y, orb.r * 0.1, orb.x, orb.y, orb.r * 1.6);
    g.addColorStop(0, CV.color.alpha(orb.color, 0.95));
    g.addColorStop(0.55, CV.color.alpha(orb.color, 0.35));
    g.addColorStop(1, CV.color.alpha(orb.color, 0));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(orb.x, orb.y, orb.r * 1.6, 0, CV.math.TAU);
    ctx.fill();
  }
  if (orb.ringAlpha > 0.01) {
    ctx.strokeStyle = CV.color.alpha(pal[2], orb.ringAlpha);
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.arc(orb.x, orb.y, orb.ring, 0, CV.math.TAU);
    ctx.stroke();
  }

  // stacked bars sliding in from the left edge
  ctx.lineCap = 'round';
  ctx.lineWidth = 18;
  for (const b of bars) {
    ctx.globalAlpha = b.alpha;
    ctx.strokeStyle = b.color;
    ctx.beginPath();
    ctx.moveTo(b.x + 140, b.y);
    ctx.lineTo(b.x + 140 + b.w, b.y);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;

  // title, letter by letter
  ctx.font = `800 230px ${FONT}`;
  ctx.textBaseline = 'alphabetic';
  if (!advances) advances = letters.map((l) => ctx.measureText(l.ch).width + 14);
  const total = advances.reduce((a, b) => a + b, 0) - 14;
  let x = S.cx - total / 2;
  const base = S.cy + 80;
  letters.forEach((l, i) => {
    if (l.alpha > 0.001) {
      ctx.save();
      ctx.globalAlpha = CV.math.clamp(l.alpha);
      ctx.translate(x + advances[i] / 2, base + l.y);
      ctx.rotate(l.rot);
      ctx.fillStyle = '#ffffff';
      ctx.shadowColor = 'rgba(0,0,0,0.45)';
      ctx.shadowBlur = 30;
      ctx.shadowOffsetY = 10;
      ctx.fillText(l.ch, -advances[i] / 2 + 7, 0);
      ctx.restore();
    }
    x += advances[i];
  });

  // underline + subtitle
  if (line.w > 0.001) {
    ctx.fillStyle = line.color;
    const lw = total * line.w;
    ctx.fillRect(S.cx - lw / 2, base + 52, lw, 10);
  }
  if (sub.alpha > 0.001) {
    ctx.globalAlpha = sub.alpha;
    ctx.fillStyle = '#d9dcf0';
    ctx.font = `500 44px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.fillText('timelines · eases · OKLab color', S.cx, base + 150 + sub.y);
    ctx.textAlign = 'start';
    ctx.globalAlpha = 1;
  }

  // corner timecode
  ctx.fillStyle = 'rgba(217,220,240,0.55)';
  ctx.font = `600 28px ui-monospace, Menlo, monospace`;
  ctx.fillText(`${t.toFixed(2)}s`, W - 170, H - 50);

  // loop seam: fade to the background colour in the last frames
  if (fade.a > 0) {
    ctx.fillStyle = CV.color.alpha('#0a0c16', fade.a);
    ctx.fillRect(0, 0, W, H);
  }
});
