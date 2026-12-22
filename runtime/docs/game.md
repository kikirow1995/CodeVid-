# CV.game & friends — reference

The game kit turns a piece into a playable, phone-first game: `CV.game` (entities, physics, score,
lives, screens), `CV.input` (keys, touch, gamepad, on-screen controls), `CV.controllers` (movement),
`CV.tilemap` (levels + generators), `CV.ai`, `CV.hud`, `CV.sprites` (procedural pixel art) and
`CV.save`. Everything runs on the engine clock: deterministic, pausable, recordable.

```js
CV.stage({ background: '#87c7f0' });
const game = CV.game.create({ screens: { title: 'Coin Hills', subtitle: 'Grab every coin' } });
const map = CV.tilemap.create({ tileSize: 80, data: CV.tilemap.generate.platformer(110, 14, { seed: 11 }) });
game.useTilemap(map);                                   // collisions + drawing + world/camera bounds

function setup() {                                       // build the level here…
  const s = map.find(3)[0];                              // generator marker 3 = start
  const player = game.add({ tag: 'player', ...map.toWorld(s.col, s.row), w: 56, h: 76, sprite: CV.sprites.make('hero') });
  CV.controllers.platformer(player);                     // run, jump, coyote time, touch arrows + jump
  for (const c of map.find(5))                           // 5 = coin spots
    game.add({ tag: 'coin', ...map.toWorld(c.col, c.row), r: 26, sensor: true, sprite: CV.sprites.make('coin') });
  const g = map.find(4)[0];                              // 4 = goal
  game.add({ tag: 'goal', ...map.toWorld(g.col, g.row), w: 64, h: 160, sensor: true, sprite: CV.sprites.make('flag') });
  player.on('overlap', (o) => {
    if (o.tag === 'coin') { o.destroy(); game.score += 10; CV.hud.popup('+10', o.x, o.y); }
    if (o.tag === 'goal') game.win('Level clear!');
  });
}
setup();
game.on('restart', setup);                               // …and rebuild it on every (re)start
```

## Frame & step model

- Logic runs in a **fixed step** (default 1/120 s, at most 8 steps per frame; a longer backlog is
  dropped) at `UPDATE_ORDER.game`, before `CV.onUpdate`. Game time only advances while playing
  (not on the title/over screens or while paused).
- Order inside a step: input edges → controllers & AI → `game.onUpdate(fn)` callbacks → entity
  `update(e, dt)` + `life` timers → physics (moving statics, then dynamic bodies) → `collide` /
  `overlap` events → player-death check → removal of destroyed entities.
- Put game logic in `game.onUpdate` (fixed dt, sees each input press exactly once). `CV.onUpdate`
  still works for visuals (it sees presses for the whole frame).
- Entities are gfx nodes in the `'world'` layer: the 2D camera (`CV.camera` = `game.camera`)
  applies; x/y is the **centre** of the body. Tiles draw under entities; HUD and screens draw on
  the canvas at `ORDER.ui` (recordings include them). Touch controls are DOM (never recorded).

## CV.game.create(options) → Game

Creating a second game replaces the first (warning). Sets `k.uses.game`.

| Option | Default | Notes |
|---|---|---|
| `gravity` | auto | 2400 u/s² if a platformer/runner/flap controller is used, else 0. Settable later. |
| `fixedStep` | `1/120` | Clamped 1/480…1/15. |
| `bounds` | auto | `{x,y,w,h}`. Auto = tilemap size › endless strip (runner) › stage (1920×1080 design). |
| `touchControls` | `'auto'` | `'auto' \| 'joystick' \| 'dpad' \| 'buttons' \| 'none'` (see CV.input). |
| `buttons` | — | Touch buttons to show, e.g. `['jump','fire']` (max 4). |
| `pixelArt` | style is `'pixel-art'` | Nearest-neighbour sprites + stepped tile corners. |
| `screens` | `true` | `false` = start playing at once, no screens. Object: `{ title, subtitle, overText:'Game Over', winText:'You Win!' }`. Title defaults to the boot title or 'Ready?'. |
| `lives` | 3 (flap/runner: 1) | 0…99. |
| `hud` | `true` | `false` hides the automatic score/lives/health HUD. |
| `sfx` | `true` | `false` mutes built-in sounds (jump, land, hurt, pop, death, select, success, fail). |

