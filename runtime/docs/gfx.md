# CV 2D graphics — draw, display list, text, particles, camera, scenes, captions

Everything here is in **design units** (default stage 1920×1080, y down) and driven by **clock
time**: pausing, seeking, looping and frame-exact export reproduce the preview exactly. Randomness is
seeded (boot seed), never `Math.random`. Bad inputs never throw: they warn once (`[CV] …`) and fall
back to defaults.

```js
CV.stage({ background: '#0b0d1a' });
CV.text.create('Hello', { effect: 'pop', by: 'char', idle: 'float' });      // centred, 96 px, ui layer
const fire = CV.particles('fire', { x: 960, y: 900 });                        // a campfire
CV.onDraw(() => CV.draw.circle(960, 300, 80, { fill: '#ffd166', glow: { color: '#ffb347', blur: 40 } }));
CV.captions.add('A tiny scene.', 0.5, 3);
```

## Draw order in a frame

`update` phase: `CV.onUpdate` (0) → scene `update` (50) → node `update`s (100) → camera (200).
`draw` phase (low → high `order`):

| order | what |
|---|---|
| −2000 | **background** layer nodes (no camera) |
| −1990 | active scene's `background(ctx, t)` |
| 0 | **world** layer nodes (camera applied) |
| 90 | active scene's `draw(ctx, t)` |
| 100 | `CV.onDraw(fn)` default order |
| 1000 | **fx** layer nodes (no camera) |
| 2000 | **ui** layer nodes (no camera) |
| 2500 | scene transition (snapshot → live frame) |

Then fx post-processing, then the `overlay` phase on the display canvas: `CV.fx.transition` and
flash/fade overlays (order 0), then **captions (order 3000)** — burned-in captions sit above the
whole FX chain, so pixelate/glitch/CRT looks never smear them (see fx.md).

## CV.draw (immediate mode — call inside `CV.onDraw`, a node's draw, or a scene's draw)

| Call | Notes / defaults |
|---|---|
| `rect(x, y, w, h, style?)` | top-left corner. |
| `roundRect(x, y, w, h, r, style?)` | corner radius clamped to half the side. |
| `circle(x, y, r, style?)` | |
| `ellipse(x, y, rx, ry, rotation=0, style?)` | radians. |
| `line(x1, y1, x2, y2, style?)` | stroked; default white 4 px. |
| `polyline(points, style?)` / `polygon(points, style?)` | `[{x,y}, …]`; polygon closes. |
| `ngon(x, y, r, sides, rotation=0, style?)` | regular polygon, first vertex up. |
| `star(x, y, points, outer, inner, style?)` | first point up. |
| `arc(x, y, r, start, end, style?)` | radians, clockwise; open stroke, or a pie slice when `fill` is set. |
| `path(d, style?)` | SVG path data (M L H V C S Q T A Z, relative too); parsed once, cached. Fills when it ends with Z (or has `fill`), else strokes. |
| `text(str, x, y, style?) → {width, height, lines}` | **left-aligned, vertically centred on y** by default; `\n` and `maxWidth` wrap. |
| `image(src, x, y, w?, h?, {fit='fill', anchor='topleft', alpha, rotation, flipX})` | asset name, `data:`/`https:` URL or any canvas image source; not-yet-decoded images skip the frame (export waits). `fit: 'cover'\|'contain'\|'fill'`. |
| `linearGradient(x0, y0, x1, y1, stops)` / `radialGradient(x, y, r0, r1, stops)` | stops `['#f00', '#00f']` or `[[0,'#f00'],[1,'#00f']]`; identical calls reuse one cached gradient (fine per frame). |
| `sky(stops)` | full-stage vertical gradient (call first). |
| `vignette(strength=0.5, color='#000')` | darkens the edges. |
| `grain(amount=0.12)` | animated film grain (seeded, cheap). |
| `with({x, y, rotation, scale, scaleX, scaleY, alpha, blend}, fn)` | temporary transform/alpha for `fn(ctx)`. |

