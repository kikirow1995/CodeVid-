// core-noise.js — a seeded flow field: 2,400 particles drift along evolving fBm noise and leave
// glowing trails (autoClear:false + a translucent fade each frame). Everything comes from CV.noise
// and CV.rng, so two runs with the same seed produce identical frames.
CV.stage({ aspect: '16:9', background: '#07060d', autoClear: false });
CV.duration(8);

const S = CV.current;
const rng = CV.rng('flow-field');
const N = 2400;
const BUCKETS = 8;
const SPEED = 150; // design units per second
const ramp = CV.color.ramp(['#2a1b6e', '#6d3ae0', '#ff4f9a', '#ffb36b', '#fff4cf']);
const inks = Array.from({ length: BUCKETS }, (_, i) => CV.color.alpha(ramp(i / (BUCKETS - 1)), 0.5));

const x = new Float32Array(N);
const y = new Float32Array(N);
const px = new Float32Array(N);
const py = new Float32Array(N);
const life = new Float32Array(N);
const ink = new Uint8Array(N);

function spawn(i) {
  x[i] = px[i] = rng.float(-40, S.width + 40);
  y[i] = py[i] = rng.float(-40, S.height + 40);
  life[i] = rng.float(1.5, 6);
  // colour by where the particle is born: a diagonal sweep through the ramp
  const u = CV.math.clamp((x[i] / S.width) * 0.55 + (y[i] / S.height) * 0.45);
  ink[i] = Math.min(BUCKETS - 1, Math.floor(u * BUCKETS));
}
for (let i = 0; i < N; i++) spawn(i);

// Simulation runs in update (also while fast-forwarding / seeking), drawing only connects the dots.
CV.onUpdate((dt, t) => {
  const z = t * 0.07;
  for (let i = 0; i < N; i++) {
    px[i] = x[i];
    py[i] = y[i];
    const a = CV.noise.fbm3(x[i] * 0.0011, y[i] * 0.0011, z, 3) * Math.PI * 2.4;
    x[i] += Math.cos(a) * SPEED * dt;
    y[i] += Math.sin(a) * SPEED * dt;
    life[i] -= dt;
    if (life[i] <= 0 || x[i] < -60 || y[i] < -60 || x[i] > S.width + 60 || y[i] > S.height + 60) spawn(i);
  }
});

let painted = false;
CV.onDraw((ctx, t, dt) => {
  if (!painted) {
    ctx.fillStyle = '#07060d';
    ctx.fillRect(0, 0, S.width, S.height);
    painted = true;
  }
  if (dt <= 0) return; // paused re-render: keep the picture (redrawing would brighten it)
  // fade the previous frames a little (same trail length at 30 or 120 fps): trails
  const fade = 1 - Math.pow(1 - 0.075, dt * 30);
  ctx.fillStyle = `rgba(7, 6, 13, ${fade.toFixed(4)})`;
  ctx.fillRect(0, 0, S.width, S.height);

  ctx.globalCompositeOperation = 'lighter';
  ctx.lineWidth = 2.2;
  ctx.lineCap = 'butt'; // round caps would overlap into bright dots under 'lighter'
  for (let b = 0; b < BUCKETS; b++) {
    ctx.strokeStyle = inks[b];
    ctx.beginPath();
    for (let i = 0; i < N; i++) {
      if (ink[i] !== b) continue;
      ctx.moveTo(px[i], py[i]);
      ctx.lineTo(x[i], y[i]);
    }
    ctx.stroke();
  }
});

// Overlay text is drawn on the display canvas, so it never smears into the trails.
CV.on('overlay', (ctx, t) => {
  ctx.fillStyle = 'rgba(255, 244, 207, 0.8)';
  ctx.font = '600 34px "Inter", "Helvetica Neue", Arial, sans-serif';
  ctx.fillText('CV.noise · fbm3 flow field', 80, S.height - 80);
  ctx.fillStyle = 'rgba(255, 244, 207, 0.45)';
  ctx.font = '500 24px ui-monospace, Menlo, monospace';
  ctx.fillText(`seed ${CV.random.seed} · ${t.toFixed(2)}s`, 80, S.height - 40);
});