Screens: title (big title, subtitle, pulsing "Tap to play", control hint) → any key/tap/pad button
starts; game over ("Score N", best score saved per title, "Tap to retry" after 0.75 s); win (confetti);
pause overlay (Escape/P/pad Start toggles, tap resumes).

### Game members

| Member | What it does |
|---|---|
| `add(opts) → Entity` | Create an entity (options below). |
| `remove(e)` | Same as `e.destroy()`. |
| `entities` | Live entities (cached array — do not mutate). |
| `find(tag) → Entity[]` / `first(tag)` | Live entities with exactly this tag. |
| `player` | First live entity tagged `'player'` (case-insensitive). |
| `onUpdate(fn(dt)) → Off` | Fixed-step logic. Re-registering the same function source after a restart replaces the old one. |
| `on(event, fn) → Off` | `'over' \| 'win' \| 'restart' \| 'pause' \| 'resume' \| 'score' \| 'start'` (below). |
| `score`, `lives` | Read/write. Setting score emits `'score'` (HUD bumps). Lives are clamped ≥ 0. |
| `state` | Free-form object for your game state (reset on restart, see below). |
| `paused`, `isOver` | Read-only flags (`isOver` is true after `over()` or `win()`). |
| `pause()` / `resume()` | Freeze/continue the simulation (emit `'pause'`/`'resume'`). |
| `over(msg?)` / `win(msg?)` | End the game; `msg` replaces the screen's headline. Saves the best score. |
| `restart()` | New game: score 0, lives reset, entities cleared, `'restart'` emitted. |
| `start()` | Skip the title screen. |
| `gravity`, `bounds` | Read/write (`bounds = null` → automatic again). |
| `camera` | The 2D camera (`CV.camera`). |
| `tilemap` / `useTilemap(map)` | Attach a map: tile collisions, drawing under entities, world + camera bounds. |
| `burst(x, y, opts?)` | Particle burst at a world point: `{ kind:'pop'\|'dust'\|'spark'\|'confetti'\|'smoke'\|'ring'\|'skid', color (string or array), count:14, size, speed, angle (deg), spread, life, gravity }`. |

### Events and exactly when they fire

| Event | Payload | Fires |
|---|---|---|
| `start` | — | Title screen dismissed (first play). |
| `score` | new score | Whenever `game.score` changes. |
| `pause` / `resume` | — | `pause()`/`resume()` or the pause key/tap. |
| `over` / `win` | `{ score, message? }` | Once, when `over()`/`win()` is called or the last life is lost. |
| `restart` | `{ retry, lives }` | After all entities were removed: on tap-to-retry, `restart()` (retry `false`, score/lives reset) and after losing a life with lives left (retry `true`, score and lives kept). |
| entity `collide` | `(other \| null, { side, tile?, col?, row? })` | Once when **blocking begins**: against a tile (`other` = null, `tile` = value) or a solid entity (both entities get it). `side` = side of the receiver that was hit (`'bottom'` = landed on it). |
| entity `overlap` | `(other, { side })` | Once when two entities **start touching** (sensors, non-solid, and solid pairs within 0.5 u); both get it. Not repeated while they stay in contact. |
| entity `damage` | `(from \| null, { amount, health })` | After `damage()` was applied (not while invulnerable). |
| entity `destroy` | `(null, { reason })` | Synchronously in `destroy()`; reason `'destroy' \| 'health' \| 'fell' \| 'bounds' \| 'hit' \| 'life'`. |

### Restart, lives and the player-death convention

- **Setup pattern**: build the level in `function setup(){…}`, call it once, then
  `game.on('restart', setup)`. On restart every entity, controller and AI is removed first and
  `game.state` is reset to `{}`; `game.onUpdate` callbacks from the old setup are replaced (same
  source text) instead of stacking.
- Without a `'restart'` listener the kit restores every entity created before the first step to its
  initial state (handlers and controllers kept), drops later entities and restores `game.state` —
  fine for simple pieces; logs an info once.
- When the entity tagged `'player'` is destroyed while playing and no other player is alive at the
  end of that step: lives −1 (unless your handler already changed `lives`), death burst + shake,
  then after 1.1 s: lives left → level restarts (`'restart'` with `retry: true`) and a "2 lives left"
  message; no lives → `over()`. Respawning a player yourself within that 1.1 s cancels it.

