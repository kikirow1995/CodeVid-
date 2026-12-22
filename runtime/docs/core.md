# CV core — reference

The core is the engine every piece runs on: the stage, the clock and frame loop, timelines/tweens,
eases, math, seeded randomness, noise, color, assets, start-up, errors, and **time virtualization**
(requestAnimationFrame / performance.now / Date follow the engine clock, so even hand-written loops
pause, seek and export frame-exactly). Everything below is on `window.CV`.

```js
CV.stage({ aspect: '16:9', background: '#0b0d17' });   // design units: 1920×1080
CV.duration(6);                                          // enables scrubbing, looping, auto-length export
const box = { x: 200, a: 0 };
CV.timeline()
  .to(box, { x: 1720 }, { duration: 1.2, ease: 'inOutCubic' })
  .to(box, { a: 1 }, { duration: 0.4, at: '<' });
CV.onDraw((ctx, t) => {
  ctx.globalAlpha = box.a;
  ctx.fillStyle = CV.color.palette('sunset')[3];
  ctx.fillRect(box.x - 60, CV.current.cy - 60, 120, 120);
});
```

## Life cycle & modes

1. `codevid.js` runs first: CV exists synchronously; your scripts register handlers at top level.
2. At DOMContentLoaded `CV.start(fn, preload)` callbacks run **in order** (async ok). Start waits for
   them, their preloads, `CV.load.*` calls made before start, `imageSync` decodes, `document.fonts`
   and the page `load` event — **capped at 8 s total** (then starts anyway, warning which waits hung).
