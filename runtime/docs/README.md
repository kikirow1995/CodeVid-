# CodeVid runtime (CV) — start here

CV is the creative runtime every CodeVid project runs on. `codevid.js` is loaded into the sandboxed
preview before your code and exposes one global, **`window.CV`**: stage and clock, timelines and eases,
2D drawing, kinetic text, particles, camera, scenes, captions, post-FX and art styles, procedural
music/sfx/ambience, voice, 2D characters, a declarative movie composer, a complete 2D game kit and
(through `codevid-3d.js`) a 3D world kit on three.js. Everything runs on **one virtual clock**, so the
same code plays in the phone preview, renders headless QA frames, scrubs, loops and exports a
frame-exact MP4 with its sound.

`api.ts` declares every name and signature (the source of truth). This page is how to build with it;
the module guides go deep: **core** (stage, clock, timelines, random, assets), **gfx** (draw, nodes,
text, particles, camera, scenes, captions), **fx** (looks, styles, transitions), **audio**, **movie**
(stories, characters, voice), **game**, **three**.

## A project

- Plain text files: `main.js` (a whole piece can be just this), optional extra `.js` files, `style.css`,
  `index.html` (body markup only — the page is built around it; head `<style>`/`<link>`/CDN scripts kept).
- JS files are **classic scripts sharing one global scope**, run alphabetically with `main.js` last. No
  `import`/`export`; top-level `const`/`let` names must be unique across files (wrap helpers in an object)
  and can't be the browser's own `top`, `location`, `document` or `window`. `CV` exists before your first line.
- `.json`, `.txt`, `.glsl` and `.svg` files are data, loaded by name: `await CV.load.json('levels.json')`,
  `CV.load.text('script.txt')`, `CV.draw.image('logo.svg', …)`. `.md` files are notes the piece never sees.
- Assets (images, audio, video, generated speech) are used **by file name**: `CV.draw.image('hero.png', …)`,
  `CV.load.image('hero.png')`, `CV.audio.play('theme.mp3')`, `CV.voice.say(text, { asset: 'line-1.mp3' })`,
  `background: { image: 'forest.jpg' }` in a movie. Names match loosely (`'hero'` finds `images/Hero.PNG`).
- No network. External scripts load only from cdn.jsdelivr.net, cdnjs.cloudflare.com and unpkg.com (rarely
  needed: CV covers it). Google Fonts load by family name. The 3D bundle is added automatically when any file
  mentions `CV.three` or `THREE`.

## Golden rules

1. **Clock time only.** Animate from the `t`/`dt` your handlers receive, `CV.clock.time`, timelines and
   `CV.after`/`CV.every`. `setTimeout`/`setInterval` keep running while the piece is paused and don't fire
   again when it loops. `requestAnimationFrame`, `performance.now()` and `Date.now()` follow the clock.
2. **Seeded randomness:** `CV.random`, or `CV.rng('name')` for a part that should stay as it is when other code
   changes. `Math.random()` is seeded too, but one more call anywhere reshuffles everything after it.
3. **Design units.** `CV.stage({ aspect })` fixes the coordinate space: 16:9 → 1920×1080, 9:16 → 1080×1920,
   1:1 → 1080×1080, 4:5 → 1080×1350, 21:9 → 2520×1080 (y down). Lay out from `stage.width/height/cx/cy`,
   never `canvas.width`/`innerWidth`. `CV.stage()` with no aspect uses the project's aspect. Keep text and
   key action ~6 % inside the edges.
4. **Videos declare their length:** `CV.duration(seconds)` — enables scrubbing, looping and the export
   length (without it the export falls back to a default length). Games and open-ended toys don't.
5. **Build at top level.** Texts, nodes, timelines, music, `CV.movie` created while loading (top level or
   `CV.start`) are pinned to the timeline: they replay on every loop and seek and export frame-exactly.
   Async loads go in `CV.start(async () => { … }, ['Font Name', 'image.png'])`.
6. **State in `CV.onUpdate`, pixels in `CV.onDraw`** — or draw as a pure function of `t`. A backward seek
   reloads the piece and replays from 0, so keep no state outside CV time.
7. **Sound only through `CV.audio` / `CV.voice`.** Your own `<audio>` / `AudioContext` is not paused,
   synced, analysed or exported. Music is generated: `CV.audio.music({ mood, genre, duration })`.
