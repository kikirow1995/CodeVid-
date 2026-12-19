// Space rocks — ←/→ turn, ↑ thrust, Space/X fire (touch: drag the stick to steer + fire button).
// Big rocks split in two; clear every wave. Screen edges wrap around.
CV.stage({ background: '#060814' });

const game = CV.game.create({ screens: { title: 'Rock Breaker', subtitle: 'Blast the asteroids · clear every wave' }, lives: 3, buttons: ['fire'] });
CV.input.bind('fire', ['Space', 'KeyX', 'KeyJ', 'Enter', 'Pad:A', 'Pad:B']);
const art = {
  ship: CV.sprites.make('ship'),
  rocks: [1, 2, 3].map((seed) => CV.sprites.make('asteroid', { seed })),
  bolt: CV.sprites.make('bullet', { color: '#ff7ad9' }),
};

// Starfield: seeded positions, twinkling and a slow parallax drift.
const stars = Array.from({ length: 160 }, (_, i) => ({ x: CV.random.float(0, 1920), y: CV.random.float(0, 1080), s: CV.random.float(1, 3.2), p: i }));
CV.onDraw((ctx) => {
  CV.draw.sky(['#060814', '#151a3a']);
  const t = CV.clock.time;
  for (const st of stars) {
    ctx.globalAlpha = 0.45 + 0.55 * Math.abs(Math.sin(t * 1.3 + st.p));
    ctx.fillStyle = st.p % 7 ? '#ffffff' : '#9fd8ff';
    ctx.fillRect((st.x - t * st.s * 6 + 1920) % 1920, st.y, st.s, st.s);
  }
  ctx.globalAlpha = 1;
}, -1500);

function rock(x, y, r, wave) {
  const a = CV.random.float(0, Math.PI * 2), speed = CV.random.float(90, 170) + wave * 20;
  const spin = CV.random.float(-1.5, 1.5);
  return game.add({
    tag: 'rock', x, y, r, vx: Math.cos(a) * speed, vy: Math.sin(a) * speed, sensor: true, outOfBounds: 'wrap',
    sprite: CV.random.pick(art.rocks), rotation: a, update: (e, dt) => (e.rotation += spin * dt),
  });
}

function setup() {
  const player = game.add({ tag: 'player', x: 960, y: 540, w: 116, h: 96, sprite: art.ship, rotation: -Math.PI / 2 });
  CV.controllers.ship(player, { thrust: 1200, turn: 4.4 });
  let wave = 0, cooldown = 0;

  function nextWave() {
    wave += 1;
    CV.hud.message(`Wave ${wave}`, 1.4);
    for (let i = 0; i < 2 + wave; i++) {
      const edge = i % 2 ? { x: CV.random.float(0, 1920), y: -60 } : { x: -60, y: CV.random.float(0, 1080) };
      rock(edge.x, edge.y, 90, wave);
    }
  }
  nextWave();

  game.onUpdate((dt) => {
    cooldown -= dt;
    if (CV.input.action('fire') && cooldown <= 0) {
      cooldown = 0.18;
      const dx = Math.cos(player.rotation), dy = Math.sin(player.rotation);
      const bolt = game.add({
        tag: 'bullet', x: player.x + dx * 64, y: player.y + dy * 64, r: 16, sensor: true, life: 0.9, outOfBounds: 'wrap',
        vx: dx * 1500 + player.vx, vy: dy * 1500 + player.vy, rotation: player.rotation, sprite: art.bolt,
      });
      bolt.on('overlap', (o) => {
        if (o.tag !== 'rock' || o.destroyed) return;
        bolt.destroy();
        o.destroy();
        game.score += o.r > 60 ? 20 : o.r > 35 ? 50 : 100;
        game.burst(o.x, o.y, { kind: 'pop', color: ['#c9b8a8', '#8f8178'], count: 18, size: o.r * 0.25 });
        CV.audio?.sfx('explosion', { volume: 0.35 });
        if (o.r > 35) for (let k = 0; k < 2; k++) rock(o.x, o.y, o.r * 0.58, wave);
      });
      CV.audio?.sfx('laser', { volume: 0.2 });
    }
    if (!game.find('rock').length) nextWave();
  });
  player.on('overlap', (o) => {
    if (o.tag === 'rock') player.damage(1, o);
  });
}

setup();
game.on('restart', setup);
