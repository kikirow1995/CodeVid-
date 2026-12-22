// Last Beacon — comets are drawn to the only light in this part of space. Break them before they
// reach it and catch the crystals they leave behind: each one recharges the beacon.
// Keys: ←/→ turn, ↑ thrust, Space/X fire. Touch: drag the stick to steer, plus a fire button.
const { width: W, height: H } = CV.stage({ background: '#050a1c' });      // landscape or portrait

const CENTER = { x: W / 2, y: H * 0.52 }, FULL = 6;
const game = CV.game.create({
  screens: { title: 'Last Beacon', subtitle: 'Break the comets · catch crystals · keep the light on' },
  lives: 1, buttons: ['fire'],
});
CV.input.bind('fire', ['Space', 'KeyX', 'KeyJ', 'Enter', 'Pad:A', 'Pad:B']);
const shipSprite = CV.sprites.make('ship', { color: '#9be7ff', accent: '#ffb454' });
const stars = Array.from({ length: 160 }, () => ({ x: CV.random.float(0, W), y: CV.random.float(0, H), r: CV.random.float(0.8, 2.6) }));

CV.onDraw((ctx, t) => {
  CV.draw.sky(['#050a1c', '#10204a']);
  for (const s of stars) CV.draw.circle(s.x, s.y, s.r, { fill: '#ffffff', alpha: 0.4 + 0.4 * Math.sin(t * 1.6 + s.x) });
}, -1500);

// The beacon: a tower on a small asteroid, with two beams that fade as it loses power.
function drawBeacon(ctx, e) {
  const power = e.health / e.maxHealth, t = CV.clock.time;
  ctx.save();
  ctx.translate(0, -34);
  ctx.globalCompositeOperation = 'lighter';
  for (const turn of [0, Math.PI]) {
    ctx.save();
    ctx.rotate(t * 0.7 + turn);
    ctx.fillStyle = CV.draw.linearGradient(0, 0, 900, 0, [`rgba(255,226,140,${0.1 + 0.3 * power})`, 'rgba(255,226,140,0)']);
    ctx.beginPath();
    ctx.moveTo(0, 0); ctx.lineTo(900, -130); ctx.lineTo(900, 130);
    ctx.fill();
    ctx.restore();
  }
  ctx.restore();
  CV.draw.ellipse(0, 78, 96, 40, 0, { fill: '#39466f' });
  CV.draw.ellipse(-14, 68, 76, 26, 0, { fill: '#4d5c8c' });
  CV.draw.polygon([{ x: -26, y: 72 }, { x: 26, y: 72 }, { x: 17, y: -20 }, { x: -17, y: -20 }], { fill: '#e9edf7' });
  CV.draw.rect(-22, 26, 44, 16, { fill: '#e4572e' });
  CV.draw.circle(0, -34, 22, { fill: CV.color.mix('#4a4a5e', '#ffe9a8', power), glow: { color: '#ffd166', blur: 20 + 60 * power } });
}

// An icy head with a tail that streams away from the way it flies.
function drawComet(ctx, e) {
  ctx.rotate(Math.atan2(e.vy, e.vx));
  ctx.fillStyle = CV.draw.linearGradient(0, 0, -e.r * 5, 0, ['rgba(140,220,255,0.75)', 'rgba(120,120,255,0)']);
  ctx.beginPath();
  ctx.moveTo(0, -e.r * 0.9); ctx.lineTo(-e.r * 5, 0); ctx.lineTo(0, e.r * 0.9);
  ctx.fill();
  CV.draw.circle(0, 0, e.r, { fill: '#bfeaff', glow: { color: '#62c8ff', blur: 26 } });
  CV.draw.circle(e.r * 0.2, -e.r * 0.2, e.r * 0.6, { fill: '#ffffff', alpha: 0.7 });
}

const drawCrystal = (ctx, e) => {
  ctx.rotate(CV.clock.time * 2 + e.data.seed);
  CV.draw.polygon([{ x: 0, y: -26 }, { x: 15, y: 0 }, { x: 0, y: 26 }, { x: -15, y: 0 }], { fill: '#7affd4', stroke: '#e8fff8', lineWidth: 3, glow: { color: '#2effb8', blur: 22 } });
};