## Entities

`game.add(options)`; rect by default, circle when only `r` is given (or `shape:'circle'`).

| Option | Default | Notes |
|---|---|---|
| `tag` | `''` | Used by `find`, default colors, `'player'` conventions, `'bullet'` convention. |
| `x, y` | stage centre | Centre of the body. |
| `w, h` / `r` | 64×64 / — | Body size; the sprite is fitted into it. |
| `vx, vy` | 0 | Units/s. |
| `solid` | `true` | Blocks and is blocked by solid entities and tiles. `false`: still lands on tiles, passes through entities. |
| `static` | `false` | Immovable wall/platform. A static with velocity is kinematic (moving platform; carries riders). |
| `sensor` | `false` | Never blocks, ignores tiles; only `overlap` events (pickups, triggers, hazards). |
| `gravityScale` | 1 (sensors, bullets: 0) | 0 = floats. A falling pickup that lands: `solid:false` instead of `sensor`. |
| `friction` / `bounce` | 0 / 0 | Friction 0…1 = velocity lost per 1/60 s (side view: on the ground only). Bounce 0…1.5 restitution. |
| `color` | by tag | `player` cyan, `enemy` red, `coin` gold, walls slate, others hashed. |
| `sprite` | — | Asset name, image/canvas, or a `CV.sprites.make()` sheet (auto-animated). |
| `draw(ctx, e)` | — | Custom drawing in local coords (origin = centre, body is `-w/2…w/2`). Replaces the default look. |
| `update(e, dt)` | — | Per fixed step. |
| `health` | 1 | `damage()` to 0 destroys (reason `'health'`). |
| `data`, `z` | `{}`, by tag | `z`: player 10, enemy 5, bullets 6, others 0. |
| more | | `anim` (force an animation), `spriteScale` (1), `life` (seconds, then destroy), `bullet` (bool), `invulnerable` (s after a hit; default 0.9 for the player or health > 1, else 0), `maxFall` (u/s), `outOfBounds` (`'auto' \| 'clamp' \| 'destroy' \| 'wrap' \| 'none'`), `facing` (1/−1), `rotation`, `alpha`, `visible`, `scale`. |

Members: all options above (live), plus `id`, `onGround`, `touching {left,right,top,bottom}`,
`destroyed`, `maxHealth`, `on(event, fn) → Off`, `damage(amount = 1, from?)` (ignored while
invulnerable; white flash; knock-back away from `from`; player hits shake + vibrate),
`flash(color = '#fff', duration = 0.12)`, `destroy()`, `squash(sx, sy)` (springy
squash/stretch), `overlaps(entityOrTag) → bool`, `distanceTo({x,y})`, `invulnerable` (seconds left),
`facing`.

**Default look** (no sprite/draw), picked from the tag: rounded shaded body with outline; `player`
(eyes), `enemy`/`monster`/`slime` (angry eyes), `coin` (spinning), `gem`, `star`, `heart`, `spike`/`hazard`,
`goal`/`flag`/`exit`, glowing bullets, bevelled static blocks; ship/car controllers draw a ship/car.
Invulnerability blinks.
Sprites face `facing` (flipped), stand on the bottom of the body in side view, pick animations
automatically: `hurt` after a hit, `jump`/`fall` in the air (side view), `run`/`walk`/`move`/`fly`
while moving (> 30 u/s), else `idle`.

**Physics**: swept per-axis collisions for rects (no tunnelling at any speed), circles sub-stepped
with push-out (dynamic pairs exchange momentum). One-way tiles block only from above (hold
down = drop through for the platformer). **Bullets** (tag contains `bullet` or `bullet:true`) stop at
tiles and static solids and die there (`destroy` reason `'hit'`, sparks); they `overlap` everything
else. Bounds `'auto'`: sensors/non-solids/bullets are destroyed when they leave the world moving
away; solids are clamped; with gravity the bottom is open — falling 40 u below it destroys
(`'fell'`). Moving statics wrap with `outOfBounds:'wrap'`, otherwise die once they left (`'none'` keeps them).

## CV.input

