// Ember — a paper lantern drifts over the mountains at night. Tap (or Space) to puff hot air and
// rise. Fireflies feed the flame, storm clouds put some of it out. When it is gone, the night wins.
const { width: W, height: H } = CV.stage({ background: '#0a0f2c' });      // landscape or portrait

const SPEED = 350, STEP = 760;           // drift speed and distance between storms, in units
const game = CV.game.create({
  gravity: 1300,
  screens: { title: 'Ember', subtitle: 'Tap to rise · gather fireflies · mind the storms', overText: 'The flame went out' },
});
const stars = Array.from({ length: 90 }, () => ({ x: CV.random.float(0, W), y: CV.random.float(0, H * 0.58), r: CV.random.float(1, 3) }));
const ridges = [
  { color: '#1b2350', base: H * 0.65, height: 260, depth: 0.12 },
  { color: '#141a40', base: H * 0.78, height: 220, depth: 0.3 },
  { color: '#0b0f2b', base: H * 0.91, height: 170, depth: 0.6 },
];

// Night sky, moon and three ridges that slide by at different speeds.
CV.onDraw((ctx, t) => {
  CV.draw.sky(['#0a0f2c', '#27336e', '#6a4c82']);
  CV.draw.circle(W * 0.77, H * 0.21, 78, { fill: '#fdf1cf', glow: { color: '#fdf1cf', blur: 70 } });
  for (const s of stars) CV.draw.circle(s.x, s.y, s.r, { fill: '#ffffff', alpha: 0.35 + 0.35 * Math.sin(t * 2 + s.x) });
  ridges.forEach((ridge, layer) => {
    ctx.fillStyle = ridge.color;
    ctx.beginPath();
    ctx.moveTo(0, H);
    for (let x = 0; x <= W; x += 40) {
      const far = (x + game.camera.x * ridge.depth) / 520;
      ctx.lineTo(x, ridge.base - ridge.height * (0.5 + 0.5 * CV.noise.fbm2(far, layer * 9)));
    }
    ctx.lineTo(W, H);
    ctx.fill();
  });
}, -1500);

function drawLantern(ctx) {
  const flame = Math.max(0, game.state.flame), flicker = 1 + 0.06 * Math.sin(CV.clock.time * 19);
  ctx.fillStyle = CV.draw.radialGradient(0, 0, 10, (100 + 210 * flame) * flicker, ['rgba(255,196,104,0.5)', 'rgba(255,120,40,0)']);
  ctx.fillRect(-400, -400, 800, 800);
  const paper = CV.draw.linearGradient(0, -60, 0, 60, ['#d9482b', CV.color.mix('#7a2a2a', '#ffd27a', flame)]);
  CV.draw.roundRect(-42, -56, 84, 104, 34, { fill: paper });
  for (const x of [-20, 0, 20]) CV.draw.ellipse(0, -4, Math.abs(x) + 1, 50, 0, { stroke: 'rgba(90,20,20,0.35)', lineWidth: 3 });
  CV.draw.roundRect(-24, 44, 48, 12, 4, { fill: '#4a1d1d' });
  CV.draw.ellipse(0, 40, 9, 22 * flame * flicker + 4, 0, { fill: '#fff3c4', glow: { color: '#ffb347', blur: 24 } });
}

function drawStorm(ctx, e) {
  const { puffs, seed } = e.data, flash = Math.sin(CV.clock.time * 3 + seed) > 0.96;
  for (const p of puffs) CV.draw.circle(p.x * e.r, p.y * e.r, p.r * e.r, { fill: flash ? '#8f9be0' : '#3a4279' });
  for (const p of puffs) CV.draw.circle(p.x * e.r, p.y * e.r - 8, p.r * e.r * 0.8, { fill: flash ? '#c3ccff' : '#4d568f' });
  if (flash) CV.draw.polyline([{ x: 8, y: 20 }, { x: -18, y: e.r }, { x: 10, y: e.r }, { x: -14, y: e.r * 1.7 }], { stroke: '#ffe66d', lineWidth: 7 });
}

function storm(x, y, r) {
  const puffs = Array.from({ length: 6 }, (_, i) => ({ x: (i - 2.5) * 0.36, y: CV.random.float(-0.25, 0.2), r: CV.random.float(0.4, 0.62) }));
  const sway = CV.random.float(30, 90), seed = CV.random.float(0, 9);
  game.add({ tag: 'hazard', x, y, r, sensor: true, data: { puffs, seed }, draw: drawStorm, update: (e) => (e.y = y + sway * Math.sin(CV.clock.time * 1.3 + seed)) });
}

function firefly(x, y) {
  const seed = CV.random.float(0, 9);
  game.add({
    tag: 'pickup', x, y, r: 30, sensor: true,
    update: (e) => (e.y = y + 14 * Math.sin(CV.clock.time * 4 + seed)),
    draw: () => CV.draw.circle(0, 0, 9 + 3 * Math.sin(CV.clock.time * 9 + seed), { fill: '#f4ffb0', glow: { color: '#c9ff5e', blur: 34 } }),
  });
}

// One storm and a trail of fireflies that shows the way around it.
function stretch(x) {
  const y = CV.random.float(H * 0.26, H * 0.7), way = y > H * 0.48 ? -1 : 1;
  storm(x, y, CV.random.float(90, 130));
  if (x > 9000) storm(x + STEP / 2, y + way * 420, 70);
  for (let i = 0; i < 5; i++) firefly(x - 240 + i * 120, y + way * (250 + 50 * Math.sin((i / 4) * Math.PI)));
}

function setup() {
  game.state.flame = 1;
  let next = W * 0.25 + 1000;
  const lantern = game.add({ tag: 'player', x: W * 0.2, y: H * 0.43, w: 84, h: 112, draw: drawLantern });
  CV.controllers.flap(lantern, { flap: 520, maxFall: 620, speed: SPEED });

  lantern.on('overlap', (other) => {
    if (other.tag === 'pickup') {
      other.destroy();
      game.score += 1;
      game.state.flame = Math.min(1, game.state.flame + 0.07);
      game.burst(other.x, other.y, { kind: 'spark', color: '#d8ff7a', count: 8 });
      CV.audio?.sfx('coin', { volume: 0.3 });
    } else if (other.tag === 'hazard') {
      game.state.flame -= 0.4;
      lantern.flash('#8f9be0', 0.25);
      CV.camera.shake(14, 0.35);
      CV.audio?.sfx('thunder', { volume: 0.5 });
    }
  });

  game.onUpdate((dt) => {
    for (; next < game.camera.x + W / 2 + 1000; next += STEP) stretch(next);
    game.state.flame -= dt * (0.09 + lantern.x / 260000);        // it burns faster the further you get
    CV.hud.bar('flame', Math.max(0, game.state.flame), 1, { anchor: 'top', w: 520, h: 36, color: '#ffb347', label: 'Flame' });
    if (game.state.flame <= 0 && !lantern.destroyed) lantern.destroy();
  });
}

setup();
game.on('restart', setup);
