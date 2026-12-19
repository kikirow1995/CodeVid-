// Platformer — generated level, coins, stompable slimes, flag to win, 3 lives.
// Keys: ←/→ or A/D to run, Space/↑ to jump (hold for higher). Touch: ◀ ▶ + jump button.
CV.stage({ background: '#7cc9f5' });

const game = CV.game.create({
  screens: { title: 'Coin Hills', subtitle: 'Collect coins · stomp slimes · reach the flag' },
  lives: 3,
});
const art = {
  hero: CV.sprites.make('hero'),
  slime: CV.sprites.make('slime'),
  coin: CV.sprites.make('coin'),
  flag: CV.sprites.make('flag'),
  cloud: CV.sprites.make('cloud'),
};

// One generated level (same seed ⇒ same level every restart).
const map = CV.tilemap.create({ tileSize: 80, data: CV.tilemap.generate.platformer(110, 14, { seed: 11, difficulty: 0.45 }) });
game.useTilemap(map);
const at = (cell) => map.toWorld(cell.col, cell.row);

// Parallax backdrop: sky gradient, far hills, near hills, drifting clouds.
CV.onDraw((ctx) => {
  CV.draw.sky(['#55b8f2', '#c4ecff']);
  const cam = CV.camera.x;
  const hills = [[0.12, '#a5dca0', 260, 300], [0.3, '#74c27a', 190, 200]];
  for (const [k, color, r, lift] of hills) {
    ctx.fillStyle = color;
    const span = r * 2.6;
    for (let i = -1; i < 1920 / span + 2; i++) {
      const x = i * span - ((cam * k) % span);
      ctx.beginPath();
      ctx.ellipse(x, 1080 - lift + r * 0.6, r * 1.4, r, 0, Math.PI, 0);
      ctx.fill();
    }
    ctx.fillRect(0, 1080 - lift + r * 0.6, 1920, lift);
  }
  for (let i = 0; i < 4; i++) {
    const x = ((i * 640 - cam * 0.06 + CV.clock.time * 12) % 2400) - 200;
    ctx.drawImage(art.cloud.canvas, 0, 0, art.cloud.frameWidth, art.cloud.frameHeight, x, 90 + (i % 2) * 110, 240, 120);
  }
}, -1500);

function setup() {
  const start = at(map.find(3)[0]);
  const player = game.add({ tag: 'player', x: start.x, y: start.y, w: 56, h: 76, sprite: art.hero });
  CV.controllers.platformer(player);

  for (const cell of map.find(5)) {
    const p = at(cell);
    game.add({ tag: 'coin', x: p.x, y: p.y, r: 26, sensor: true, static: true, sprite: art.coin });
  }
  for (const cell of map.find(6)) {
    const p = at(cell);
    const slime = game.add({ tag: 'enemy', x: p.x, y: p.y, w: 68, h: 54, solid: false, sprite: art.slime });
    CV.ai.walker(slime, { speed: 120 });
  }
  const goal = at(map.find(4)[0]);
  game.add({ tag: 'goal', x: goal.x, y: goal.y - 40, w: 64, h: 160, sensor: true, static: true, sprite: art.flag });

  player.on('overlap', (other, info) => {
    if (other.tag === 'coin') {
      other.destroy();
      game.score += 10;
      CV.hud.popup('+10', other.x, other.y - 30);
      CV.audio?.sfx('coin', { volume: 0.5 });
    } else if (other.tag === 'enemy') {
      if (info.side === 'bottom' && player.vy > 0) {
        other.damage(1); // stomp!
        player.vy = -900;
        game.score += 50;
        CV.hud.popup('+50', other.x, other.y - 40, { color: '#ffd23f' });
      } else {
        player.damage(1);
      }
    } else if (other.tag === 'goal') {
      game.win('Level clear!');
    }
  });
}

setup();
game.on('restart', setup);