| Member | What it does |
|---|---|
| `key(code)` / `pressed(code)` / `released(code)` | Held / edge this frame (step). `KeyboardEvent.code`: `'ArrowLeft'`, `'KeyW'`, `'Space'`, `'Mouse0'`, `'Pad:A'`. `'space'`/`'a'` are fixed with a warning. |
| `action(name)` / `actionPressed(name)` | Mapped action held / pressed (keys, pad, touch button `name`, stick for directions). |
| `axis('x' \| 'y')` | −1…1 from keys, d-pad, on-screen joystick (analog), gamepad stick (dead zone 0.2). |
| `pointer` | `{ x, y, down, pressed, released, worldX, worldY }` (stage px → design units; world via camera). |
| `tap` | A pointer went down this frame (any finger, mouse click). |
| `swipe` | `'left' \| 'right' \| 'up' \| 'down' \| null` — fast drag ≥ 7 % of the viewport within 0.6 s. |
| `bind(action, codes[])` | Replace an action's keys (`CV.input.bind('fire', ['Space','KeyX','Pad:B'])`). |
| `joystick({side:'left', size})` / `buttons(names, {side:'right'})` | Force on-screen controls (shown on every device). |
| `vibrate(ms \| pattern)` | Haptics where allowed (silently ignored elsewhere). |
| `touch` | A touch device / touch input was seen. |

Default action map: `jump` Space/↑/W/Z/pad A · `fire` X/J/Enter/pad B · `action` E/C/Shift/pad X ·
`a` Z/J/pad A · `b` X/K/pad B · `left/right/up/down` arrows/WASD/d-pad/stick · `pause` Esc/P/Start.
Any action name works for touch buttons (`buttons: ['dash']` + `CV.input.action('dash')`).

**Edges**: presses between frames are latched once per frame; inside `game.onUpdate` / controllers a
press is seen by exactly one fixed step (never lost on 0-step frames, never doubled on 2-step frames).

**Touch controls** (`touchControls:'auto'`, touch devices only, hidden on screens): platformer →
◀ ▶ arrows + jump (+ queried actions); top-down/car/ship → floating joystick (+ fire for ship or
when `fire` is queried); runner/flap → no buttons, tap anywhere (swipe down = slide); others →
joystick if an axis/direction is read, plus buttons for actions you query. Explicit modes
(`'joystick'`, `'dpad'`, `'buttons'`) show on every device. Buttons: max 4, thumb-sized, multitouch.

## CV.controllers — `fn(entity, opts?) → Off`

Defaults are tile-relative: `u` = the attached tilemap's tileSize (64 without a map), so generated
levels stay beatable. Options are read every step (mutate them live).

| Controller | Defaults & behaviour |
|---|---|
| `platformer` | `speed 8.2u`, `accel speed×9` (×1.7 when turning), `airControl 0.65`, `jump √(2g·3.8u)` (≈3.8 tiles), `coyote 0.1`, `buffer 0.12`, `variableJump true` (release cuts to 42 %), `doubleJump false`, `wallJump false` (+ wall slide), `squash true`; faster falling, max fall ≈ 1.35×jump; down = drop through one-way tiles; dust + jump/land sounds. |
| `topdown` | `speed 6.6u`, `accel speed×9`, `friction speed×11`, `faceMovement false` (true = rotate to heading). 8-way + analog. |
| `runner` | Auto-runs right: `speed 9.5u`, `accelerate 0.12u`/s, `jump √(2g·3.4u)`, `doubleJump false`; jump = Space/↑/tap/swipe up, slide = ↓/swipe down (body shrinks to 55 %). Makes the world an endless strip with a leading camera and auto-cleanup behind it. |
| `flap` | One-button flight: tap/jump/up = rise by `flap 820`, else fall (`maxFall 1000`); `speed 0` (> 0 = auto-scroll right with a following camera); tilts with velocity. |
| `car` | `accel 14u`, `maxSpeed 14u`, `turn 3.2` rad/s, `drift 0.35` (0 grip…1 ice); stick = drive toward it; skid marks. |
| `ship` | `thrust 1100`, `turn 4.2`, `drag 0.6`, `maxSpeed 1000`, `wrap true` (edges wrap); ← → rotate, ↑ thrust, stick = steer + thrust; flame particles. |

All return `Off` (detach). They run before `game.onUpdate`, so your code can override velocities.

## CV.tilemap

`CV.tilemap.create({ tileSize, data?, cols?, rows?, legend?, tiles?, view? }) → Tilemap`