8. **Design for the export.** It captures everything on the stage plus `CV.audio`. Not captured: DOM
   elements (draw titles on the stage) and device speech — `CV.voice.say` without an `asset` is
   preview-only; when the app gave you generated speech files, pass them as `asset`.
9. **Draw order:** background layer (−2000) → world layer (0, moved by `CV.camera`) → `CV.onDraw` (100) →
   fx layer (1000) → ui layer, `CV.text` (2000) → post-FX → captions on top. Paint full-screen backdrops in
   `CV.onDraw(fn, -1500)`, a background-layer node or a scene's `background()`, not at the default order.
10. **Phone first.** Games take touch *and* keyboard/gamepad (the built-in controllers do both); tap/drag is
    the primary input. Budgets: tens to a few hundred particles per emitter (big soft ones are costly),
    a few large glows, ~4–5 FX passes, one 3D world (≤ ~150k triangles, no `ssao`+`dof` together).
11. **Use the kit before hand-rolling.** `CV.style`, `CV.text`, `CV.particles`, `CV.movie`, `CV.game`,
    `CV.three.world` look good with defaults — pass only what you want to change.
12. **Misuse warns, never throws.** A wrong name or option logs one `[CV]` warning and falls back to a
    default; the piece runs but may not look as intended. Use names exactly as `api.ts` declares them.

## Decision guide

| You're making… | Reach for | Guide |
|---|---|---|
| Promo, title sequence, kinetic typography, lyric video | `CV.style.apply` + `CV.text.create` + `CV.timeline` + `CV.shape` + `CV.particles` + `CV.audio.music` | gfx, core |
| Social clip in sections (tips, steps, slides) | `CV.scenes.define/go` with transitions and a per-scene `background` | gfx |
| Narrated explainer, story, slideshow, photo montage, walkthrough | `CV.movie({ scenes })`: backgrounds, characters, titles, charts, voice, captions, music in one spec | movie |
| Talking characters | 2D: movie `character` elements / `CV.character` · 3D: `world.character` | movie, three |
| Charts, counters, infographics | `CV.shape('path', { trim })` draw-on, tweened numbers, movie `bars`/`counter` | gfx, movie |
| Generative art, loops, backgrounds | `CV.onDraw` + `CV.noise` + `CV.color` palettes + `CV.draw.*` | core, gfx |
| Music video / visualizer | `CV.audio.music` + `track.onBeat/onBar` + `CV.audio.analyser` | audio |
| Platformer, runner, shooter, arcade, puzzle game | `CV.game.create` + `CV.controllers.*` + `CV.sprites.make` + `CV.tilemap` + `CV.ai` | game |
| 3D scene, product shot, landscape, city, flythrough | `CV.three.world` + sky/terrain/trees/characters + `cameraMove` | three |
| A look (cinematic, anime, VHS, pixel…) | `CV.style.apply(id)` first, then `CV.fx.add/use` | fx |

**Timing:** one-off → `CV.after(s, fn)` · repeating → `CV.every` · a sequence → `CV.timeline()` /
`CV.tween()` · text entrances/exits → `CV.text.create(s, { at, out })` · per-frame logic → `CV.onUpdate` ·
sections → `CV.scenes` or movie scenes · game logic → `game.onUpdate` (fixed step, pauses with the game).

**Styles** (`CV.style.apply(id)`): photoreal, cinematic, cartoon, anime, 3d-animated, claymation, pixel-art,
low-poly, watercolor, comic, noir, cyberpunk, retro-vhs, minimal, vaporwave, storybook, sketch. A style sets
background, fonts, FX chain, default ease, text ink/accent and music defaults — apply it first.
`CV.style.current.accent` / `.ink` / `.palette` keep your own drawings on-brand.

## CV at a glance