function setup() {
  const beacon = game.add({ tag: 'beacon', ...CENTER, r: 78, static: true, sensor: true, health: FULL, z: -1, draw: drawBeacon });
  const ship = game.add({ tag: 'player', x: W / 2, y: H * 0.24, w: 104, h: 86, health: 3, rotation: -Math.PI / 2, sprite: shipSprite });
  CV.controllers.ship(ship, { thrust: 1300, turn: 4.6, drag: 1, wrap: false });
  let seconds = 0, nextComet = 1, cooldown = 0;

  function comet() {
    const from = CV.random.float(0, Math.PI * 2), big = CV.random.chance(0.3);
    const dx = Math.cos(from) * (W / 2 + 300), dy = Math.sin(from) * (H / 2 + 300);
    const speed = (105 + seconds * 1.6) / Math.hypot(dx, dy);        // straight for the beacon
    const c = game.add({
      tag: 'comet', x: CENTER.x + dx, y: CENTER.y + dy, r: big ? 58 : 36, health: big ? 3 : 1,
      sensor: true, outOfBounds: 'none', draw: drawComet,
      vx: -dx * speed, vy: -dy * speed,
    });
    c.on('destroy', (_, { reason }) => {
      if (reason !== 'health') return;
      game.score += big ? 30 : 10;
      game.burst(c.x, c.y, { kind: 'spark', color: ['#dff6ff', '#62c8ff'], count: 22 });
      CV.audio?.sfx('glass', { volume: 0.35 });
      for (let i = 0; i < (big ? 2 : 1); i++) {
        game.add({ tag: 'crystal', x: c.x + i * 40, y: c.y, r: 30, sensor: true, life: 8, vx: CV.random.float(-50, 50), vy: CV.random.float(-50, 50), data: { seed: i }, draw: drawCrystal });
      }
    });
    c.on('overlap', (o) => {
      if (o !== beacon && o !== ship) return;
      o.damage(1, c);
      game.burst(c.x, c.y, { kind: 'pop', color: '#bfeaff', count: 16 });
      c.destroy();
    });
  }

  beacon.on('damage', () => { CV.camera.shake(18, 0.4); CV.audio?.sfx('impact', { volume: 0.6 }); });
  beacon.on('destroy', () => game.over('The light went out'));
  ship.on('overlap', (o) => {
    if (o.tag !== 'crystal') return;
    o.destroy();
    game.score += 5;
    beacon.health = Math.min(FULL, beacon.health + 1);
    CV.hud.popup('+ light', o.x, o.y, { color: '#7affd4' });
    CV.audio?.sfx('powerup', { volume: 0.3 });
  });

  game.onUpdate((dt) => {
    seconds += dt;
    nextComet -= dt;
    cooldown -= dt;
    if (nextComet <= 0) {
      nextComet = Math.max(0.55, 2.1 - seconds * 0.02);
      comet();
    }
    if (CV.input.action('fire') && cooldown <= 0) {
      cooldown = 0.2;
      const dx = Math.cos(ship.rotation), dy = Math.sin(ship.rotation);
      const bolt = game.add({
        tag: 'bullet', x: ship.x + dx * 60, y: ship.y + dy * 60, r: 14, life: 1, vx: dx * 1500 + ship.vx, vy: dy * 1500 + ship.vy,
        draw: () => CV.draw.circle(0, 0, 11, { fill: '#fff2c9', glow: { color: '#ffb454', blur: 24 } }),
      });
      bolt.on('overlap', (o) => {
        if (o.tag !== 'comet' || bolt.destroyed) return;
        bolt.destroy();
        o.damage(1, bolt);
      });
      CV.audio?.sfx('laser', { volume: 0.18 });
    }
    CV.hud.bar('beacon', beacon.health, FULL, { anchor: 'bottom', w: 520, h: 36, color: '#ffd166', label: 'Beacon' });
  });
}

setup();
game.on('restart', setup);