3. First frame renders at t = 0 (or fast-forwards to the host's `startAt`), clock events `start`, then
   the mode runs: **interactive** (real-time loop; plays unless the host started it paused),
   **headless** (virtual time at 30 fps, frames captured, one report), **record** (the recorder steps it).

Frame pipeline (one engine frame): clock advances → `CV.after/every` timers → timelines → `update`
handlers → [render] stage clear → `draw` handlers → your `requestAnimationFrame` callbacks → `post`
handlers → FX post-processor → `overlay` handlers (on the display canvas: transitions, flashes/fades,
your overlay drawings, then captions) → frame-end hooks.
While paused nothing advances; a re-render (resize, stage change) runs only draw/post/overlay.

## Stage

`CV.stage(opts?) → Stage` — get THE stage (created on first use); passing options reconfigures it
(`CV.stage('9:16')` is shorthand for `{ aspect: '9:16' }`).
`CV.current` — the stage (creates it with defaults). Created lazily: a piece that never draws through
CV gets no stage (its own canvas or DOM is captured instead).

| Option | Default | |
|---|---|---|
| `aspect` | boot aspect, else `'16:9'` | `'16:9' '9:16' '1:1' '4:5' '21:9'`, a number (w/h) or `'4:3'`-style string |
| `width` / `height` | from aspect | design size: 16:9 → 1920×1080, 9:16 → 1080×1920, 1:1 → 1080², 4:5 → 1080×1350, 21:9 → 2520×1080 |
| `background` | `'#000'` | clear color; `'transparent'` clears to transparent |
| `autoClear` | `true` | `false` keeps last frame (trails); overlays still never smear (separate display canvas) |
| `maxPixelRatio` | `2` | preview buffer = CSS size × min(dpr, this), within ~4.2 MP; export size is independent |
| `fit` | `'contain'` | letterboxed; `'cover'` crops to fill |
| `smoothing` | `true` | `false` = crisp pixel art (also sets CSS `image-rendering: pixelated`) |

Stage members: `canvas`, `ctx` (pre-scaled: draw in design units), `width`, `height`, `cx`, `cy`, `aspect`,
`scale` (buffer px per design unit), `background`, `autoClear` (both settable), `root` (fixed full-viewport
container), `toStage(clientX, clientY) → {x,y}`, `clear(color?)`, `resetTransform()`,
`composite(canvas, {order = -1000, alpha = 1}) → Off` (draw an extra/WebGL canvas into the stage each frame),
`output()` (canvas holding the final picture, after FX), `resize()`.

Every handler starts with a clean ctx: base transform, `globalAlpha 1`, `source-over`, no shadow, no filter.
Unbalanced `save()`s are repaired next frame.

## Clock & loop

`CV.clock`: `time` (s, playhead), `dt` (s since last frame; ≤ 0.1 real × rate; fixed when stepping),
`frame`, `playing`, `rate` (0–16, settable), `duration` (settable), `loop` (settable; default true in interactive
when a duration is set, false in headless/record), `virtual` (frames are stepped), `play()`, `pause()`,
`toggle()`, `seek(t)`, `restart()`.

- `seek` forward fast-forwards in virtual time (sims, rAF loops, timers all run, nothing renders until t).
  Backward seek / `restart()` ask the host to reload the preview at t (fresh document, deterministic replay).
- Reaching a non-looping end clamps, pauses and emits `end`; a loop wrap emits `restart`.
- `CV.clock.pause()` called while loading (e.g. "tap to start") keeps the piece paused after start.

| Function | |
|---|---|
| `CV.duration(seconds)` | declare the piece length (≤ 3 h). Omit for open-ended pieces/games. `CV.duration = 6` and `CV.clock.duration = 6` are accepted too. |
| `CV.on(phase, fn(ctx, t, dt), order?) → Off` | phases `'update'` (order 0) `'draw'` `'post'` `'overlay'` (order 100). Draw-type phases create the stage. |
| `CV.on(event, fn) → Off` | `'start' 'play' 'pause' 'seek' 'restart' 'end' 'resize'` (+ `'frame'` after each rendered frame). `start` registered late runs at once. |
| `CV.onUpdate(fn(dt, t)) → Off` | simulation step; runs every frame (also while fast-forwarding), before drawing |
| `CV.onDraw(fn(ctx, t, dt), order = 100) → Off` | draw on the stage; lower orders first (`-2000` background, `0` world, `1000` fx, `2000` ui) |
| `CV.after(s, fn) → Off` | once after s seconds of clock time |
| `CV.every(s, fn) → Off` | repeatedly (min 1/240 s), catches up at most 32 missed calls |
| `CV.start(fn, preload?)` | async setup after `preload` (asset names, or font families like `'Bebas Neue'`) is ready; errors reported |

Timers and timelines created **while loading** (top level / `CV.start`) are pinned to the piece: they
replay on every loop wrap and after seeks. Ones created later (input, other timers) count playback time
and play once.

## Timeline & tweens

`CV.timeline({ autoplay = true, start = clock time, repeat = 0, yoyo = false, defaults }) → Timeline`
`CV.tween(target, props, vars) → Timeline` — one tween, starting at `vars.at` (clock s) or now.

| Method | |
|---|---|
| `to(target, props, vars?)` | animate to `props` (start values read when the tween first starts) |
| `from(target, props, vars?)` | animate from `props` to current values; renders the from-state immediately |
| `fromTo(target, from, to, vars?)` | explicit both ends (from-state rendered immediately) |
| `set(target, props, at?)` | instant change (any values) |
| `call(fn, at?)` / `onComplete(fn)` | callbacks fire only when crossed **forward** |
| `add(timeline \| fn(tl), at?)` | nest a timeline or build one inline; `add(() => …)` (no args) = `call` |
| `label(name, at?)`, `wait(s)` | named positions; move the insertion cursor |
| `stagger(targets, props, {each = 0.1, from: 'start'\|'end'\|'center'\|'random', …vars})` | same tween across targets |
| `seek(t)` `play()` `pause()` `restart()` `kill()` | `seek` is deterministic and idempotent (backward too) |
| `duration`, `time` | total length incl. repeats; local playhead |

Vars: `duration 0.6`, `ease` (default: the applied `CV.style` ease, else `'outCubic'`), `delay`,
`repeat` (−1 = forever), `yoyo`, `onStart`, `onUpdate(progress)`, `onComplete`, `at`, `stagger`
(number or `{each, amount, from}`). GSAP-style vars written inside props (`{x: 5, duration: 2}`) are accepted.

Positions (`at`): `2.5` absolute · `'+=0.5'` / `'-=0.2'` from the end · `'<'` start of previous ·
`'>'` end of previous (default) · `'<0.3'` / `'>-0.1'` · `'label'` · `'label+=1'` (unknown labels are created at the end).

Props: numbers; CSS colors (interpolated in OKLab); unit strings (`'10px'`→`'40px'`, `'50%'`);
multi-number strings (`'translate(0px, 10px)'`); relative `'+=100'`, `'*=2'`; nested paths `'pos.x'`;
arrays of objects (each is a target); DOM elements (`x y rotation scale scaleX scaleY skewX skewY` in
px/deg as CSS transform, other keys as `style` with `px` added). A target missing a prop starts from 0.

## Ease

`CV.ease.<name>(t)` for all 31 names: `linear` and `in/out/inOut` × `Quad Cubic Quart Quint Sine Expo
Circ Back Elastic Bounce`. `CV.ease.get(e)` resolves a name or function (unknown → warning + default).
`CV.ease.spring(stiffness = 100, damping = 10)` (settles exactly at 1), `steps(n)`, `bezier(x1, y1, x2, y2)`,
`CV.ease.names`. `CV.ease.easeOutBack(t)` is the same as `outBack`, and names from other libraries work anywhere an ease is accepted: `'power2.out'`,
`'back.out(1.7)'`, `'elastic.out(1, 0.3)'`, `'easeInOutCubic'`, `'ease-in-out'`, `'cubic-bezier(…)'`,
`'steps(4)'`, `'Quadratic.InOut'`, `'sine.in'`, `'spring(120, 12)'`.

## Math

`CV.math`: `TAU`, `lerp(a, b, t)`, `clamp(v, min = 0, max = 1)`, `map(v, inMin, inMax, outMin, outMax, clamp?)`,
`norm(v, min, max)`, `smoothstep(e0, e1, x)`, `fract`, `mod(a, n)` (always ≥ 0), `wrap(v, min, max)`,
`pingpong(t, length)`, `damp(a, b, lambda, dt)` (frame-rate independent smoothing), `approach(v, target, step)`,
`dist`, `angle(x1, y1, x2, y2)`, `rad(deg)`, `deg(rad)`, `spline(points, t)` (Catmull-Rom through all points),
`bezier(p0, p1, p2, p3, t)`, `vec2.{add, sub, scale, len, norm, dot, rotate, lerp, fromAngle(rad, len = 1)}`.

## Random & noise

`CV.random` — shared RNG seeded from the project seed (same every reload; reshuffle = new seed).
`CV.rng(seed?)` — own stream: number/string seed, or derived from the project seed + a counter.
Rng: `seed`, `next()` [0,1), `float(min = 0, max = 1)`, `int(min, max)` (inclusive), `pick(arr)`,
`shuffle(arr)` (in place), `chance(p)`, `gaussian(mean = 0, sd = 1)`, `sign()`, `inCircle(r)` (centered on 0),
`inRect(w, h)` ([0,w)×[0,h)).

`CV.noise` (seeded simplex): `simplex2(x, y)`, `simplex3(x, y, z)` ∈ [−1, 1]; `fbm2/fbm3(…, octaves = 4,
lacunarity = 2, gain = 0.5)` normalized to [−1, 1]; `ridged2(x, y, octaves = 4)` ∈ [0, 1];
`curl2(x, y, eps = 1e-3)` divergence-free flow vector; `worley2(x, y)` ∈ [0, 1]; `seed(n)`.
Features are ~1 unit apart: scale design units down (`x * 0.002`). Animate with the 3rd coordinate (`t * 0.1`).

`Math.random()` is seeded as well, so checks and exports match the preview, but all code shares that one
stream: one more call anywhere changes every number after it. `CV.rng('trees')` keeps a part as it is.

## Color

`CV.color`: `parse(c) → {r, g, b, a}` (hex 3/4/6/8, rgb/rgba, hsl/hsla, oklch, oklab, 148 named colors,
`transparent`; anything else the browser knows; bad input → black + one warning), `css(rgba)` (hex, or
`rgba()` when translucent), `mix(a, b, t, space = 'oklab')`, `lighten(c, amount = 0.1)` / `darken` (OKLCH
lightness), `saturate(c, amount = 0.2)` (chroma ×(1+amount), negative desaturates), `alpha(c, a)`,
`hsl(h, s, l, a?)` (s/l as 0–1 or 0–100), `ramp(stops) → fn(t)` (OKLab, cached), `palette(name)`,
`palettes`, `random(rng = CV.random)` (pleasant mid-light OKLCH color).
Palettes (22): sunset ocean forest neon pastel mono fire ice candy earth retro cyberpunk vapor noir
autumn spring galaxy desert jungle royal (5–6 colors each), gameboy (the 4 original greens),
pico8 (the 16 PICO-8 colors).

## Assets

Media and data files are passed in by the app. Names are matched tolerantly: exact → case-insensitive →
file name → file name without extension (`'hero'` finds `'images/Hero.PNG'`).

| Function | |
|---|---|
| `CV.asset(name) → string \| undefined` | blob: URL (http/data/blob URLs pass through) |
| `CV.assets.list() → [{name, mime, kind, size}]`, `CV.assets.has(name)` | |
| `CV.load.image(name) → Promise<HTMLImageElement>` | decoded |
| `CV.load.video(name, {loop = true, muted = true}) → Promise<HTMLVideoElement>` | inline, resolves on first frame; follows the engine clock in headless/export |
| `CV.load.audio(name) → Promise<AudioBuffer>` | decoded with `CV.audio.ctx` (or an offline context) |
| `CV.load.json(name)` / `CV.load.text(name)` | project data files (`.json`, `.txt`, `.glsl`, `.svg`) by name: `await CV.load.json('levels.json')` |
| `CV.load.all(names) → Promise<void>` | by kind; never rejects (missing names are warned and reported) |

Loads started before the piece starts delay the first frame (so it is never missing images).
Missing names reject with the list of available assets and are reported to the app.

## Time virtualization (why hand-written code just works)

`requestAnimationFrame`, `cancelAnimationFrame`, `performance.now()`, `Date.now()` and `new Date()` follow the
**engine clock** in every mode: monotonic, advances only while playing, scaled by `rate`, stepped exactly
in headless/export and during seeks. rAF callbacks get the engine timestamp; while paused they don't run.
CSS/WAAPI animations (`document.getAnimations()`) and `<video>` follow it too: frame-exact in headless/export,
paused/resumed with the clock, rewound on loop wraps (rAF timestamps and `performance.now()` keep counting up).
`setTimeout`/`setInterval` fire at the right piece time in checks, exports and seeks; in the live preview they
are real timers that ignore pause, rate and loops. Use `CV.after` / `CV.every` for anything timed.

## Debug & lib

`CV.debug.fps(show = true)` (meter: fps, time, frame, last debug logs; not drawn in exports),
`CV.debug.log(...args)`, `CV.debug.grid(show = true, step = 100)` (design-unit grid, labels every 5 lines,
center cross). `CV.lib` — shortcut library: `CV.lib.define(name, value)` (warns on overwrite), then `CV.lib.name`.
`CV.version`, `CV.mode` (`'interactive' | 'headless' | 'record'`).

## Errors & logs

Uncaught errors, unhandled rejections, `console.*` and errors thrown inside any handler, timer or tween
callback are reported to the app with file + line (identical errors are folded with a count) — and the
piece keeps running: a throwing handler is skipped for that frame, the others still draw. Validation
problems (bad ease names, missing assets, wrong argument types) warn **once** and fall back to defaults.

## Recipes

**Title card with labels and stagger**
```js
const letters = [...'HELLO'].map((ch) => ({ ch, y: 120, a: 0 }));
const line = { w: 0 };
CV.timeline({ defaults: { ease: 'outBack' } })
  .stagger(letters, { y: 0, a: 1 }, { each: 0.06, duration: 0.8 })
  .label('sub')
  .to(line, { w: 1 }, { duration: 0.6, ease: 'inOutCubic', at: 'sub-=0.2' })
  .to(letters, { a: 0 }, { duration: 0.4, at: 4 });
```

**Simulation that survives seeks and exports** (state in update, drawing in draw)
```js
const p = Array.from({ length: 500 }, () => ({ x: CV.random.float(0, 1920), y: CV.random.float(0, 1080) }));
CV.onUpdate((dt, t) => { for (const q of p) { const a = CV.noise.simplex3(q.x * 0.002, q.y * 0.002, t * 0.1) * 6.28; q.x += Math.cos(a) * 80 * dt; q.y += Math.sin(a) * 80 * dt; } });
CV.onDraw((ctx) => { ctx.fillStyle = '#9cf'; for (const q of p) ctx.fillRect(q.x, q.y, 3, 3); });
```

**Trails without smearing the HUD**
```js
CV.stage({ autoClear: false, background: '#000' });
CV.onDraw((ctx) => { ctx.fillStyle = 'rgba(0,0,0,0.08)'; ctx.fillRect(0, 0, 1920, 1080); /* …moving shapes… */ });
CV.on('overlay', (ctx, t) => {             // display canvas: never trails
  ctx.fillStyle = '#fff'; ctx.font = '600 40px Inter, sans-serif';
  ctx.fillText(t.toFixed(1), 40, 60);
});
```

**Preloading** (first frame already has the images)
```js
let hero;
CV.start(async () => { hero = await CV.load.image('hero.png'); }, ['Bebas Neue']);
CV.onDraw((ctx) => hero && ctx.drawImage(hero, 0, 0, 1920, 1080));
```

**Beat-synced events that loop with the piece**
```js
CV.duration(8);
CV.every(0.5, () => pulse.v = 1);          // pinned: replays identically each loop
CV.onUpdate((dt) => pulse.v = CV.math.damp(pulse.v, 0, 8, dt));
```

**Video plate under drawings** (frame-exact in export)
```js
let v;
CV.start(async () => { v = await CV.load.video('plate.mp4'); v.play(); });
CV.onDraw((ctx) => v && ctx.drawImage(v, 0, 0, 1920, 1080), -2000);
```

## Gotchas

- Draw in **design units** (1920×1080 for 16:9) — never `canvas.width`. Use `CV.current.width/height/cx/cy`.
- Don't call `ctx.setTransform` with absolute pixels; use `stage.resetTransform()` / `save()`+`restore()`.
- `to()` reads start values when the tween **starts**, not when created; use `fromTo` for fixed starts.
- Callbacks (`call`, `onComplete`, `onStart`) fire when the playhead crosses them **forward** only.
- `CV.clock.restart()` and backward seeks reload the preview: keep state in code that re-runs from t = 0.
- `setTimeout`/`setInterval` ignore pause and loops in the live preview. Use `CV.after`/`CV.every`.
- `CV.draw.*` outside a frame (top level, `CV.after`) is wiped by the next one (warns): draw in `CV.onDraw`.
- HTML overlays over the stage need `position: absolute/fixed` (the stage is a fixed full-viewport layer
  first in `<body>`); in-flow content is hidden behind it. DOM is not part of exports.
- Hidden or tiny canvases are not "the piece": without a stage, the largest visible canvas covering
  ≥ 20 % of the viewport is captured, else the DOM is snapshotted.
- CSS animations follow the clock, but not `rate` changes in interactive playback.
- Headless checks run at 30 fps with synthesized input; a `CV.start` that waits for a tap delays start
  until the 8 s cap — wait for input inside the piece instead.

## Kernel (module authors)

Modules receive `k: Kernel` (runtime/src/kernel.ts). `k.on(phase, fn, order)` (orders: `ORDER`,
`UPDATE_ORDER`), `k.onEvent(ev, fn)` (+ `ffstart`/`ffend` around fast-forwards, `started`, `stage`,
`frame`), `k.stage(opts)` creates the stage, `k.currentStage` doesn't, `k.setPostProcessor(pp)`,
`k.captureSource()`, `k.capture(opts)`, `k.assets.imageSync(name)`, `k.hold(promise, label)` (before start),
`k.started`, `k.driver.{manual, setManual, step, advanceTo, addBarrier, onFrameEnd, fps}`,
`k.real.*` (real time for plumbing), `k.log`, `k.reportError(err, kind)`, `k.post`, `k.onHost`, `k.uses`,
`k.services`, `k.info()`. Notes: the display canvas differs from `stage.canvas` when a post-processor is
installed **or** `autoClear` is false; user rAF callbacks also run on non-rendered fast-forward steps;
`CV.load.video` registers videos with the media driver (virtual seeking); headless stage buffers render
at the capture height.