- `data`: `number[][]`, `string[]` (one char per cell: digits are values, `.`, space, `_` = 0,
  others via `legend: { '#': 1, '=': 2 }`), or one multi-line string. Max 4096 per side, 1 M cells.
- `tiles: { [value]: { style?, color?, solid?, platform?, sprite? } }` overrides a value's look and
  collision. `platform:true` = one-way (solid from above). `sprite` = asset name or image drawn per cell.
- Styles (procedural, auto-tiled edges, corners, shadows): `flat brick grass stone water` (animated
  waves) `lava` (glowing) `ice wood metal dirt sand`.
- `view` `'side' | 'top'`: side = platformer look (grass caps, platforms); top = raised walls
  with front faces + floors. Inferred: option › generator › controllers › gravity.
- Defaults by value (without `tiles`): 0 empty · 1 solid ground/wall · 2 one-way wooden platform
  (side) or brick wall (top) · 3–6 invisible markers (spawns, goals — use `find`) · 7+ solid blocks
  in assorted styles. Generated maps get matching looks (dungeon floors, cave rock, hedges, …).

| Tilemap member | What it does |
|---|---|
| `cols`, `rows`, `tileSize`, `width`, `height` | Size in cells / world units. |
| `get(col,row)` / `set(col,row,v)` | Read/write a cell (set re-renders that cell, collisions update). |
| `isSolid(col,row)` / `solidAt(x,y)` | Solid or one-way at a cell / world point. Outside the map = false. |
| `at(x,y)` | Value at a world point. |
| `toCell(x,y) → {col,row}` / `toWorld(col,row) → {x,y}` | Conversions (`toWorld` = cell centre). |
| `find(value) → {col,row}[]` | All cells with a value (spawn points). |
| `path(from, to) → {x,y}[]` | A* (8-way, no corner cutting, smoothed) over non-solid cells; first point is the next waypoint, the last is exactly `to`; `[]` if unreachable. |
| `draw(ctx)` | Draw manually (automatic after `game.useTilemap`). Visible chunks only, cached. |

Generators (`CV.tilemap.generate.*`, deterministic per seed, return `number[][]`):

| Generator | Values |
|---|---|
| `platformer(cols, rows, { seed, difficulty 0…1 })` | 1 ground, 2 one-way platform, 3 start, 4 goal, 5 coin, 6 enemy spawn. Every gap/step is jumpable with the default platformer. |
| `dungeon(cols, rows, { rooms, seed })` | 1 wall, 0 floor, 2 door, 3 start, 4 exit (connected). |
| `caves(cols, rows, { fill 0.45, steps 4, seed })` | 1 wall, 0 floor (one connected cave, closed border). |
| `maze(cols, rows, { seed })` | 1 wall, 0 path (perfect maze, odd sizes work best). |
| `overworld(cols, rows, { seed, scale })` | 0 water, 1 sand, 2 grass, 3 forest, 4 rock, 5 snow (water and rock block). |

## CV.ai — `fn(...) → Off` (deterministic, fixed-step)

In side view (gravity on, entity not static, gravityScale ≠ 0) AIs steer only `vx`.

| AI | Defaults |
|---|---|
| `patrol(e, points[], speed = 180)` | Visit points in a loop, 0.25 s pause at each. |
| `chase(e, target, { speed 200, range ∞, usePath })` | Move toward target while in range; `usePath` (default: top-view tilemap) follows A* around walls, re-planned every 0.45 s. |
| `flee(e, target, { speed 220, range 400 })` | Run away when closer than range (slides along walls). |
| `wander(e, { speed 110, radius 220 })` | Seeded random strolls around the spawn point. |
| `walker(e, { speed 140, turnAtLedges true })` | Platformer enemy: walks, turns at walls, ledges and world edges. |
| `shooter(e, target, { every 1.5, speed 500, spawn(from, dir) → Entity, range 1400 })` | Calls `spawn` every `every` s while in range; if the returned entity has no velocity it gets `dir × speed`. |
| `fsm(initial, { state: { enter(), update(dt) → next?, exit() } })` | Returns `{ state, go(s), update(dt) }`; call `update` from `game.onUpdate`. |

## CV.hud (canvas, ORDER.ui, recorded)

