# CV.fx & CV.style — reference

`CV.fx` post-processes the finished stage picture (a WebGL chain of passes), draws full-screen
flashes/fades, and plays live transitions. `CV.style` applies a complete art direction: stage
background, fonts, an FX chain and the default tween ease. Everything is driven by **clock time**,
so pausing, seeking, looping and frame-exact export show exactly what the preview showed.

```js
CV.style.apply('cinematic');                       // background + fonts + grade/bloom/vignette/grain/letterbox
CV.fx.add({ name: 'grain', amount: 0.08 });         // tweak on top
CV.tween(CV.fx.params('bloom'), { strength: 1.2 }, { duration: 2 });  // params are live objects
CV.after(4, () => CV.fx.transition('wipeLeft', 0.6, () => showScene(2)));
```

## Where FX sit in a frame

update → draw (`CV.onDraw`, display list) → **post chain** (stage canvas → WebGL → display
canvas) → **overlay phase** (`CV.fx.transition`, then `flash`/`fadeTo`/`fadeFrom` at order 0, then
your `CV.on('overlay', fn, order > 0)` drawings, then `CV.captions` at order 3000). Overlay drawings are *not* post-processed — put labels or
debug text there to keep them crisp. DOM elements are never affected (and never exported).

## CV.fx

| Member | What it does |
|---|---|
| `supported: boolean` | WebGL (2, else 1) post-processing works here. `false` → only the ²ᴰ passes below run (Canvas2D). |
| `available: FxName[]` | Passes that will render on this device (all 30, or the 8 ²ᴰ ones). |
| `use(specs \| null)` | Replace the chain. `null`/`[]` removes post-processing entirely (zero cost). Same list again = no-op. |
| `add(spec)` | Add one pass (replaces a pass of the same name). |
| `remove(name)` | Remove one pass. Removing the last one removes post-processing. |
| `params(name)` | The pass's **live** params object — mutate or tween it; read every frame. `{}` for unknown names. Values are numbers except the color strings (`vignette.color`, `duotone.dark/light`, `grade.shadows/highlights`, `outline.color`, `letterbox.color`, `flash.color`) and the boolean `enabled`. |
| `flash(color='#fff', duration=0.25)` | Full-screen flash decaying over `duration` s. Light colors add light (screen blend); dark ones (`'#000'`) blink the picture out. |
| `fadeTo(color='#000', duration=1)` | Fade the picture to `color` and **hold** it. |
| `fadeFrom(color='#000', duration=1)` | Fade back in (from the current fade level, or from fully covered). |
| `transition(name, duration=0.6, onMidpoint?)` | Live transition from the current picture to whatever you draw next; `Promise<void>` resolves at the end. Names are forgiving (`'push'`, `'iris'`, `'fade-to-black'` …). |
| `transitions: TransitionName[]` | Every transition name. |
| `active: FxName[]` | Passes in the chain, in run order. |
| `chain() → FxPassSpec[]` | The live chain as specs (name, params, `mix`, `enabled`, `order`): `CV.fx.use(CV.fx.chain())` restores it exactly — save a look, tweak, then put it back. |

### Pass specs

A spec is a name or an object: `'bloom'`, `{ name: 'bloom', strength: 1.2, mix: 0.5 }`.

- Every pass also takes **`mix`** (0–1, blend over its input — tween it to fade a look in/out),
  **`enabled`** (false skips the pass) and **`order`** (run position; default = the rank column).
- Names are forgiving: case, `-`/`_`/spaces and synonyms (`glow`→bloom, `grayscale`/`bw`→mono,
  `filmGrain`/`noise`→grain, `rgbSplit`→rgbShift, `toon`→cel, `oilPaint`→kuwahara, `fisheye`→lens,
  `bars`→letterbox, `negative`→invert, `strobe`→flash, `tilt-shift`, `chromaticAberration` …).
- Param keys too: `amount`/`strength`/`intensity`/`power` → the pass's main param (table: first one);
  `size`/`radius`/`pixelSize`/`thickness` → its size param; `opacity`/`alpha` → `mix`; `colour` → `color`.
  Numeric strings and booleans are coerced. Unknown names/keys warn **once** with a suggestion.