**ShapeStyle**: `fill`, `stroke` (color or gradient), `lineWidth` (default 4 when stroking), `alpha`,
`shadow {color, blur=12, x=0, y=0}`, `glow {color, blur=24}` (no offset, drawn twice), `blend`, `dash: [on, off]`,
`lineCap`, `lineJoin`. No style → filled with white (closed shapes) / stroked white (lines, open paths).

**TextStyle**: `font` (family or stack; default: style's body font, else Inter), `size=64`,
`weight=400`, `italic`, `color` (default: the applied `CV.style` ink, else `'#fff'`; or a gradient), `align='left'`, `baseline` (default centred
block; `'top'`, `'bottom'`, `'alphabetic'`), `maxWidth` (wraps), `lineHeight=1.2`, `letterSpacing`
(design units), `uppercase`, `stroke {color, width}` (drawn under the fill), `shadow` (blur 12, y 4),
`glow` (blur 24), `alpha`.
Measurements are cached per string+style; fonts that finish loading re-measure automatically.
Hebrew and Arabic run right to left (`align: 'left'` is still the left edge). Scripts with joined letters
(Arabic, Hindi, Thai…) ignore `letterSpacing`, and kinetic effects move them by the word.

## CV.fonts

| Member | Notes |
|---|---|
| `load(['Bebas Neue', 'Inter:400,700'])` | Google Fonts css2; resolves after ≤ 4 s even offline; failures warn and are listed in `k.fontsFailed`. Before the piece starts, loading holds the first frame. |
| `stacks.{display, body, mono, handwritten, pixel, serif}` | ready-made stacks: Inter, Inter, JetBrains Mono, Caveat, Press Start 2P, Playfair Display (+ system fallbacks). |

Fonts named in any text style (and the active `CV.style` fonts) are fetched automatically on first use;
system families (Arial, Georgia, SF Pro…) are never fetched. Default display weight is 800, or the
nearest weight the family actually has (no faux bold on single-weight fonts).

## Display list (retained mode)

Nodes live on a **layer** and draw every frame until destroyed. Higher `z` draws later; equal `z`
keeps insertion order. Groups transform, fade and clip their children.

| Call | Notes / defaults |
|---|---|
| `CV.add(node, layer='world')` | adds any `Node2D` (also your own objects with `draw(ctx, t)`), returns it. Re-adding moves it. |
| `CV.remove(node)` | detaches without destroying (add it again later). `node.destroy()` removes for good. |
| `CV.group({x, y, rotation, scale, alpha, z, layer})` | `group.add(child)`, `group.remove(child)`, `group.children`, `group.clip = {x, y, w, h, r?}` clips children (local units; `null` = off). |
| `CV.shape(kind, opts)` | `kind`: rect, roundRect, circle, ellipse, star, ngon, line, polygon, path. `opts`: x, y, w=200, h=120, r=60, rx, ry, points=5 (star) / sides=6 (ngon), inner, x2, y2, vertices, d, `style` (default: style accent fill), `trim`, `trimStart`, layer, z, rotation, scale, alpha, blend. rect/roundRect/ellipse are centred on x,y. |
| `CV.sprite(src, opts)` | `opts`: x, y, w, h (default image size / frame size), anchorX=0.5, anchorY=0.5, flipX, tint, rotation, scale, alpha, z, layer, `frameWidth`, `frameHeight`, `animations: {run: [0,1,2,3]}`. |
| `CV.node(draw(ctx, t), {x, y, rotation, scale, alpha, z, layer, update(dt, t)})` | custom node; draws in its local space (0,0 = x,y). `CV.draw.*` inside paints into it. |

**Node2D**: `x, y, rotation (rad), scaleX, scaleY, scale, alpha, visible, z, blend, update?(dt, t),
draw(ctx, t), destroy(), destroyed`. Assign `node.update = (dt, t) => …` any time.
**ShapeNode**: geometry fields are live (`w, h, r, …`), `style`, `trim` 0–1 (draw-on; fill fades in over
the last 15 %), `trimStart` 0–1. **SpriteNode**: `frame` (sheet index), `play(name, fps=12,
loop=true)`, `animation`, `stop()`, `source`, `w`, `h`, `tint` (multiplied colour), `flipX`.
Sprite sheets are read left→right, top→bottom.

Layers: `background` (no camera) · `world` (camera) · `fx` (no camera) · `ui` (no camera, top).

## CV.text — kinetic typography

`CV.text.create(str, opts) → KineticText` (a node on the **ui** layer by default). Options = TextStyle +:

| Option | Default |
|---|---|
| `x, y` | stage centre; text is centre-aligned on x and vertically centred on y |
| `effect` | `'fade'` — entrance |
| `exit` | same family as `effect` (slides/drop/fade continue their motion, others play backwards) |
| `at` | now (clock seconds) — entrance start |
| `duration` | 0.8 s per unit |
| `out` | none — clock time to start the exit |
| `by` | `'char'` (`'word'`, `'line'`) |
| `stagger` | per unit: char 0.04 / word 0.1 / line 0.16 (typewriter 0.055 / 0.16 / 0.5); total spread capped at 1.2 s (typewriter 2.6 s) |
| `idle` | `'none'`; `'float'`, `'pulse'`, `'wave'`, `'shake'`, `'glow'` (ramps in after the entrance) |
| `font, size, weight, color` | style display font (else `stacks.display`), 96, 800 (nearest available), the style's ink (else white) |
| `maxWidth` | 90 % of the stage width (wraps) |
| `layer, z` | `'ui'`, 0 |
| `exitDuration` | max(0.3, 0.75 × duration) |
| `highlightColor` | style accent, else `#FFD23F` (highlight marker; text colour auto-contrasts) |
| `gradient: ['#fff', '#ffb347']` | vertical fill gradient per line |
| `seed` | glitch / scramble / flicker pattern seed |

Methods: `enter(at?, effect?)` replays the entrance (clears a pending exit); `exit(at?, effect?)`.
Live fields: `text`, `style`, `effect`, plus Node2D, `entranceDuration` (s, incl. stagger; read-only).
`CV.text.measure(str, style?) → {width, height, lines}`, `CV.text.wrap(str, maxWidth, style?) → lines`,
`CV.text.effects` (all 20).

| Effect | Look |
|---|---|
| `none` | appears instantly |
| `fade` | smooth opacity |
| `pop` | scale overshoot (back-out) |
| `slideUp` / `slideDown` | rises / drops into place through a line mask |
| `slideLeft` / `slideRight` | slides in sideways with a fade |
| `typewriter` | keys appear one by one with a caret (blinks after typing); exit backspaces |
| `wave` | glyphs spring up in a wave |
| `glitch` | jittered RGB ghosts, slices and random glyphs settling |
| `blurIn` | from blurred and slightly large |
| `scaleIn` | shrinks in from 2.7× (expo) |
| `neon` | tubes flicker on with glow (dim tubes before) |
| `bounce` | falls in and bounces |
| `rotateIn` | spins in around each glyph |
| `scramble` | random characters resolve into the text |
| `highlight` | a marker bar sweeps behind each line |
| `flicker` | glyphs blink on irregularly |
| `drop` | falls from above with a squash on impact |
| `elastic` | stretchy elastic scale |

## CV.particles

`CV.particles(preset | options, opts?) → Emitter`. Presets are tuned for a full 1920×1080 frame;
`opts.scale` scales a whole effect (sizes, speeds, forces); `rotation`, `visible` and a numeric `alpha` set the
emitter node (a numeric `alpha` fades the whole effect).

| Preset | Kind | Notes |
|---|---|---|
| `fire` `smoke` `steam` | positional, continuous | flame ~350 tall at (x,y) / rising plumes |
| `sparks` `magic` `hearts` | positional, continuous | spark fountain / sparkle cloud / rising hearts |
| `trail` | positional, continuous | move the emitter (x/y, `follow`) and it leaves a glowing trail |
| `explosion` `coins` `debris` `splash` | **burst** | fire once when started (default at creation) and on `burst()` |
| `rain` `confetti` `leaves` `petals` | ambient, from the top | full width (wind drift compensated) |
| `snow` `dust` `stars` `fireflies` `glitter` | ambient, fill the frame | prewarmed: the frame is full at t = 0 |
| `bubbles` `embers` | ambient, from the bottom | |
| `warp` | ambient, from the centre | hyperspace streaks |

Placement: ambient presets cover the stage unless you give `x`/`y`/`area` (then they emit around that
point in a preset-sized area). Default layer: ambient → `'fx'`; positional → `'world'` when the game
module is active (camera space), else `'fx'` (above `CV.onDraw`). Pass `layer` to override.

Options (override any preset value; overrides apply to the preset's main system):

| Option | Default | Notes |
|---|---|---|
| `rate` | 30 | particles/s while emitting |
| `burst` | 0 | count per `start()` / `burst()` |
| `max` | 400 | pool size (≤ 6000) |
| `life` | [1, 2] | seconds |
| `speed` | [60, 160] | units/s |
| `angle`, `spread` | −90, 50 | **degrees** (0 = right, 90 = down) |
| `gravity` | {x:0, y:0} | units/s² (a number = y) |
| `drag` | 0.2 | exponential damping rate /s: 0.2 ≈ −18 %/s, 1 ≈ −63 %/s (never freezes) |
| `size` | [14, 2] | start → end |
| `colors` | ['#fff', '#8ec5ff'] | ramp over life (`colorBy: 'particle'` picks one each) |
| `alpha` | [1, 0] | start → end per particle (a plain number fades the emitter instead) |
| `shape` | 'circle' | circle square line star spark triangle heart image dot glow sparkle leaf petal coin bubble puff shard ring |
| `image` | — | asset/URL/canvas for `shape: 'image'` |
| `blend` | 'lighter' | any composite op (`'source-over'` for opaque things) |
| `area` | — | `{w, h}` rect or `{r}` disc around x,y |
| `turbulence` | 0 | curl-noise flow strength (units/s) |
| `spin` | [0, 0] | rad/s |
| `sway` | 0 | side-to-side drift (units) |
| more | | `fadeIn` 0.05, `fadeOut` 0 (fractions of life), `twinkle` 0–1 + `twinkleSpeed` 4 Hz, `sizeVar` 0.2, `colorBy`, `flutter` 0–1 (tumbling flip), `stretch` 0.03 (spark/line length = speed × stretch), `aspect` 1, `depth` 0–1 (parallax: far = smaller/slower/fainter), `accel` (speed growth/s), `prewarm` s, `popIn`, `delay` (burst delay), `seed` |

**Emitter** (a Node2D: move/rotate/scale it): `start()`, `stop()` (live particles finish),
`burst(n?)` (n for the main system, others proportional), `follow(target | null)` (copies target x/y each
frame; stops emitting when the target is destroyed), `emitting`, `count`, `options` (live object;
assigning merges), `clear()` (drops live particles). Particles live in the parent's space, so a moving emitter leaves
trails. Sprites are pre-rendered per colour; the simulation is typed arrays with no per-frame
allocation.

## CV.camera (world layer only)

| Member | Notes |
|---|---|
| `x, y` | world point at the stage centre (default: stage centre → identity) |
| `zoom` (1), `rotation` (0, rad) | about the stage centre; tween them |
| `follow(target, lerp=0.1, offset={x:0,y:0})` | eases toward `target + offset` every frame (frame-rate independent; 1 = locked); first follow snaps; `null` stops |
| `shake(intensity=20, duration=0.4)` | seeded noise shake, quadratic decay; stacks (max 8) |
| `bounds = {x, y, w, h}` | keeps the view inside (zoom-aware; centres if smaller); `null` = free |
| `toWorld(p)`, `toScreen(p)` | stage ↔ world (ignores shake) |
| `apply(ctx)` | apply the camera to your own drawing (world nodes get it automatically) |
| `reset()` | identity, no follow/bounds/shake |

## CV.scenes

```js
CV.scenes.define('title', { duration: 3, next: 'main', enter(data) {}, update(dt, t) {}, draw(ctx, t) {}, exit() {} });
CV.scenes.go('title', { transition: 'fade', duration: 0.6, data });
```

- `t` / `CV.scenes.time` = seconds since the scene started; `CV.scenes.current` = its name.
- `duration` + `next` auto-advance on the exact clock boundary (frame-rate independent).
- Nodes, texts and emitters **created inside a scene's callbacks belong to it** and are destroyed when
  it exits. `CV.scenes.keep(node)` opts one out.
- Transitions (default `'crossfade'`, 0.6 s): all 20 `TransitionName`s, rendered by the fx module when
  loaded (built-in fallback for the common ones otherwise). Names are forgiving: case, spaces and
  dashes are ignored and common aliases (`push`, `wipe`, `iris`, `dip`, `fadeToBlack`…) map to the
  canonical names. The outgoing picture is a snapshot; the new scene is live. `fade`, `fadeWhite`, `flash`, `pixelate`, `spin` switch at their **midpoint**: the old
  scene keeps running until then and the new one starts (t = 0) when it becomes visible.
- Per-scene `transition: 'wipeLeft' | {type, duration}` (go() options win) and
  `background(ctx, t)`, drawn under every layer — paint scene backdrops there, not in `draw`.
- `go()` creates the stage if the piece has none yet. `go()` during draw (or inside enter/exit) is
  queued to the next update. Errors in scene callbacks are
  reported once and never stop the piece. Looping restarts at the first scene.

## CV.captions

| Member | Notes |
|---|---|
| `add(text, start, end)` | one cue (seconds); whitespace normalised; long cues paginate into ≤ 2-line pages, time split by length |
| `fromLines([{text, start, end}])` | many cues |
| `style(s)` | merges: TextStyle + `position` ('bottom'\|'top'\|'center'), `box` (true), `boxColor` ('rgba(0,0,0,0.55)'), `karaoke` (false), `highlightColor` (style accent, else '#FFD23F'), `margin` (8 % of height; 20 % in portrait) |
| `clear()` | remove all cues |
| `enabled` | true; false hides rendering (cues still tracked) |
| `current` | text of the page on screen now (also when disabled — render your own) |

Defaults: body font bold 700, size 5 % of the short side (54 at 1080p), white, max width
min(80 % W, 21 em), rounded translucent box, 0.15 s fades (skipped between back-to-back cues). Karaoke
highlights the current word with timings estimated from word lengths. `box: false` → dark outline +
soft shadow instead.

## Recipes

**Title card that types itself, then leaves**
```js
CV.text.create('Breaking news', { effect: 'typewriter', font: CV.fonts.stacks.mono, size: 80, at: 0.5, out: 4 });
```

**Lower-third with a highlight sweep**
```js
CV.text.create('Ada Lovelace', { x: 120, y: 880, align: 'left', effect: 'highlight', size: 64, color: '#111', highlightColor: '#ffd166' });
```

**Draw-on logo outline**
```js
const logo = CV.shape('path', { x: 960, y: 540, d: 'M-200 0 C-200 -150 200 -150 200 0 S-200 150 -200 0Z',
  trim: 0, style: { stroke: '#7af0ff', lineWidth: 8, glow: { color: '#3fd7ff', blur: 30 } } });
CV.tween(logo, { trim: 1 }, { duration: 2, ease: 'inOutCubic' });
```

**Campfire with smoke and embers, camera push-in**
```js
CV.particles('smoke', { x: 960, y: 820, layer: 'world' });   // the camera moves the world layer only
CV.particles('fire', { x: 960, y: 900, layer: 'world' });
CV.particles('embers');                                       // ambient: fills the screen, stays put
CV.tween(CV.camera, { zoom: 1.3 }, { duration: 6, ease: 'inOutSine' });
```

**Impact: burst + shake**
```js
const boom = CV.particles('explosion', { x: 1200, y: 600, autoStart: false });
CV.after(2, () => { boom.burst(); CV.camera.shake(40, 0.6); });
```

**Comet with a trail the camera follows**
```js
const comet = CV.node(() => CV.draw.circle(0, 0, 24, { fill: '#fff', glow: { color: '#7fd0ff', blur: 50 } }), { layer: 'world' });
comet.update = (dt, t) => { comet.x = 200 + t * 400; comet.y = 540 + Math.sin(t * 2) * 150; };
CV.particles('trail', { layer: 'world' }).follow(comet);
CV.camera.follow(comet, 0.08, { x: 200, y: 0 });
```

**Two scenes with a wipe and captions**
```js
CV.scenes.define('a', { duration: 3, next: 'b', enter() { CV.text.create('One', { effect: 'pop' }); } });
CV.scenes.define('b', { transition: 'wipeLeft', enter() { CV.text.create('Two', { effect: 'slideUp', by: 'word' }); } });
CV.scenes.go('a');
CV.captions.style({ karaoke: true });
CV.captions.fromLines([{ text: 'First things first.', start: 0.3, end: 2.8 }, { text: 'Then the second act.', start: 3.4, end: 6 }]);
```

## Gotchas

- `CV.onDraw` (order 100) and a scene's `draw` paint **over world-layer nodes**. Paint full-screen
  backgrounds in a background-layer node (`CV.node(fn, { layer: 'background' })`), a scene
  `background(ctx, t)`, or `CV.onDraw(fn, -3000)`. A full-stage `rect`/`sky` drawn over world nodes
  warns once.
- Particle `angle`/`spread` are degrees; node `rotation` is radians.
- Kinetic text defaults to the **ui** layer — the camera never moves it; use `layer: 'world'` for
  text that belongs in the scene. Captions draw above everything, FX included.
- `CV.draw.text` is left-aligned; `CV.text.create` is centred. Both centre vertically on `y`.
- Texts are clock-driven: `at` is absolute clock time. Inside scenes use `CV.clock.time + delay`.
- Burst presets fire as soon as they are created — pass `autoStart: false` and call `burst()` later.
- Particles spawn in the emitter's parent space: put an emitter in a group to move effects with it;
  moving the emitter itself leaves a trail.
- `CV.camera` changes nothing unless world-layer nodes exist (or you call `CV.camera.apply(ctx)`).
- Seeking backwards reloads the piece; everything (seeds included) replays identically.
- Images by asset name decode lazily: the first frame using one may skip it (exports wait for it).
- Heavy on phones: hundreds of large soft particles (smoke/steam at big sizes), very large `glow`
  blurs on many shapes, and per-glyph effects on long paragraphs. Prefer fewer, bigger sprites.

## For module authors (kernel services)

- `k.services.gfx.renderNode(ctx, node, t)` — draw any node (transform, alpha, blend, children) into
  `ctx`; `updateNode(node, dt, t)` — advance it (update + children + emitters); `detach(node)` — remove
  it from its layer/parent without destroying (for composers that render nodes themselves).
- `k.services.captions` — the `CV.captions` object (movie module feeds narration cues).
- Uses `k.services.transition` (fx) for scene transitions and `k.services.styles.current()` for
  default fonts/accent colours; both optional.