| Member | What it does |
|---|---|
| `text(id, str, { x, y, anchor, size 46, color '#fff', font, weight 800, align, stroke, alpha, uppercase })` | Create/update a label. With `anchor` (`tl tr bl br top bottom center`), x/y are offsets and labels stack per anchor inside safe margins; with only x/y it is absolute. Changing the text bumps it. |
| `bar(id, value, max, { x, y, w 380, h 30, color, back, label, anchor })` | Animated bar (smooth fill + damage ghost). |
| `message(text, duration = 2, style?)` | Big centred pop-in message. |
| `popup(text, x, y, { color '#fff', size })` | Floating "+100" at a **world** position (follows the camera). |
| `remove(id)` / `clear()` | Remove one element / everything. |

Automatic HUD (while a game runs and you have no `tl`/`tr`/absolute HUD elements): coin badge with
the score (top-left), hearts for lives when lives > 1 (top-right), and a health bar when the
player's health > 1. Your `top`/`bottom`/`center` texts keep it visible. `hud:false` disables it.

## CV.sprites.make(kind, { color, accent, size = 64, seed, pixel }) → sheet

Procedural pixel-art sheets: `{ canvas, frameWidth, frameHeight, animations, frames, fps, box }`,
frames laid out horizontally. `pixel` = screen pixels per art pixel (default `size / artSize`).
Pass the sheet as an entity `sprite` (auto-animated) or to `CV.sprite(sheet.canvas, sheet)`.
Same arguments → cached canvas. `seed` varies asteroid and tree shapes.

Kinds (37): characters `hero knight wizard robot skeleton zombie` (idle, run/walk, jump, fall, hurt);
creatures `slime bat ghost bird fish cat dog` (idle + move/fly/swim/run); items `coin gem heart key
chest potion sword star mushroom` (spin/shine/beat…); world `tree rock bush flower door crate spike
flag cloud`; space & vehicles `ship ufo asteroid bullet missile car` (ship `thrust` while the ship
controller thrusts, car `drive`, ufo/missile `fly`). Aliases: player→hero, enemy/monster→slime, mage→wizard, spaceship/rocket→ship,
alien→ufo, meteor→asteroid, laser→bullet, diamond→gem, box→crate, goal→flag, … (unknown → hero + warning).

## CV.save

`CV.save.get(key, fallback)` / `CV.save.set(key, value)` — JSON values in localStorage (prefix
`cv-save:`), or in memory when storage is blocked (sandboxed previews). Values are copied.
The game saves `best:<title>` itself.

## Headless previews and video exports (autopilot)

`k.services.simulateInput` is an autopilot: it taps through the title, then plays the controllers in
use (platformer: runs right, jumps gaps/walls/enemies; runner: jumps/slides; flap: goes for pickups and the
widest gap; top-down/car: A* to pickups and exits; ship: steers, fires, collects) and taps retry after game
over, so captured frames show real gameplay. It knows things by their tag: pickups contain `coin`, `gem`,
`crystal`, `key`, `star` or `pickup`, dangers `enemy`, `spike` or `hazard`. It derives everything from clock time and game state, and
also drives a headless start-at fast-forward, so frames match a run from 0.

**Video exports** of a game play it the same way ("attract mode", deterministic): nobody can press
anything in an export, so without it the video would show the title screen for its whole length.
The host opts out with `record.simulateInput: false`. Interactive previews never use it (a game waits
on its title screen for a real tap). Games are open-ended: give the piece a `CV.duration` only if you
want a fixed-length gameplay video.

## Recipes

**Platformer enemy you can stomp**
```js
const slime = game.add({ tag: 'enemy', x, y, w: 68, h: 54, solid: false, sprite: CV.sprites.make('slime') });
CV.ai.walker(slime, { speed: 120 });
player.on('overlap', (o, info) => {
  if (o.tag !== 'enemy') return;
  if (info.side === 'bottom' && player.vy > 0) { o.damage(1); player.vy = -900; game.score += 50; }
  else player.damage(1, o);
});
```