| Area | Members |
|---|---|
| Stage & time | `stage(opts)`, `current`, `clock` (time, play, pause, seek, rate), `duration(s)`, `onUpdate(fn(dt,t))`, `onDraw(fn(ctx,t,dt), order)`, `on(phase\|event, fn)`, `after`, `every`, `start(fn, preload)` |
| Animation | `timeline()` (to/from/fromTo/set/stagger/call/label), `tween(target, props, vars)`, `ease.*`, `math.*` |
| Randomness | `random`, `rng(seed)`, `noise.*`, `color.*` (palettes, mix, ramp) |
| 2D | `draw.*` (immediate), `shape`, `sprite`, `node`, `group`, `add/remove`, `camera`, `particles(preset, opts)`, `text.create`, `fonts`, `captions`, `scenes` |
| Look | `style.apply`, `fx.use/add/remove/params`, `fx.flash/fadeTo/fadeFrom`, `fx.transition` |
| Sound | `audio.music/sfx/ambience/play/tone/duck`, `audio.analyser`, `voice.say/script` |
| Stories | `movie(spec)`, `character(spec)` (2D) |
| Games | `game.create`, `input`, `controllers`, `tilemap`, `ai`, `hud`, `sprites.make`, `save` |
| 3D | `three.world(opts)`, `three.THREE` |
| Assets | `asset(name)`, `assets.list/has`, `load.image/video/audio/json/text/all` |

## Ten complete projects

Each block is a whole `main.js`, verified in the runtime's headless preview (frames checked, no warnings
apart from preview-only speech). Copy the patterns, not the content.

### 1 · Kinetic type promo — style, text effects, timeline, burst, captions
```js
// 8 s kinetic-type promo (16:9): CV.text effects + a timeline + music
CV.style.apply('cyberpunk');                 // palette, fonts, FX look, default ease
CV.stage({ aspect: '16:9' });                // design units: 1920 × 1080
CV.duration(8);
CV.audio.music({ genre: 'synthwave', mood: 'epic', duration: 8 });

const words = [['FAST', 'pop'], ['BOLD', 'glitch'], ['LOUD', 'scramble']];
words.forEach(([word, effect], i) => {
  const at = 0.3 + i * 1.3;                  // clock seconds
  CV.text.create(word, { y: 480, size: 280, weight: 900, effect, at, duration: 0.5, out: at + 1.05 });
  CV.audio.sfx('whoosh', { at, volume: 0.6 });
});

// A bar grows under the words, then shrinks away: one seekable timeline.
const bar = CV.shape('rect', { x: 960, y: 700, w: 0, h: 18 });   // fill = style accent
CV.timeline({ start: 0.3 })
  .to(bar, { w: 900 }, { duration: 0.8, ease: 'inOutCubic' })
  .to(bar, { w: 0 }, { duration: 0.4, at: 3.6 });

// Finale: words slide up one by one with a gradient fill, then float; confetti on the hit.
CV.text.create('Your story, in motion.', {
  size: 130, effect: 'slideUp', by: 'word', at: 4.6, gradient: ['#ffffff', '#ff2a6d'], idle: 'float',
});
const confetti = CV.particles('confetti', { autoStart: false });
CV.after(5.1, () => confetti.burst(160));
CV.audio.sfx('success', { at: 5.1 });
CV.captions.add('Fast. Bold. Loud.', 0.3, 4.2);
```

### 2 · Vertical social clip (9:16) — scenes, transitions, scene backgrounds
```js
// 11 s vertical social clip (9:16): CV.scenes with transitions, layout from the stage size
const stage = CV.stage({ aspect: '9:16' });   // 1080 × 1920 design units
CV.style.apply('vaporwave');
CV.duration(11);
CV.audio.music({ genre: 'lofi', mood: 'playful', duration: 11 });
const W = stage.width, H = stage.height;
const tips = ['Drink water first thing', 'Walk ten minutes after lunch', 'Phone away an hour before bed'];
const colors = ['#ff71ce', '#01cdfe', '#b967ff'];

CV.scenes.define('intro', {
  duration: 1.8, next: 'tip0',
  enter() { CV.text.create('3 tiny habits', { y: H * 0.45, size: 140, effect: 'pop', by: 'word' }); },
});
tips.forEach((tip, i) => CV.scenes.define('tip' + i, {
  duration: 2.6, next: i < 2 ? 'tip' + (i + 1) : 'outro', transition: 'slideLeft',
  background() { CV.draw.sky(['#2d1b4e', colors[i]]); },
  enter() {
    const now = CV.clock.time;
    CV.text.create(String(i + 1), { y: H * 0.32, size: 420, effect: 'drop', at: now });
    CV.text.create(tip, { y: H * 0.56, size: 92, maxWidth: W * 0.8, effect: 'slideUp', by: 'word', at: now + 0.3, duration: 0.5 });
    CV.audio.sfx('pop', { at: now + 0.1 });
  },
}));
CV.scenes.define('outro', {
  transition: { type: 'zoomIn', duration: 0.5 },
  enter() {
    CV.text.create('Save this ♥', { y: H * 0.45, size: 120, effect: 'bounce', idle: 'pulse' });
    CV.particles('hearts', { x: W / 2, y: H * 0.78 });
  },
});
CV.scenes.go('intro');
```

