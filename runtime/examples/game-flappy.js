// Flappy — tap (or Space) to flap through the pipes. One life; your best score is saved.
CV.stage({ background: '#6cc6e8' });

const game = CV.game.create({ screens: { title: 'Flappy Finch', subtitle: 'Tap to flap · dodge the pipes' } });
const bird = CV.sprites.make('bird', { color: '#ffcf3f' });
const cloud = CV.sprites.make('cloud');
const SPEED = 380, GAP = 345, GROUND = 960;

// Sky, drifting clouds and a scrolling striped ground (all pure functions of time).
CV.onDraw((ctx) => {
  CV.draw.sky(['#4fb4e6', '#bfeaf7']);
  const t = CV.clock.time;
  for (let i = 0; i < 5; i++) {
    const x = 1920 - ((t * (30 + i * 8) + i * 520) % 2300);
    ctx.drawImage(cloud.canvas, 0, 0, cloud.frameWidth, cloud.frameHeight, x, 80 + (i % 3) * 120, 200 + i * 20, 100 + i * 10);
  }
  ctx.fillStyle = '#8bd36b';
  ctx.fillRect(0, GROUND, 1920, 26);
  ctx.fillStyle = '#ddc27a';
  ctx.fillRect(0, GROUND + 26, 1920, 1080 - GROUND);
  ctx.fillStyle = '#c9ab5f';
  const off = game.paused || game.isOver ? 0 : (t * SPEED) % 80;
  for (let x = -off; x < 1920; x += 80) ctx.fillRect(x, GROUND + 26, 40, 16);
}, -1500);

// Green pipe with a lip at the gap end.
function drawPipe(ctx, e) {
  const w = e.w, h = e.h, top = e.data.top;
  const g = ctx.createLinearGradient(-w / 2, 0, w / 2, 0);
  g.addColorStop(0, '#3f9e3a'); g.addColorStop(0.35, '#8be06f'); g.addColorStop(1, '#2f7a2b');
  ctx.fillStyle = g;
  ctx.fillRect(-w / 2 + 8, -h / 2, w - 16, h);
  const ly = top ? h / 2 - 56 : -h / 2;
  ctx.fillRect(-w / 2, ly, w, 56);
  ctx.strokeStyle = '#1e4d1b';
  ctx.lineWidth = 5;
  ctx.strokeRect(-w / 2 + 8, -h / 2, w - 16, h);
  ctx.strokeRect(-w / 2, ly, w, 56);
}

function spawnPipes(x) {
  const center = 300 + CV.random.next() * (GROUND - 600);
  const topH = center - GAP / 2, botY = center + GAP / 2;
  game.add({ tag: 'pipe', x, y: topH / 2, w: 150, h: topH, static: true, vx: -SPEED, draw: drawPipe, data: { top: true } });
  game.add({ tag: 'pipe', x, y: (botY + GROUND) / 2, w: 150, h: GROUND - botY, static: true, vx: -SPEED, draw: drawPipe, data: { top: false } });
}

function setup() {
  const player = game.add({ tag: 'player', x: 560, y: 460, w: 100, h: 76, sprite: bird });
  CV.controllers.flappy(player, { flap: 860 });
  game.add({ tag: 'ground', x: 960, y: GROUND + 60, w: 1920, h: 120, static: true, draw: () => {} });
  spawnPipes(1500);
  let timer = 1.6;
  game.onUpdate((dt) => {
    timer -= dt;
    if (timer <= 0) {
      timer = 1.55;
      spawnPipes(2100);
    }
    for (const pipe of game.find('pipe')) {
      if (pipe.data.top && !pipe.data.scored && pipe.x + pipe.w / 2 < player.x - player.w / 2) {
        pipe.data.scored = true;
        game.score += 1;
        CV.audio?.sfx('coin', { volume: 0.4 });
      }
    }
  });
  player.on('collide', () => {
    if (player.destroyed) return;
    CV.audio?.sfx('hit');
    player.destroy();
  });
}

setup();
game.on('restart', setup);
