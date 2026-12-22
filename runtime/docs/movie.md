# CV.movie & CV.character — narrated videos, stories and trailers from one spec

`CV.movie(spec)` turns a list of scenes into a finished film: backgrounds, characters with lip
sync, titles, charts, particles, voice-over with burned-in captions, music, ambience, sfx, a
moving camera and transitions. Scene lengths come from the voice lines, the clock duration is set
for you, and every frame is a pure function of clock time (pause, seek, loop and frame-exact
export all match the preview). Mistakes never throw: each distinct problem warns once
(`[CV] CV.movie: …`) and a sensible default is used. Positions are **design units** (1920×1080
landscape, 1080×1920 portrait — read `CV.stage().width/height`), or `'25%'`, or a named anchor.

```js
CV.stage({ aspect: '16:9' });
CV.movie({
  style: 'cartoon',                                   // CV.style preset: palette, fonts, fx, music mood
  music: { mood: 'playful' },
  scenes: [
    { background: { sky: 'day', ground: 'grass' },
      voice: [{ text: 'This is Max. Max loves the park.', speaker: 'max' }],
      elements: [
        { type: 'title', text: 'A Day Out', layout: 'upper', out: 2.5 },
        { id: 'max', type: 'character', character: { species: 'dog', name: 'Max' }, x: 700, action: 'wave' },
        { type: 'particles', preset: 'leaves' },
      ] },
    { background: { gradient: ['#1d2b64', '#f8cdda'] }, transition: 'wipeLeft',
      voice: ['He walks four miles a day.'],
      elements: [{ type: 'counter', to: 4, suffix: ' miles' }] },
  ],
});
```

## Timing model (read this first)

- Scene length = its voice lines + 0.8 s (min **3 s**); an explicit `duration` wins (warns if voice is cut).
  Element timings (`in`/`out`/`animate`/`walkTo`) also stretch an untimed scene (capped at 60 s).
- Voice lines without `at` start at 0.4 s and follow each other with 0.25 s gaps. Line length =
  the voice asset's real length, or an estimate from the text (≈ 2.6 words/s) for device speech.
- All element/voice/sfx times (`in`, `out`, `at`) are **seconds from the scene start**.
- Transitions are centred on the boundary (half in each scene) — they never add length. The first
  scene fades in from black only if it has its own `transition`.
- The movie sets `CV.duration(total)`; when `CV.movie` is called after start-up, scenes begin at the
  current clock time. Calling `CV.movie` again replaces the previous movie (warns).

## CV.movie(spec) → Movie

| Field | Default / notes |
|---|---|
| `scenes: Scene[]` | required. Non-objects are skipped. |
| `title` | used for a title card if no scene is valid; seeds variety. |
| `style` | a CV.style id (`cartoon`, `cinematic`, `minimal`, …). Applies palette, fonts, fx chain, music mood. |
| `transition` | default between scenes: `{type:'crossfade', duration:0.6}`; string form `'fade'` ok. |
| `music` | `{mood, genre, bpm, volume, intensity}` (procedural, fits the whole film, ends on the last frame) · `'happy'` (mood) · `'song.mp3'` / `{asset, volume=0.8, loop=true}` · `true` = style default · omit = none. |
| `ambience` | default bed for every scene: `rain storm wind ocean forest night city fire space cave underwater crowd cafe river birds room-tone`. |
| `captions` | `true` (default) burns in voice lines; `false` off; or a CaptionStyle `{position:'bottom'\|'top'\|'center', box, boxColor, karaoke, highlightColor, margin, size, color}`. |

### Scene

