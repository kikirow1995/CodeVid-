// Touch-first arcade: drag (or ←/→) to move the cat, catch fish, dodge spikes
CV.stage({ background: '#0f2a3d' });
const game = CV.game.create({
  gravity: 600, lives: 3, touchControls: 'none',
  screens: { title: 'Fish Rain', subtitle: 'Drag to move · catch fish · dodge spikes' },
});
const art = { cat: CV.sprites.make('cat'), fish: CV.sprites.make('fish'), spike: CV.sprites.make('spike') };
const rng = CV.rng('drops');                   // seeded: same rain every run
CV.onDraw(() => CV.draw.sky(['#0f2a3d', '#2a6f97']), -1500);

function setup() {
  const cat = game.add({ tag: 'player', x: 960, y: 960, w: 120, h: 96, sprite: art.cat, static: true });
  let spawn = 0;
  game.onUpdate((dt) => {                      // fixed-step game logic (pauses with the game)
    const p = CV.input.pointer;
    const target = p.down ? p.worldX : cat.x + CV.input.axis('x') * 1400 * dt;
    cat.x = CV.math.clamp(CV.math.damp(cat.x, target, 18, dt), 80, 1840);
    if ((spawn -= dt) > 0) return;
    spawn = Math.max(0.3, 0.8 - game.score / 500);
    const bad = rng.chance(0.25);
    game.add({ tag: bad ? 'spike' : 'fish', x: rng.float(100, 1820), y: -60, r: 34, solid: false,
      sprite: bad ? art.spike : art.fish, gravityScale: 0.35 + game.score / 1500 });
  });
  cat.on('overlap', (o) => {
    o.destroy();
    if (o.tag === 'fish') {
      game.score += 10;
      game.burst(o.x, o.y, { kind: 'pop', color: '#7df9ff' });
      CV.audio.sfx('pickup', { volume: 0.5 });
    } else {
      cat.damage(1, o);
      CV.camera.shake(20, 0.3);
    }
  });
}
setup();
game.on('restart', setup);