- **px** params are pixels at a **1080p reference** (scaled by `min(width, height) / 1080`), so a look
  matches between the phone preview and a 4K export.
- Colors accept any CSS color (`'#f0c'`, `'rgb(…)'`, `'hsl(…)'`, names) or `0xRRGGBB`.
- Values are clamped to the ranges below when read; your object is never rewritten.

### Passes (defaults are tuned to look good as-is)

Run order is by rank (blur-likes → stylize → color → glow → lens/retro → film → frame).
²ᴰ = also works without WebGL.

| Pass | Rank | Look | Params: default [range] meaning |
|---|---|---|---|
| `blur` | 10 | Separable gaussian blur. | radius 8 [0–120] px |
| `kuwahara` | 11 | Painterly oil-paint smoothing that keeps edges. | radius 5 [1–16] brush px |
| `watercolor` | 12 | Watercolor on textured paper. | bleed 0.5 wobbly edges + soft washes; paper 0.5 texture/granulation; edges 0.5 pigment pooling |
| `sharpen` | 13 | Unsharp mask. | amount 0.5 [0–3]; radius 1 [0.5–4] px |
| `tiltShift` | 14 | Miniature/diorama focus band. | focus 0.55 band center (0 top); band 0.12 half-height; blur 10 [0–60] px |
| `pixelate` | 20 | Chunky square pixels (top-left grid). | size 10 [1–200] px |
| `cel` | 21 | Toon shading: light bands + ink edges. | levels 4 [2–16]; edge 0.6 |
| `posterize` | 22 | Flat bands in OKLCh (keeps hues). | levels 5 [2–64] |
| `halftone` | 23 | Print dots (area-true). | size 9 [2–100] px cell; angle 45°; cmyk 1 (0 = black dots on paper) |
| `outline` | 24 | Ink lines on color edges. | thickness 1.5 [0.5–8] px; color '#111111'; threshold 0.25 (lower = more lines) |
| `dither` | 25 | Ordered Bayer 8×8 dither. | levels 4 [2–32] per channel; scale 2 [1–32] px |
| `grade` | 30 | Color grade (defaults = gentle polish). | exposure 0 stops; contrast 1.08; saturation 1.06; temperature 0 (+warm); tint 0 (+magenta); lift 0; gamma 1; gain 1; shadows/highlights '#808080' split-tone colors (gray = none); toning 0.5 |
| `hue` | 31 | Luma-preserving hue rotation. | shift 0°; speed 0 °/s (animated cycle) |
| `mono` ²ᴰ | 32 | Black & white. | amount 1 |
| `sepia` ²ᴰ | 33 | Warm antique toning. | amount 1 |
| `noir` ²ᴰ | 34 | High-contrast film-noir B&W. | contrast 1.4 [0.5–3]; grain 0.2 |
| `duotone` | 35 | Two-color gradient map. | dark '#1b1446'; light '#ffc26b' |
| `invert` ²ᴰ | 36 | Photographic negative. | amount 1 |
| `bloom` | 40 | Multi-level soft glow on highlights. | strength 0.6 [0–3]; threshold 0.7; radius 1 [0.1–2] spread |
| `lens` | 50 | Barrel/pincushion + dispersion (auto-zoom fills the frame). | distortion 0.15 [-1–1]; dispersion 0.3 |
| `chromatic` | 51 | Radial chromatic aberration. | amount 0.3 [0–3] |
| `rgbShift` | 52 | Offset red/blue channels. | amount 6 [0–200] px; angle 0° |
| `glitch` | 53 | Digital glitch episodes (12 Hz bursts). | amount 0.5 (≈1 s in 4 glitching; 1 = constant); blocks 0.5 |
| `vhs` | 54 | Worn tape: jitter, tracking band, chroma smear, noise. | wobble, noise, bleed, tracking — all 0.5 |
| `scanlines` | 55 | CRT lines (filtered: no moiré at any size). | intensity 0.3; count 270 [20–2000] lines per frame height |
| `vignette` ²ᴰ | 60 | Darkened edges. | amount 0.35; softness 0.5; color '#000000' |
| `grain` ²ᴰ | 61 | Film grain, strongest in midtones. | amount 0.06; size 1.6 [0.5–8] px; fps 24 [0–60] (0 = static) |
| `crt` | 65 | Curved tube: mask, scanlines, glow. | curvature 0.25; scanlines 0.4; mask 0.3; glow 0.35 |
| `letterbox` ²ᴰ | 70 | Cinema bars (pillars when the frame is narrower). | ratio 2.39 [0.2–5]; color '#000000'; amount 1 (tween 0→1 to slide in) |
| `flash` ²ᴰ | 71 | Strobe / light wash (screen blend). | amount 0.8; rate 1 [0–30] per s (0 = steady; bpm/60 to sync); decay 6; color '#ffffff' |

