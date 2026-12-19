// gfx-camera — CV.camera on a 5200-unit-wide world: follow with lerp + lead, zoom/rotation tweens,
// shake on impact, bounds clamping at the world edges, parallax background and toScreen() labels.
CV.stage({ background: '#060714' });
CV.duration(10);

const D = CV.draw;
const cam = CV.camera;
const WORLD_W = 5200;
const GROUND = 880;

// ── deterministic scenery (computed once; no per-frame allocation) ──
const rng = CV.rng('camera-demo');
const terrain = [];
for (let x = -400; x <= WORLD_W + 400; x += 40) {
  terrain.push({ x, y: GROUND + Math.sin(x * 0.0021) * 60 + Math.sin(x * 0.0057 + 1.3) * 26 });
}
terrain.push({ x: WORLD_W + 400, y: 1600 }, { x: -400, y: 1600 });
const ridge = [];
for (let x = 0; x <= 4200; x += 60) {
  ridge.push({ x, y: 640 - Math.abs(Math.sin(x * 0.0019)) * 220 - Math.sin(x * 0.0071) * 40 });
}
ridge.push({ x: 4200, y: 1200 }, { x: 0, y: 1200 });
const stars = Array.from({ length: 140 }, () => ({ x: rng.float(0, 2600), y: rng.float(0, 620), r: rng.float(0.8, 2.6) }));
const beacons = Array.from({ length: 12 }, (_, i) => 380 + i * 400);

// the comet flies the length of the world (position is a pure function of time)
const comet = CV.node(() => {
  D.circle(0, 0, 26, { fill: '#ffffff', glow: { color: '#7fd0ff', blur: 60 } });
  D.circle(0, 0, 14, { fill: '#e8f7ff' });
}, { layer: 'world', z: 5 });
const flight = (t) => {
  const u = CV.ease.inOutSine(Math.min(1, t / 9.4));
  return { x: 260 + (WORLD_W - 520) * u, y: 470 + Math.sin(t * 2.1) * 170 };
};
comet.update = (dt, t) => {
  const p = flight(t);
  comet.x = p.x;
  comet.y = p.y;
};
const trail = CV.particles('trail', { layer: 'world', z: 4 });
trail.follow(comet);

// ── background layer: sky + parallax (reads the camera, so it scrolls slower than the world) ──
CV.node(() => {
  D.sky(['#070a24', '#1a1450', '#4a2266']);
  const px = (cam.x - 960) * 0.12;
  for (const s of stars) {
    const x = (((s.x - px) % 2600) + 2600) % 2600 - 340;
    D.circle(x, s.y, s.r, { fill: 'rgba(255,255,255,0.8)' });
  }
  D.with({ x: -(cam.x - 960) * 0.35 - 200 }, () => {
    D.polygon(ridge, { fill: '#2a1b55' });
  });
}, { layer: 'background' });

// ── world layer: ground, beacons that light up as the comet passes, a crystal to hit ──
CV.node(() => {
  D.polygon(terrain, { fill: D.linearGradient(0, GROUND - 80, 0, 1300, ['#1b1840', '#0a0a1c']) });
  D.polyline(terrain.slice(0, -2), { stroke: '#8f7bff', lineWidth: 4, glow: { color: '#8f7bff', blur: 18 } });
  for (const bx of beacons) {
    const by = GROUND + Math.sin(bx * 0.0021) * 60 + Math.sin(bx * 0.0057 + 1.3) * 26;
    const near = Math.max(0, 1 - Math.abs(comet.x - bx) / 420);
    D.rect(bx - 4, by - 150, 8, 150, { fill: '#3b3470' });
    D.circle(bx, by - 160, 14 + near * 10, { fill: near > 0.05 ? '#ffd166' : '#5a4f99', glow: near > 0.05 ? { color: '#ffb347', blur: 50 * near } : undefined });
  }
}, { layer: 'world' });

const HIT = 4.4;
const hitAt = flight(HIT);
const crystal = CV.node((ctx, t) => {
  if (t >= HIT) return;
  D.star(0, 0, 4, 46, 16, { fill: '#7af0ff', glow: { color: '#3fd7ff', blur: 40 } });
}, { layer: 'world', x: hitAt.x, y: hitAt.y, z: 3 });
crystal.update = (dt, t) => {
  crystal.rotation = t * 1.4;
};
const boom = CV.particles('explosion', { x: hitAt.x, y: hitAt.y, layer: 'world', z: 6, autoStart: false });
CV.after(HIT, () => {
  boom.burst();
  cam.shake(48, 0.8);
});

// ── the camera: follow with a lead, clamp to the world, zoom/tilt on a timeline ──
cam.bounds = { x: 0, y: -260, w: WORLD_W, h: 1500 };
cam.follow(comet, 0.07, { x: 240, y: 40 });
CV.timeline()
  .to(cam, { zoom: 1.55 }, { at: 1.2, duration: 1.5, ease: 'inOutCubic' })
  .to(cam, { zoom: 1.15 }, { at: HIT - 0.4, duration: 0.25, ease: 'outCubic' })
  .to(cam, { zoom: 0.72, rotation: -0.05 }, { at: 5.6, duration: 1.6, ease: 'inOutCubic' })
  .to(cam, { zoom: 1, rotation: 0 }, { at: 8.0, duration: 1.2, ease: 'inOutCubic' });

// ── ui layer (never moves with the camera): title, readout, mini-map, a label pinned via toScreen ──
CV.node(() => {
  D.text('CV.camera', 64, 64, { size: 54, weight: 800 });
  D.text('follow · zoom · rotation · shake · bounds', 64, 128, { size: 28, color: 'rgba(255,255,255,0.7)' });
  D.text(`x ${cam.x.toFixed(0)}   zoom ${cam.zoom.toFixed(2)}`, 1856, 64, { size: 28, align: 'right', font: CV.fonts.stacks.mono, color: '#9fb4ff' });

  const p = cam.toScreen(comet);
  D.text('comet', p.x, p.y - 64 * cam.zoom - 20, { size: 26, weight: 700, align: 'center', color: '#bfe6ff', shadow: { color: '#000', blur: 8 } });

  const mx = 1416;
  const my = 980;
  const mw = 440;
  D.roundRect(mx, my, mw, 36, 10, { fill: 'rgba(10,12,30,0.7)', stroke: 'rgba(255,255,255,0.25)', lineWidth: 2 });
  const vw = (1920 / cam.zoom / WORLD_W) * mw;
  const vx = mx + ((cam.x - 960 / cam.zoom) / WORLD_W) * mw;
  D.roundRect(Math.max(mx, vx), my + 4, Math.min(vw, mw), 28, 7, { fill: 'rgba(143,123,255,0.45)' });
  D.circle(mx + (comet.x / WORLD_W) * mw, my + 18, 6, { fill: '#fff' });
}, { layer: 'ui' });