### 3 · Narrated explainer — `CV.movie` with characters, a chart and voice
```js
// Narrated explainer: CV.movie with characters, a chart and captions (16:9)
CV.stage({ aspect: '16:9' });
CV.movie({
  style: 'cartoon',
  music: { mood: 'playful', volume: 0.5 },
  scenes: [
    {
      background: { sky: 'day' },
      elements: [
        { id: 'ava', type: 'character', x: 560, action: 'wave',
          character: { species: 'human', hair: { style: 'ponytail', color: '#3b2314' }, outfit: { top: '#ff5e5b' } } },
        { type: 'title', text: 'Why do cats purr?', layout: 'upper' },
      ],
      // Give every line a generated speech asset ({ text, asset: 'vo-1.mp3' }) so the voice exports.
      voice: [{ text: 'Ever wondered why cats purr?', speaker: 'ava' }],
    },
    {
      background: { gradient: ['#fff4d6', '#ffd6a5'] },
      transition: { type: 'wipeLeft', duration: 0.6 },
      elements: [
        { id: 'tom', type: 'character', x: 1500, expression: 'happy', character: { species: 'cat', outfit: { accessory: 'bow' } } },
        { type: 'bars', title: 'When cats purr', x: 700, data: [
          { label: 'Happy', value: 62 }, { label: 'Hurt', value: 21 }, { label: 'Hungry', value: 17 } ] },
      ],
      voice: [{ text: 'Mostly when they are happy, but also to calm down when they are hurt.', speaker: 'tom' }],
    },
    {
      background: { pattern: 'dots', colors: ['#2b2d42', '#3d405b'] },
      elements: [
        { type: 'title', text: 'Purring heals', subtitle: '25–150 Hz vibrations help bones mend' },
        { type: 'particles', preset: 'hearts' },
      ],
      voice: [{ text: 'Scientists think the vibrations even help their bones heal.' }],
      sfx: [{ name: 'chime', at: 0.4 }],
    },
  ],
});
```

### 4 · Photo story from generated images — Ken Burns, voice asset, ambience per scene
```js
// Photo story from generated images (assets: forest.jpg, cabin.jpg, lake.jpg, vo-cabin.mp3)
CV.stage({ aspect: '16:9' });
CV.movie({
  style: 'cinematic',                         // letterbox, film grade and grain
  music: { mood: 'calm', genre: 'piano', volume: 0.6 },
  ambience: 'forest',
  transition: { type: 'crossfade', duration: 1.2 },
  scenes: [
    {
      duration: 5,
      background: { image: 'forest.jpg', kenBurns: { from: { scale: 1.15, x: -60 }, to: { scale: 1 } } },
      elements: [{ type: 'title', text: 'The Long Way North', subtitle: 'a travel diary', layout: 'lower' }],
    },
    {
      background: { image: 'cabin.jpg' },     // default Ken Burns: a slow push-in
      voice: [{ text: 'We found the cabin just before dark.', asset: 'vo-cabin.mp3' }],
      ambience: 'night',
    },
    {
      duration: 6,
      background: { image: 'lake.jpg', kenBurns: { to: { scale: 1.2, y: 40 } } },
      ambience: 'river',
      elements: [{ type: 'text', text: 'Day 3 · Lake Inari', x: 'left', y: '82%', style: { size: 52, effect: 'fade' } }],
    },
  ],
});
```

### 5 · Platformer game — generated level, coins, enemies, goal
```js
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
```

### 6 · Touch-first arcade game — drag to move, seeded spawns, `game.onUpdate`
```js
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
```

