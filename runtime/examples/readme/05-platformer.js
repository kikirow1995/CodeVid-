// Platformer: generated level, coins, stompable slimes, a flag to win (keyboard, touch, gamepad)
CV.stage({ background: '#7cc9f5' });
const game = CV.game.create({ screens: { title: 'Coin Hills', subtitle: 'Collect coins · reach the flag' }, lives: 3 });
const art = { hero: CV.sprites.make('hero'), slime: CV.sprites.make('slime'), coin: CV.sprites.make('coin'), flag: CV.sprites.make('flag') };
const map = CV.tilemap.create({ tileSize: 80, data: CV.tilemap.generate.platformer(90, 14, { seed: 7, difficulty: 0.4 }) });
game.useTilemap(map);                          // collisions, drawing, camera bounds
const cell = (c) => map.toWorld(c.col, c.row); // marker cells: 3 start, 4 goal, 5 coin, 6 enemy
CV.onDraw(() => CV.draw.sky(['#55b8f2', '#c4ecff']), -1500);   // backdrop under the world layer

function setup() {                             // runs again on every restart
  const s = cell(map.find(3)[0]);
  const player = game.add({ tag: 'player', x: s.x, y: s.y, w: 56, h: 76, sprite: art.hero });
  CV.controllers.platformer(player);
  for (const c of map.find(5)) game.add({ tag: 'coin', ...cell(c), r: 26, sensor: true, static: true, sprite: art.coin });
  for (const c of map.find(6)) {
    CV.ai.walker(game.add({ tag: 'enemy', ...cell(c), w: 68, h: 54, solid: false, sprite: art.slime }), { speed: 120 });
  }
  const g = cell(map.find(4)[0]);
  game.add({ tag: 'goal', x: g.x, y: g.y - 40, w: 64, h: 160, sensor: true, static: true, sprite: art.flag });

  player.on('overlap', (other, info) => {
    if (other.tag === 'coin') {
      other.destroy();
      game.score += 10;
      game.burst(other.x, other.y, { kind: 'spark', color: '#ffd23f' });
      CV.audio.sfx('coin', { volume: 0.5 });
    } else if (other.tag === 'enemy') {
      if (info.side === 'bottom' && player.vy > 0) { other.damage(1); player.vy = -900; game.score += 50; }
      else player.damage(1);
    } else if (other.tag === 'goal') game.win('Level clear!');
  });
}
setup();
game.on('restart', setup);