| Field | Notes |
|---|---|
| `id` | name for `movie.on('scene')`, warnings, `movie.get()`. Default `scene1…`. |
| `duration` | seconds; omit to time from voice/elements. |
| `background` | see Backgrounds. Omit → the style's background colour. |
| `transition` | INTO this scene: `'circleIn'` or `{type, duration}`; clamped to half the shorter neighbour. |
| `voice` | `['Line', {text, speaker, at, asset, voice, rate, bubble}]`. `speaker` = a character element `id` in this scene (lip sync + talk gestures). `asset` = generated speech (exports with the video). `bubble:true` adds a speech bubble. |
| `elements` | see Elements. |
| `sfx` | `[{name:'whoosh', at:0.2, volume:1}]` or `'pop'`. Names: whoosh swoosh swish impact hit punch explosion boom laser zap coin pickup powerup jump land step click pop bubble blip select error success fail riser drop thunder glass bell chime magic sparkle heartbeat alarm engine door typing camera notification sword shield hurt death levelup countdown drumroll cymbal splash wind-gust tick gong — or an audio asset name. |
| `ambience` | overrides the movie bed; `'none'` silences it. Consecutive scenes with the same bed share one continuous loop. |
| `camera` | `{from:{x,y,zoom,rotation}, to:{…}, ease:'inOutSine', shake:0}` — x/y pan the view (design units), zoom about the centre, rotation in radians. Omit → slow seeded push-in (4.5 %) that feels filmed; `false` → locked. |
| `fx` | CV.fx passes for this scene only, e.g. `['bloom', {name:'vignette', amount:0.6}]`; reverted after. |
| `onDraw(ctx, t, sceneTime)` | custom drawing every frame, after background + ground, before elements, inside the world camera. |
| `onEnter()` | called once each time the scene becomes current (for 3D or extra setup). |

### Backgrounds

| Spec | Result |
|---|---|
| `'#123'` / `'navy'` | flat colour (with a soft tonal vignette). |
| `{gradient:['#000','#335'], angle}` | linear gradient; angle radians (degrees > 2π are converted). Array `['#a','#b']` also works. |
| `{image:'bg.jpg', kenBurns:{from:{scale:1,x,y}, to:{scale:1.12,x,y}}}` | cover-fit photo with a slow push-in; `kenBurns:false` = still. |
| `{video:'clip.mp4', loop:true, volume:0}` | cover-fit video, frame-synced (also when exporting). |
| `{sky:'day'\|'dawn'\|'sunset'\|'night'\|'space'\|'storm'\|'underwater'}` | animated painted sky (sun/moon, clouds, stars, lightning, light rays). Aliases: sunrise, dusk, evening, stars, galaxy, ocean. |
| `{pattern:'dots'\|'grid'\|'stripes'\|'noise'\|'waves', colors:[bg, ink]}` | slowly drifting motion-graphics pattern. |
| `…, ground: 'grass'` | adds rolling hills + a ground band at the characters' feet. Presets: grass sand snow dirt stone road street moon mars lava (or any colour, or `true` = match the sky). |
| `'none'` / `false` | transparent: whatever is drawn below shows (e.g. a 3D scene). |

Photo/video backgrounds are "busy": text gets soft shadows and charts sit on dark cards automatically;
skies and patterns give text a lighter shadow.

### Elements — common fields

| Field | Notes |
|---|---|
| `type` | text title lowerThird counter image video shape character particles bars custom (aliases: heading, chart, stat, photo, emitter…; missing type is guessed from fields). |
| `id` | needed for `speaker`, `movie.get(id)`. Characters default to `character.name`. |
| `x`, `y` | design units, `'30%'`, or `'left'\|'center'\|'right'` / `'top'\|'middle'\|'bottom'\|'floor'`. Defaults: centred; characters stand on the floor, which is just above the captions — use `y:'floor'` for whatever stands beside them. |
| `scale`, `rotation` (rad), `alpha` | base values (animatable). |
| `in`, `out` | appear / leave (scene seconds). No `in` → staggered auto entrance (0.2 s, +0.15 s each) for content; scenery (characters, particles, custom, full-width images/shapes) is there from the start. |
| `enter`, `exit` | `'fade'\|'rise'\|'pop'\|'zoom'\|'none'` over the type default (text animates via `style.effect` instead). |
| `z`, `layer` | order within a layer; layers `background` (parallax 0.5) · `world` (camera) · `fx` · `ui` (no camera). Defaults: text/title/counter/lowerThird → ui, particles → fx, rest → world. |
| `animate` | keyframes: `[{at:1, duration:0.8, to:{x:1200, scale:1.2}, ease:'outBack'}]` or flat `[{at:2, x:'70%', action:'jump'}]`. Each key tweens from the value before it; colours blend. |

