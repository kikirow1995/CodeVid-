// Top-down dungeon — skeletons hunt you through the corridors (A* paths); shoot them,
// grab gems, find the stairs. Keys: arrows/WASD move, X/J/Enter fire. Touch: stick + fire.
CV.stage({ background: '#120e1a' });

const game = CV.game.create({
  screens: { title: 'Dungeon Dash', subtitle: 'Shoot skeletons · grab gems · find the stairs' },
  lives: 3,
  buttons: ['fire'],
});
const map = CV.tilemap.create({ tileSize: 128, data: CV.tilemap.generate.dungeon(40, 28, { rooms: 10, seed: 4 }) });
game.useTilemap(map);
const at = (cell) => map.toWorld(cell.col, cell.row);
const art = {
  hero: CV.sprites.make('knight'),
  skeleton: CV.sprites.make('skeleton'),
  gem: CV.sprites.make('gem', { color: '#ff5fd2' }),
  bolt: CV.sprites.make('bullet', { color: '#7df9ff' }),
};

function setup() {
  const start = at(map.find(3)[0]);
  const player = game.add({ tag: 'player', x: start.x, y: start.y, w: 84, h: 100, health: 5, sprite: art.hero });
  CV.controllers.topdown(player, { speed: 640 });
  let aim = { x: 1, y: 0 };
  let cooldown = 0;

  // Enemies and gems on floor cells away from the start (seeded ⇒ same layout every run).
  const rng = CV.rng(9);
  const floor = map.find(0);
  for (let i = 0; i < 60; i++) {
    const p = at(rng.pick(floor));
    if (Math.hypot(p.x - start.x, p.y - start.y) < 1100) continue;
    if (i % 3 === 0) {
      const skel = game.add({ tag: 'enemy', x: p.x, y: p.y, w: 80, h: 96, health: 2, sprite: art.skeleton });
      CV.ai.chase(skel, player, { speed: 290, range: 1100 });
      skel.on('destroy', (_o, info) => {
        if (info.reason === 'health') game.score += 15;
      });
    } else if (i % 3 === 1) {
      game.add({ tag: 'gem', x: p.x, y: p.y, r: 34, sensor: true, static: true, sprite: art.gem });
    }
  }
  const exit = at(map.find(4)[0]);
  game.add({ tag: 'exit', x: exit.x, y: exit.y, w: 90, h: 90, sensor: true, static: true, draw: () => {} });

  player.on('overlap', (other) => {
    if (other.tag === 'gem') {
      other.destroy();
      game.score += 25;
      CV.hud.popup('+25', other.x, other.y - 30, { color: '#ff9ff3' });
      CV.audio?.sfx('pickup', { volume: 0.5 });
    } else if (other.tag === 'enemy') {
      player.damage(1, other);
    } else if (other.tag === 'exit') {
      game.win('You escaped!');
    }
  });

  game.onUpdate((dt) => {
    const ax = CV.input.axis('x'), ay = CV.input.axis('y');
    const len = Math.hypot(ax, ay);
    if (len > 0.3) aim = { x: ax / len, y: ay / len };
    cooldown -= dt;
    if (CV.input.action('fire') && cooldown <= 0) {
      cooldown = 0.22;
      const bolt = game.add({
        tag: 'bullet', x: player.x + aim.x * 56, y: player.y + aim.y * 56, r: 18, sensor: true, life: 1.1,
        vx: aim.x * 1500, vy: aim.y * 1500, rotation: Math.atan2(aim.y, aim.x), sprite: art.bolt,
      });
      bolt.on('overlap', (o) => {
        if (o.tag !== 'enemy') return;
        o.damage(1, bolt);
        bolt.destroy();
      });
      CV.audio?.sfx('laser', { volume: 0.25 });
    }
  });
  CV.hud.text('hint', 'Find the stairs!', { anchor: 'top', size: 34 });
  CV.after(3, () => CV.hud.remove('hint'));
}

setup();
game.on('restart', setup);
