// Endless runner — the dog runs by itself: tap / Space to jump (hold = higher), swipe down / ↓
// to slide under bats. Crates and pits end the run; coins score.
CV.stage({ background: '#ffcf99' });

const game = CV.game.create({ screens: { title: 'Dash Dog', subtitle: 'Jump crates · slide under bats · grab coins' } });
const art = { dog: CV.sprites.make('dog'), crate: CV.sprites.make('crate'), coin: CV.sprites.make('coin'), bat: CV.sprites.make('bat') };
const FLOOR = 880;

CV.onDraw((ctx) => {
  CV.draw.sky(['#ff9e7a', '#ffd9a8']);
  ctx.fillStyle = '#fff3c4';
  ctx.beginPath();
  ctx.arc(1450, 330, 130, 0, Math.PI * 2);
  ctx.fill();
  const cam = CV.camera.x;
  for (const [k, color, h, w] of [[0.1, '#e0887a', 330, 520], [0.25, '#b9636b', 230, 360]]) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(0, 1080);
    for (let x = -w; x < 1920 + w; x += w / 2) {
      const i = Math.floor((x + cam * k) / (w / 2));
      const px = x - ((cam * k) % (w / 2));
      ctx.lineTo(px, FLOOR - h * (0.55 + 0.45 * Math.abs(Math.sin(i * 12.9898) % 1)));
    }
    ctx.lineTo(1920, 1080);
    ctx.fill();
  }
}, -1500);

function drawGround(ctx, e) {
  ctx.fillStyle = '#8a5a3b';
  ctx.fillRect(-e.w / 2, -e.h / 2, e.w, e.h);
  ctx.fillStyle = '#6fcf5c';
  ctx.fillRect(-e.w / 2, -e.h / 2, e.w, 26);
  ctx.fillStyle = '#4fae45';
  ctx.fillRect(-e.w / 2, -e.h / 2 + 26, e.w, 8);
  ctx.fillStyle = 'rgba(0,0,0,0.12)';
  for (let x = -e.w / 2 + 40; x < e.w / 2; x += 120) ctx.fillRect(x, -e.h / 2 + 60, 46, 14);
}

function setup() {
  const player = game.add({ tag: 'player', x: 300, y: FLOOR - 50, w: 104, h: 84, sprite: art.dog });
  CV.controllers.runner(player, { speed: 720, accelerate: 9 });
  const rng = CV.rng(5);
  let nextX = -400;

  function build(upTo) {
    while (nextX < upTo) {
      const len = rng.int(9, 16) * 100;
      game.add({ tag: 'ground', x: nextX + len / 2, y: FLOOR + 100, w: len, h: 200, static: true, draw: drawGround });
      for (let x = nextX + 700; x < nextX + len - 400; x += rng.int(6, 9) * 100) {
        if (nextX < 600) break;
        if (rng.chance(0.55)) game.add({ tag: 'crate', x, y: FLOOR - 45, w: 90, h: 90, static: true, sprite: art.crate });
        else game.add({ tag: 'bat', x, y: FLOOR - 112, w: 90, h: 60, static: true, sensor: true, sprite: art.bat });
        for (let i = 0; i < 3; i++) game.add({ tag: 'coin', x: x - 100 + i * 100, y: FLOOR - 270 - Math.sin((i / 2) * Math.PI) * 60, r: 26, sensor: true, static: true, sprite: art.coin });
      }
      nextX += len + (nextX > 600 && rng.chance(0.45) ? rng.int(2, 3) * 100 : 0);
    }
  }
  build(4000);

  game.onUpdate(() => {
    build(player.x + 3000);
    CV.hud.text('distance', `${Math.floor(player.x / 100)} m`, { anchor: 'top', size: 44 });
  });
  player.on('overlap', (other) => {
    if (other.tag === 'coin') {
      other.destroy();
      game.score += 1;
      CV.audio?.sfx('coin', { volume: 0.4 });
    } else if (other.tag === 'bat') {
      player.destroy();
    }
  });
  player.on('collide', (other, info) => {
    if (other && other.tag === 'crate' && info.side !== 'bottom') player.destroy();
  });
}

setup();
game.on('restart', setup);