### Element types

| Type | Fields (defaults) |
|---|---|
| `text` | `text`, `style:{font, size=58, weight, color, align, effect='slideUp', by, stagger, idle, shadow, glow, stroke, maxWidth, lineHeight, letterSpacing, uppercase}`. Style keys may also be written on the element (`size`, `color`, `fontSize`…). Uses CV.text (all 20 effects) when gfx is loaded. `x:'left'` = left-aligned at the safe margin. |
| `title` | `text`, `subtitle`, `layout:'center'\|'upper'\|'lower'\|'left'`, `accent`, `style`, `subtitleStyle`. Big display type (≤ 8 chars get bigger), accent rule, subtitle follows. `lower` gets a scrim on busy backgrounds. |
| `lowerThird` | `name`, `role`, `accent`, `panel`, `color`. Accent bar draws on, panel wipes, text slides; sits above captions. |
| `counter` | `to` (required), `from=0`, `duration=1.8`, `ease='outExpo'`, `prefix`, `suffix`, `decimals` (auto), `separator=','`, `style`. Digits don't jitter while counting. |
| `image` | `asset`, `w`, `h` (one given → aspect kept; none → fits 60 %), `fit:'cover'\|'contain'\|'fill'`, `radius`. Settles in with a slight zoom. |
| `video` | as image + `loop=true`, `volume=0`; frame-synced. |
| `shape` | `shape:'rect'\|'roundRect'\|'circle'\|'ellipse'\|'star'\|'ngon'\|'line'\|'polygon'\|'path'` (or `type:'circle'`), `w h r rx ry points inner sides x2 y2 vertices d`, `fill`, `stroke`, `lineWidth`, `style` (ShapeStyle). Palette colour if unstyled; pops in. Animate `w`/`h`. |
| `character` | `character:{…spec}`, `action`, `expression`, `facing:'left'\|'right'` (default: towards the centre), `scale`, `walkTo:[{x, y, at, run, speed}]`. Animate `action`, `expression`, `facing`, `x`. |
| `particles` | `preset` (fire smoke sparks rain snow confetti magic dust explosion bubbles stars fireflies leaves embers steam hearts coins warp petals glitter debris splash trail), `options` or flat `rate burst max life speed angle spread gravity size colors area…`. No x/y → ambient presets fill the screen; `in`/`out` start/stop emission (live particles fade out). Needs the gfx module. |
| `bars` | `data:[{label, value, color}]` (or `[['A', 3]]`, `[3, 5]`, `{A: 3}`, `labels`+`values`), `title`, `highlight` (label or index — others dim), `prefix`, `suffix`/`unit`, `decimals`, `horizontal` (auto for > 7 bars or long labels), `colors`, `card`, `w`, `h`. Bars grow in sequence, values count up, nice gridlines. |
| `custom` | `draw(ctx, t, sceneTime)` — local space, origin at the element's x/y (default `0, 0`: stage coordinates), alpha/entrance/animate applied. |

### Characters in scenes

```js
{ id: 'mia', type: 'character', character: { species: 'human', hair: { style: 'ponytail', color: '#3b2416' },
    outfit: { top: '#e85d75', accessory: 'glasses' } },
  x: 300, action: 'idle', expression: 'happy',
  walkTo: [{ x: 900, at: 1 }, { x: 1500, run: true }],        // walks at 1 s, then runs on arrival
  animate: [{ at: 4, action: 'cheer' }, { at: 5.5, expression: 'surprised' }, { at: 6, facing: 'left' }] }
```

- Walk speed comes from body height (0.78 heights/s; run 2.0); feet never slide, facing follows
  the direction, and the character blends back to its action on arrival. A `walkTo` entry without
  `at` starts when the previous one arrives; one with `at` starts then (interrupting).
- Voice lines with `speaker:'mia'` lip-sync (from the real audio level when available) and add talk
  gestures while she is idle. Characters blink on their own (seeded).
- Several scenes can reuse the same `id`/spec: each scene builds its own instance.

## Movie object