Unlisted ranges are 0–1. Heavier passes (several full-screen draws): `bloom`, `blur`, `tiltShift`,
`watercolor`, `kuwahara`, `crt`. Keep phone chains to ~4–5 passes; everything else is one draw.

## Overlays: flash / fadeTo / fadeFrom

Recorded with the clock time of the call and drawn in the overlay phase on top of FX. The picture at
time *t* depends only on *t*: seeking back replays a flash; seeking/looping before a call forgets it
(the code that made it runs again). Calls at the same instant are de-duplicated (a replayed frame is
safe), but a condition that *stays* true (`if (t > 3)`) calls every frame — trigger on the crossing
(`CV.after`, `CV.every`, or `prev < 3 && t >= 3`). A fade holds its color until `fadeFrom`. Bad colors fall back
(`flash` white, fades black); bad durations fall back to the defaults.

## Transitions

`CV.fx.transition(name, duration = 0.6, onMidpoint)`:

1. the current display (last finished frame, incl. FX and overlay drawings) is snapshotted as **from**;
2. `onMidpoint` runs — **immediately** for *start*-timed transitions, or in the update phase of the first
   frame with p ≥ 0.5 for *mid*-timed ones (the new content is drawn while the old picture still covers it);
3. each rendered frame paints `transition(p, from, to = the live frame)` over the display, p from clock time;
4. the promise resolves in the update phase when p ≥ 1 (also while fast-forwarding).
   A new transition finishes the running one first; seeking back before its start finishes it.
   With no stage yet (or duration 0) it just calls `onMidpoint` and resolves.

| Name | Switch | Picture |
|---|---|---|
| `cut` | mid | hard cut at p = 0.5 |
| `fade` / `fadeWhite` | mid | dip to black / white |
| `flash` | mid | quick white-out, longer bloom back |
| `pixelate` | mid | old picture pixelates out, new one in |
| `spin` | mid | spin + zoom with motion blur (always fills the frame) |
| `crossfade` | start | eased dissolve |
| `wipeLeft` `wipeRight` `wipeUp` `wipeDown` | start | soft-edged wipe; the name is where the edge **moves** |
| `circleIn` / `circleOut` | start | iris opening on the new / closing on the old picture |
| `zoomIn` / `zoomOut` | start | old blows through the lens / shrinks away, new settles |
| `slideLeft` / `slideRight` | start | push with motion blur; both pictures move that way |
| `glitch` | start | torn slices of both pictures, RGB split, bars |
| `dissolve` | start | organic noise dissolve (seeded, frame-stable) |
| `blinds` | start | horizontal slats opening top → bottom |

Aliases: `fadeToBlack`/`dip`→fade, `fadeToWhite`→fadeWhite, `mix`→crossfade, `wipe`→wipeLeft,
`push`/`slide`→slideLeft, `iris`/`circle`→circleIn, `zoom`→zoomIn, `rotate`→spin, `none`→cut.
Unknown names warn once and crossfade.

## CV.style

| Member | What it does |
|---|---|
| `apply(id, { fx = true, fonts = true }?)` | Sets `stage.background` (now, or when the stage is created — unless the project set its own non-black background), loads `fontFamilies` via `CV.fonts` (start waits for them, offline falls back), replaces the FX chain with `fx` (unless `fx: false`), makes `ease` the default for tweens without `ease`. Returns a copy of the style. |
| `get(id)` | Copy of a style (tweak freely). Unknown ids warn and give `auto`. |
| `list()` | All 18 ids. |
| `current` | The applied style (copy) or `undefined`. |