### 7 · 3D landscape flythrough — terrain, foliage, sky, 2D title over 3D
```js
// 3D environment: a procedural valley at sunset with a camera fly-through (no assets needed)
CV.duration(16);
const world = CV.three.world({ camera: { fov: 55, position: [90, 32, 80], lookAt: [0, 6, 0] } });
world.sky({ preset: 'sunset' });
world.terrain({ biome: 'grassland', size: 220, height: 28, seed: 7, water: true });
world.trees({ count: 140, kind: 'pine', seed: 3 });       // placed on the terrain, off the water
world.trees({ count: 40, kind: 'birch', seed: 4 });
world.rocks({ count: 50, seed: 5 });
world.grass({ count: 7000, area: 60 });
world.clouds({ count: 12, height: 60 });
world.particles('fireflies', { count: 300, area: 60 });

// Clock-driven camera path (seek/export safe); flyThrough keeps the camera above the ground.
world.cameraMove.flyThrough(
  [[90, 32, 80], [40, 20, 40], [0, 14, 10], [-40, 18, -30], [-70, 28, -70]],
  { duration: 16, ease: 'inOutSine' },
);

// 2D on top of 3D: text and captions draw over the 3D view.
CV.text.create('The Valley', {
  x: 140, y: 150, align: 'left', size: 120, effect: 'blurIn', at: 0.5, out: 5,
  shadow: { color: 'rgba(0,0,0,0.5)', blur: 24 },
});
CV.audio.ambience('forest', { volume: 0.8 });
CV.audio.music({ mood: 'calm', genre: 'ambient', duration: 16, volume: 0.5 });
```

### 8 · 3D product studio — materials, a talking character, orbit camera
```js
// 3D studio: a presenter beside a spinning product, orbiting camera, bloom
CV.duration(10);
const world = CV.three.world({
  lights: 'studio', post: ['bloom'],
  camera: { fov: 35, position: [0, 2.4, 10], lookAt: [0, 1.2, 0] },
});
world.ground({ color: '#b4b8c0', size: 40 });   // a light floor: glass shows it, chrome and gold reflect the studio
const host = world.character({ style: 'toon', top: '#ff5e5b', hair: '#2b1d14', name: 'host', position: [-1.8, 0, 0] });
host.play('wave', { duration: 2.5 });
CV.after(2.6, () => host.play('talk'));
CV.after(2.6, () => host.lookAt([1.4, 1.4, 0]));

const bottle = world.cylinder({ radius: 0.45, height: 1.6, material: 'glass', color: '#8fd3ff', position: [1.4, 0.8, 0] });
const cap = world.cylinder({ radius: 0.22, height: 0.32, material: 'gold', position: [1.4, 1.76, 0] });
world.sphere({ radius: 0.18, material: 'neon', color: '#ff2a6d', position: [1.4, 2.25, 0] });
world.onFrame((dt, t) => { bottle.rotation.y = t * 0.8; cap.rotation.y = t * 0.8; });   // t = clock time

world.text3d('AQUA', { size: 0.7, depth: 0.15, material: 'gold', position: [0, 3.2, -1.5] });
world.cameraMove.orbit([0, 1.2, 0], { radius: 10, height: 2.6, speed: 0.08 });

CV.voice.say('Meet Aqua. The bottle that reminds you to drink.', { at: 2.8, speaker: 'host' });
CV.audio.music({ mood: 'uplifting', genre: 'house', duration: 10, volume: 0.4 });
```

### 9 · Music visualizer — generated track, beat and bar callbacks, analyser
```js
// Music visualizer: generative track, analyser bands, beat-synced pulses and bursts
CV.stage({ background: '#07070d' });
CV.duration(16);
CV.fx.use(['bloom', { name: 'vignette', amount: 0.5 }, 'grain']);
const track = CV.audio.music({ genre: 'house', mood: 'uplifting', bpm: 124, duration: 16, seed: 3, intensity: 0.3 });
track.onBar((bar) => { track.intensity = Math.min(1, 0.3 + bar * 0.1); });   // builds up, next bar
const sparks = CV.particles('sparks', { x: 960, y: 540, autoStart: false });
track.onBeat((beat) => { if (beat % 4 === 0) sparks.burst(40); });          // deterministic callbacks

CV.onDraw((ctx, t) => {
  const bands = CV.audio.analyser.bands(48);     // estimates: identical in preview and export
  const level = CV.audio.analyser.level('music');
  const pulse = 1 - CV.math.fract(track.beat);    // 1 on each beat, fades to 0
  CV.draw.circle(960, 540, 150 + level * 120 + pulse * 30, { fill: '#ff2a6d', glow: { color: '#ff2a6d', blur: 60 } });
  bands.forEach((v, i) => {
    const a = (i / bands.length) * CV.math.TAU + t * 0.2;
    const r0 = 250, r1 = r0 + 30 + v * 300;
    CV.draw.line(960 + Math.cos(a) * r0, 540 + Math.sin(a) * r0, 960 + Math.cos(a) * r1, 540 + Math.sin(a) * r1,
      { stroke: `hsl(${190 + i * 3}, 90%, 62%)`, lineWidth: 14, lineCap: 'round' });
  });
  CV.draw.text(`${track.bpm} BPM · ${track.section}`, 960, 990, { align: 'center', size: 40, color: '#9aa4c7' });
});
```