| Member | Notes |
|---|---|
| `duration` | total length in seconds. |
| `scenes` | `[{id, start, end}]` in clock seconds. |
| `sceneIndex` | scene at the current time (switches at the middle of a transition). |
| `on('scene', (index, id) => …)` → off | fires when the current scene changes (also after seeks). |
| `get(id)` | the live Character2D / text / particle node behind an element id (first scene that has it). |
| `destroy()` | removes the movie, its sound and scene fx. |

## CV.character(spec, opts) → Character2D (outside movies)

A display-list node (world layer by default) for games, custom scenes or CV.scenes.
`opts: {x=W/2, y=0.88 H (feet), scale, z, layer}`.

| Spec field | Values (default) |
|---|---|
| `style` | `cartoon` (default; style preset may choose) · `chibi` · `flat` · `stick` · `blob` · `robot` |
| `species` | `human` · `cat` · `dog` · `bear` · `rabbit` · `fox` · `robot` · `monster` · `alien` · `bird` (aliases: person, girl, kitten, puppy, bunny, panda, owl, wolf…) |
| `skin` | colour (fur for animals); seeded natural palette if omitted |
| `hair` | `{style: short long bun spiky bald curly ponytail afro mohawk, color}` — `hair:'long'` / `hairColor` also work |
| `outfit` | `{top, bottom, shoes, accessory: none hat cap glasses scarf crown cape headphones bow}` — flat `shirt`, `pants`, `dress`, `accessory`, `hat:true` also work |
| `eyes`, `outline:{color, width}`, `height` (360), `seed`, `name` | same `name`/`seed` → same look; unspecified parts vary by seed |

| Member | Notes |
|---|---|
| `action` | `idle walk run jump wave talk dance sit cheer sad think point fall` (blends ~0.25 s; jump repeats 1.3 s hops; fall ends lying down). |
| `expression` | `neutral happy sad angry surprised wink love scared sleepy` (unset = follows the action). |
| `facing` | `1` right, `-1` left. |
| `say(text, {asset, voice, bubble=true, at})` → VoiceLine | speaks with lip sync; bubble on by default (captions instead when `bubble:false`). |
| `moveTo(x, y?, {run, speed})` → Promise | walks/runs there, resolves on arrival. |
| `lookAt(x, y)` | turns head/eyes (and facing) toward a point. |
| `mouth` | 0–1, set to drive the mouth yourself. |

## Recipes

**Explainer (title → narrated points → chart → call to action)**
```js
CV.movie({ style: 'minimal', music: { mood: 'uplifting', genre: 'electronic' }, transition: { type: 'slideLeft', duration: 0.7 },
  scenes: [
    { background: { gradient: ['#141e30', '#243b55'] }, voice: ['Meet Orbit, the calmer calendar.'],
      elements: [{ type: 'title', text: 'Orbit', subtitle: 'Your week, untangled' }] },
    { background: { pattern: 'dots' }, voice: ['Teams lose six hours a week to scheduling.'],
      elements: [{ type: 'bars', title: 'Hours lost per week', data: [['Email', 6], ['Chat', 4], ['Orbit', 1]], highlight: 'Orbit', suffix: ' h' }] },
    { background: '#0f172a', voice: ['Try it free today.'], sfx: [{ name: 'success', at: 0.5 }],
      elements: [{ type: 'title', text: 'orbit.app', layout: 'center' }, { type: 'particles', preset: 'confetti' }] },
  ] });
```

**Two characters talking** — give each an `id`, use it as `speaker`; react with timed animate keys.
```js
{ background: { sky: 'sunset', ground: 'grass' }, ambience: 'birds',
  voice: [{ text: 'Did you see that?', speaker: 'zoe' }, { text: 'A shooting star!', speaker: 'kit' }],
  elements: [
    { id: 'zoe', type: 'character', character: { species: 'human', hair: { style: 'curly' } }, x: '32%', action: 'point' },
    { id: 'kit', type: 'character', character: { species: 'cat', style: 'chibi' }, x: '68%',
      animate: [{ at: 1.8, action: 'jump', expression: 'surprised' }] } ] }
```