**Top-down shooter with A\* chasers**
```js
const game = CV.game.create({ buttons: ['fire'] });
const map = CV.tilemap.create({ tileSize: 128, data: CV.tilemap.generate.dungeon(40, 28, { seed: 4 }) });
game.useTilemap(map);
function setup() {
  const s = map.toWorld(map.find(3)[0].col, map.find(3)[0].row);
  const hero = game.add({ tag: 'player', ...s, w: 84, h: 100, health: 5, sprite: CV.sprites.make('knight') });
  CV.controllers.topdown(hero, { speed: 640 });
  let cool = 0;
  game.onUpdate((dt) => {
    cool -= dt;
    if (CV.input.action('fire') && cool <= 0) {
      cool = 0.22;
      const a = hero.facing > 0 ? 0 : Math.PI;
      const bolt = game.add({ tag: 'bullet', x: hero.x, y: hero.y, r: 18, vx: Math.cos(a) * 1500, vy: Math.sin(a) * 1500, life: 1 });
      bolt.on('overlap', (o) => { if (o.tag === 'enemy') { o.damage(1, bolt); bolt.destroy(); } });
    }
  });
  for (const c of map.find(0).filter((_, i) => i % 40 === 7)) {
    const sk = game.add({ tag: 'enemy', ...map.toWorld(c.col, c.row), w: 80, h: 96, health: 2, sprite: CV.sprites.make('skeleton') });
    CV.ai.chase(sk, hero, { speed: 290, range: 1100 });
    sk.on('overlap', (o) => o === hero && hero.damage(1, sk));
  }
}
setup(); game.on('restart', setup);
```

**One-button flight past drifting hazards** (they are removed once they leave the stage)
```js
CV.controllers.flap(player, { flap: 620 });               // tap / Space to rise, gravity does the rest
let next = 1;
game.onUpdate((dt) => {
  if ((next -= dt) > 0) return;
  next = 1.4;
  const y = CV.random.float(150, CV.current.height - 150);
  game.add({ tag: 'hazard', x: CV.current.width + 90, y, r: 70, sensor: true, vx: -420, draw: drawKite });
});
player.on('overlap', (o) => o.tag === 'hazard' && player.destroy());   // → lose the life (flap default: 1)
```
See `runtime/examples/game-lantern.js` for a complete one-button game.

**Endless runner**: `CV.controllers.runner(player)` + spawn obstacles ahead of the camera in
`game.onUpdate` (`const ahead = game.camera.x + 1300`); entities far behind are removed for you.

**Hand-made level from strings**
```js
const map = CV.tilemap.create({
  tileSize: 64, legend: { '#': 1, '=': 2, '~': 8, P: 3, C: 5 },
  tiles: { 1: { style: 'stone' }, 8: { style: 'lava', solid: false } },
  data: ['#..............#', '#..C.....===...#', '#P.............#', '######~~~#######'],
});
game.useTilemap(map);   // lava is not solid: kill on contact
game.onUpdate(() => { if (map.at(player.x, player.y + player.h / 2) === 8) player.destroy(); });
```

**Custom HUD + best score**
```js
CV.hud.text('time', `⏱ ${Math.ceil(left)}`, { anchor: 'top', size: 54 });
CV.hud.bar('boss', boss.health, boss.maxHealth, { anchor: 'bottom', label: 'Boss', color: '#ff5d73' });
const best = CV.save.get('myBest', 0); if (game.score > best) CV.save.set('myBest', game.score);
```

## Gotchas

- Design units: the stage is 1920×1080 (or the stage size); make characters ≥ 56 u tall and
  pickups ≥ 40 u — a phone shows the stage 3–5× smaller. Keep important things away from the corners
  (touch controls live there).
- Use `game.onUpdate`, not `CV.onUpdate`, inside `setup()` — `CV.onUpdate` callbacks are never removed
  and stack on every restart (and run during title/over screens).
- Physics flags: a solid enemy *blocks* the player (`collide`), a `solid:false` enemy walks on tiles but
  passes through (`overlap`) — usually what you want for enemies and pickups.
- `game.find(tag)` is exact and case-sensitive; only the `'player'` convention ignores case.
- Destroyed entities stay in your variables: check `e.destroyed` before using them in timers.
- `over()`/`win()` are ignored once the game is over; `restart()` from inside a `'restart'` handler is ignored.
- Sizes are in world units even with a camera zoom; HUD positions are screen (stage) units.
- `CV.audio` is optional: call sounds as `CV.audio?.sfx('coin')`. The kit plays its own sounds only
  through the audio module (never during fast-forward) and unlocks audio on the first tap/key.
- Lay out from the stage (`const { width, height } = CV.stage(…)`), so a game works in portrait and landscape.
- Determinism: use `CV.random`/`CV.rng(seed)` and the `dt` of `game.onUpdate` for anything timed.