A style (`StyleDef`): `palette` (5–7 colors, darkest/background first), `background`, `ink` (text/lines),
`accent`, `fonts.{display, body}` (CSS stacks with offline fallbacks), `fontFamilies`, `fx`, `ease`,
`motion`, `outline` (stroke width hint, 0 = none), `music {mood, genre, bpm}`, `render3d` (hints for the
3D kit: toon, outline, flat, pixelate, bloom, materials) and `notes` (how to compose in it).

| Id | Name | FX chain | Ease · motion | Music |
|---|---|---|---|---|
| `auto` | Modern (tasteful neutral default) | vignette + grain | outCubic · smooth | uplifting/electronic 112 |
| `photoreal` | Photoreal | grade + bloom + vignette + grain | inOutCubic · slow | calm/ambient 80 |
| `cinematic` | Cinematic (teal/orange, 2.39 bars) | grade + bloom + vignette + grain + letterbox | inOutCubic · slow | epic/cinematic 90 |
| `cartoon` | Cartoon | grade + vignette | outBack · bouncy | playful/orchestral 128 |
| `anime` | Anime | grade + bloom + vignette | outQuart · snappy | uplifting/orchestral 120 |
| `3d-animated` | 3D Animated | grade + bloom + vignette | outBack · bouncy | playful/orchestral 110 |
| `claymation` | Claymation | grade + tiltShift + vignette + grain (12 fps) | inOutQuad · jittery | playful/jazz 100 |
| `pixel-art` | Pixel Art | pixelate + dither (aligned cells) | outQuad · snappy | playful/chiptune 140 |
| `low-poly` | Low Poly | grade + vignette | inOutCubic · smooth | calm/electronic 100 |
| `watercolor` | Watercolor | watercolor + grade | inOutSine · slow | calm/piano 72 |
| `comic` | Comic | grade + outline + posterize + halftone | outBack · snappy | action/rock 132 |
| `noir` | Film Noir | noir + vignette + grain | inOutSine · slow | mysterious/jazz 76 |
| `cyberpunk` | Cyberpunk | grade + bloom + chromatic + vignette + grain | outExpo · snappy | tense/synthwave 118 |
| `retro-vhs` | Retro VHS | vhs + chromatic + scanlines + grain | outQuad · jittery | dreamy/synthwave 96 |
| `minimal` | Minimal | — | outQuart · smooth | calm/piano 84 |
| `vaporwave` | Vaporwave | grade + bloom + chromatic + scanlines + grain | inOutSine · slow | dreamy/synthwave 84 |
| `storybook` | Storybook | watercolor + grade + vignette | inOutSine · smooth | dreamy/orchestral 84 |
| `sketch` | Sketch | watercolor (paper) + outline + grade | inOutQuad · jittery | calm/lofi 86 |

Aliases: `default`/`modern`→auto, `realistic`/`photo`→photoreal, `film`/`movie`/`trailer`→cinematic,
`toon`→cartoon, `manga`→anime, `pixar`/`3d`→3d-animated, `clay`/`stopmotion`→claymation,
`pixel`/`8bit`→pixel-art, `retro`/`vhs`→retro-vhs, `watercolour`/`painting`→watercolor,
`comic-book`/`popart`→comic, `film-noir`/`blackandwhite`→noir, `neon`→cyberpunk,
`synthwave`/`aesthetic`→vaporwave, `flat`/`swiss`→minimal, `fairytale`→storybook,
`pencil`/`drawing`/`doodle`→sketch, plus case/space/underscore variants.

## Recipes

**Look in, then out** — fade a whole chain in with `mix`:
```js
CV.fx.use([{ name: 'noir', mix: 0 }, { name: 'vignette', amount: 0.5, mix: 0 }]);
CV.tween(CV.fx.params('noir'), { mix: 1 }, { duration: 1.5, at: 2 });
CV.tween(CV.fx.params('vignette'), { mix: 1 }, { duration: 1.5, at: 2 });
```

**Open on black, slide the bars in:**
```js
CV.style.apply('cinematic');
CV.fx.params('letterbox').amount = 0;
CV.fx.fadeFrom('#000', 1.5);
CV.tween(CV.fx.params('letterbox'), { amount: 1 }, { duration: 1.2, ease: 'inOutCubic' });
```