### 10 · Animated infographic — draw-on chart, counter, camera push-in, light style
```js
// Animated infographic: draw-on line chart, counting number, camera push-in (light style)
CV.style.apply('minimal');                      // paper look; text defaults to the style's ink
CV.stage({ aspect: '16:9' });
CV.duration(9);
const { accent } = CV.style.current;
const data = [12, 18, 15, 27, 34, 31, 46, 58];
const pts = data.map((v, i) => ({ x: 300 + i * 190, y: 900 - v * 10 }));

// World-layer nodes move with CV.camera; CV.onDraw / ui-layer text stay put.
CV.node(() => {
  for (let v = 0; v <= 60; v += 20) CV.draw.line(240, 900 - v * 10, 1700, 900 - v * 10, { stroke: '#e3e1da', lineWidth: 2 });
}, { layer: 'world', z: -1 });
const chart = CV.shape('path', { x: 0, y: 0, d: 'M' + pts.map((p) => `${p.x} ${p.y}`).join(' L'),
  trim: 0, style: { stroke: accent, lineWidth: 10, lineJoin: 'round', lineCap: 'round' } });   // trim 0→1 draws it on
const dots = pts.map((p) => CV.shape('circle', { x: p.x, y: p.y, r: 14, scale: 0, style: { fill: accent } }));
const counter = { v: 0 };

CV.timeline({ start: 0.8 })
  .to(chart, { trim: 1 }, { duration: 3, ease: 'inOutCubic' })
  .stagger(dots, { scale: 1 }, { each: 0.37, duration: 0.4, ease: 'outBack', at: 0 })
  .to(counter, { v: 58 }, { duration: 3, ease: 'outCubic', at: 0 })
  .to(CV.camera, { zoom: 1.35, x: 1450, y: 420 }, { duration: 2.2, ease: 'inOutSine', at: 4 });

CV.text.create('Monthly active users', { x: 120, y: 120, align: 'left', size: 64, effect: 'slideUp', at: 0.3 });
CV.onDraw(() => CV.draw.text(`${Math.round(counter.v)}k`, 1800, 120, { align: 'right', size: 120, weight: 800, color: accent }));
CV.text.create('+383% in 8 months', { y: 1000, size: 56, effect: 'highlight', at: 6.6 });
CV.audio.music({ mood: 'calm', genre: 'piano', duration: 9 });
```

## Mistakes that break pieces

- Full-screen `CV.draw.sky`/`rect` in `CV.onDraw` at the default order paints **over** world-layer nodes and
  sprites (warns): give it a negative order (`-1500`) or use a background-layer node.
- `CV.draw.*` paints one frame: call it in `CV.onDraw` or a node. At top level the next frame wipes it (warns).
- Creating texts, shapes or emitters **inside** `CV.onDraw`/`CV.onUpdate` makes a new node every frame.
  Create once; for per-frame text use `CV.draw.text(str, x, y, style)`.
- `at`/`out` are absolute clock seconds. In scene `enter()` or callbacks use `CV.clock.time + delay`.
- Burst presets (`explosion`, `coins`, `debris`, `splash`) fire on creation: `autoStart: false` + `burst()`.
- Particle `angle`/`spread` are degrees; node and 2D `rotation` are radians; 3D sizes are metres.
- `CV.draw.text` is left-aligned; `CV.text.create` is centred. Both centre vertically on `y`.
- Kinetic text and ui nodes ignore `CV.camera`; only world-layer nodes (and `CV.camera.apply(ctx)`) move.
- No `CV.duration` on a video → an endless piece with a guessed export length. A game with `CV.duration`
  loops like a video.
- `new Audio()`, DOM `<video>`/text overlays and `speechSynthesis` are never exported, and the network is
  blocked. Use `CV.audio`, `CV.load.video`, stage drawing, `CV.voice` and project files (`CV.load.json`).
- One `CV.three.world` per piece. Draw 2D over 3D with `CV.text`/`CV.onDraw`; captions always sit on top.
