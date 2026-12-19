// core-raf.js — a plain hand-written requestAnimationFrame + performance.now() loop with its own
// <canvas>, no CV calls at all. The runtime virtualizes rAF / performance.now / Date, so this loop
// pauses with the player, fast-forwards on seek, and renders frame-exactly in headless and export:
// the read-out below always shows exact engine times (e.g. 2.000 s at t = 2).
const canvas = document.createElement('canvas');
canvas.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;display:block;background:#05060b';
document.body.appendChild(canvas);
const ctx = canvas.getContext('2d');

function fit() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(innerWidth * dpr);
  canvas.height = Math.round(innerHeight * dpr);
}
fit();
addEventListener('resize', fit);

// Pendulum wave: pendulum n swings at (16 + n) / 24 Hz, so the whole pattern repeats every 24 s.
const N = 18;
const t0 = performance.now();
const d0 = Date.now();
let frames = 0;
let last = t0;
let spin = 0; // integrated with dt: proves the deltas are exact too

function frame(now) {
  frames++;
  const t = (performance.now() - t0) / 1000;
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  spin += dt * 0.6;

  const w = canvas.width;
  const h = canvas.height;
  const u = h / 1080; // layout unit
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, '#0b0f1f');
  g.addColorStop(1, '#05060b');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);

  // rail
  const top = h * 0.12;
  const span = Math.min(w * 0.7, h * 1.25);
  const left = (w - span) / 2;
  ctx.fillStyle = '#2b3150';
  ctx.fillRect(left - 20 * u, top - 6 * u, span + 40 * u, 12 * u);

  const maxLen = h * 0.7;
  const fMin = 16 / 24;
  for (let n = 0; n < N; n++) {
    const f = (16 + n) / 24;
    const len = maxLen * (0.55 + 0.45 * (fMin / f) * (fMin / f));
    const a = 0.34 * Math.cos(2 * Math.PI * f * t);
    const px = left + (span * (n + 0.5)) / N;
    const bx = px + Math.sin(a) * len;
    const by = top + Math.cos(a) * len;
    const hue = 200 + (n / (N - 1)) * 140;

    ctx.strokeStyle = 'rgba(190, 200, 255, 0.28)';
    ctx.lineWidth = 2 * u;
    ctx.beginPath();
    ctx.moveTo(px, top);
    ctx.lineTo(bx, by);
    ctx.stroke();

    const r = 22 * u;
    const glow = ctx.createRadialGradient(bx, by, 0, bx, by, r * 3.2);
    glow.addColorStop(0, `hsla(${hue}, 95%, 70%, 0.55)`);
    glow.addColorStop(1, `hsla(${hue}, 95%, 60%, 0)`);
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(bx, by, r * 3.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = `hsl(${hue}, 90%, 72%)`;
    ctx.beginPath();
    ctx.arc(bx, by, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // spinner integrated from rAF deltas
  const sx = w - 110 * u;
  const sy = h - 110 * u;
  ctx.strokeStyle = '#7f8cff';
  ctx.lineWidth = 6 * u;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(sx, sy, 40 * u, spin * Math.PI * 2, spin * Math.PI * 2 + Math.PI * 1.4);
  ctx.stroke();

  // read-out
  ctx.fillStyle = 'rgba(220, 226, 255, 0.85)';
  ctx.font = `600 ${30 * u}px ui-monospace, Menlo, monospace`;
  ctx.fillText(`performance.now()  ${t.toFixed(3)} s`, 60 * u, h - 120 * u);
  ctx.fillText(`Date.now() delta   ${Date.now() - d0} ms`, 60 * u, h - 78 * u);
  ctx.fillStyle = 'rgba(220, 226, 255, 0.5)';
  ctx.fillText(`rAF frames ${frames}`, 60 * u, h - 36 * u);

  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