**Impact frame** (hit, explosion, beat drop):
```js
function impact() {
  CV.fx.flash('#fff', 0.18);
  CV.fx.add({ name: 'glitch', amount: 1 });
  CV.fx.add({ name: 'rgbShift', amount: 18 });
  CV.after(0.35, () => { CV.fx.remove('glitch'); CV.fx.remove('rgbShift'); });
}
```

**Strobe on the beat:** `CV.fx.add({ name: 'flash', rate: bpm / 60, amount: 0.35, decay: 9 })`.

**Scene changes with transitions** (switch content in `onMidpoint`; the promise resolves at the end):
```js
let scene = 'intro';
CV.onDraw((ctx, t) => draw[scene](ctx, t));
CV.after(3, () => CV.fx.transition('circleIn', 0.8, () => { scene = 'title'; }));
CV.after(7, async () => {
  await CV.fx.transition('slideLeft', 0.6, () => { scene = 'demo'; });
  CV.fx.flash('#fff', 0.2);
});
```
Trigger once from clock callbacks (`CV.after`, `CV.every`, timeline callbacks, or `onUpdate` when your state
changes), not from `CV.start` setup — and never on every frame (it would restart each frame; this warns).

**Build on a style:**
```js
const s = CV.style.apply('cyberpunk', { fx: false });   // background, fonts, ease only
CV.fx.use([...s.fx, { name: 'crt', curvature: 0.15 }]);
CV.text.create('NIGHT CITY', { y: 300, font: s.fonts.display, color: s.accent, size: 160, effect: 'glitch' });
```

**Retro game:** `CV.stage({ smoothing: false }); CV.style.apply('pixel-art');` — pixelate and dither
cells share one grid; draw with the style palette for the cleanest result.

**Animated color:** `CV.fx.add({ name: 'hue', speed: 45 })` (degrees per second, follows the clock).

## Gotchas

- Declaring a pass (`use`/`add`) **resets its params** to defaults + the spec; set/tween params after.
  `use()` with an *identical* list is a no-op, so calling it every frame keeps tweened values.
- `params(name)` for a pass that is not in the chain warns once and shows nothing — `add` it first
  (adding resets it), then change its params.
- Passes run in rank order whatever order you list them; give `{ order: n }` to move one
  (e.g. the comic style inks with `outline` before `posterize` via `order: 21.5`).
- FX process the **stage canvas** only: other canvases must be `stage.composite()`d (3D does this),
  DOM is untouched. Overlay-phase drawings are after FX.
- A transition's `from` snapshot includes everything on the display at the call, including your own
  overlay-phase HUD. A HUD that changes during a transition should cover its previous area (opaque box)
  or be drawn in the draw phase so it transitions with the scene.
- Without WebGL (`CV.fx.supported === false`) only ²ᴰ passes render; others are skipped with one warning.
  Check `CV.fx.available` if a look depends on a specific pass.
- Everything is deterministic: grain, glitch, vhs and dissolve noise are seeded from clock time — the
  export matches the preview. Never drive params from `Math.random()`/`Date.now()`.
- `fadeTo` holds its color; nothing shows through until `fadeFrom`. Light flashes are additive (screen),
  so a colored flash tints highlights; a dark flash (`'#000'`, `'#200'`) covers the frame like a blink.
- Big blur/bloom radii and `kuwahara` radius ≥ 10 are the expensive settings on phones; prefer
  `mix` < 1 over huge radii.
- WebGL context loss (phones under memory pressure) is handled: frames pass through unprocessed until
  the context is restored, then the chain resumes.

## For module authors (kernel services)

- `k.services.transition(ctx, name, p, from, to, w, h)` — pure painter (same inputs → same picture):
  paints progress `p` of a transition between two buffer-sized images onto `ctx` (identity transform,
  buffer px). Used by `CV.scenes` and the movie composer to render transitions frame-exactly.
- `k.services.resolveTransition(name) → TransitionName | undefined` — forgiving name lookup (case,
  spaces, dashes, aliases like `push`, `iris`, `dip`); `CV.scenes` uses it for unknown names.
- `k.services.styles.get(id)` / `.current()` — style registry; core tweens default to `current()?.ease`.
- `k.uses.fx` = pass names in the chain; `k.uses.style` = applied style id.