**Trailer** — cinematic style (letterbox, film grade), hard cuts with flashes, hits on the beat.
```js
CV.movie({ style: 'cinematic', music: { mood: 'epic', genre: 'trailer' }, captions: false,
  transition: { type: 'flash', duration: 0.4 },
  scenes: [
    { background: { sky: 'storm', ground: 'stone' }, camera: { from: { zoom: 1 }, to: { zoom: 1.15 }, shake: 6 },
      sfx: ['thunder'], elements: [{ type: 'text', text: 'THIS WINTER', style: { effect: 'blurIn', letterSpacing: 30 } }] },
    { background: '#000', duration: 3, fx: ['bloom'], sfx: [{ name: 'impact', at: 0.1 }, { name: 'boom', at: 0.1 }],
      elements: [{ type: 'title', text: 'ECLIPSE', style: { size: 220, effect: 'scaleIn' } }] },
  ] });
```

**Vertical (9:16) social clip** — use `%` / anchors so it works at any aspect.
```js
CV.stage({ aspect: '9:16' });
CV.movie({ scenes: [{ background: { sky: 'day', ground: true }, voice: ['Three tips for better sleep.'],
  elements: [{ type: 'title', text: '3 sleep tips', layout: 'upper' },
             { type: 'character', character: { species: 'bear' }, x: '50%', expression: 'sleepy' }] }] });
```

**Generated assets** — voice and music assets keep exports identical to the preview.
```js
voice: [{ text: 'Welcome back.', asset: 'vo-01.mp3', speaker: 'host' }],   // scene length follows the file
music: { asset: 'theme.mp3', volume: 0.6 },
```

**Custom drawing inside a scene**
```js
{ background: '#0b1020', onDraw(ctx, t, st) {                        // world space, under elements
    CV.draw.circle(960, 540, 120 + 30 * Math.sin(st * 2), { fill: '#7dd3fc', glow: { color: '#38bdf8', blur: 40 } });
  },
  elements: [{ type: 'custom', x: 960, y: 900, draw(ctx, t, st) { ctx.fillStyle = '#fff'; ctx.fillRect(-200 * Math.min(1, st / 2), -4, 400 * Math.min(1, st / 2), 8); } }] }
```

**Standalone character in your own animation**
```js
const bob = CV.character({ species: 'robot', style: 'robot' }, { x: 300 });
CV.after(1, () => bob.moveTo(1500, undefined, { run: true }).then(() => { bob.action = 'cheer'; bob.say('Made it!'); }));
```

## Gotchas

- Times are scene-relative seconds; an element whose `in` is past the scene end never shows (warns).
- Omit `duration` on narrated scenes — the voice decides. A shorter `duration` cuts the voice and its caption off when the scene ends.
- Device speech (voice lines without `asset`) is preview-only and silent in exports; generate voice assets for the final video. Captions and lip sync work either way.
- `speaker` must be an element `id` in the same scene (characters default their id to `character.name`).
- Positions are for the current stage size. Fixed numbers like `x: 1500` fall off a portrait stage — prefer `'75%'` / anchors, or read `CV.stage().width`.
- Characters stand on `y` (their feet). The default floor is clear of the captions: about 0.78 H with talking characters (0.9 H without captions), 0.7 H portrait; inside the bars in letterboxed styles. Give scenery `y:'floor'` instead of a number so it stands on the same ground.
- Lower titles, lower thirds and charts move up automatically when captions are on — don't place your own text in the bottom 20 %.
- `onDraw`/`custom` code must be pure functions of `t`/`sceneTime` (no `Math.random()`, no accumulated state) or seeking and export will differ. Errors are reported once and that drawing is skipped.
- Scene `fx` replaces the whole chain for that scene (the style's own passes come back afterwards) — include `'letterbox'` again if a cinematic scene sets its own fx.
- Music ducks automatically under voice lines (in exports only under voice assets: device speech isn't in the file, so the mix stays full there). One `music` per movie (it is composed to the film's length).
- Particles need the gfx module; without it particle elements are skipped (warns once).
- `background:'none'` shows whatever is drawn below the movie (a `CV.three` world, your own `CV.onDraw(fn, -2000)`);
  that layer keeps rendering under opaque scenes too, so stop/hide it from a later scene's `onEnter`.
- `CV.movie` must be called at top level (during setup) for frame-exact exports; calling it later works in preview but starts the film at that moment.
