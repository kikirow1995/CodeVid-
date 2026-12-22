# CV.three — 3D kit reference (codevid-3d.js)

`CV.three.world()` gives you a ready-lit three.js scene (r187) that renders into the CodeVid stage:
captions, 2D drawings, `CV.fx` and recording all include it. Everything animates from the **CV clock**
(never `THREE.Clock`), and all randomness is seeded, so the same piece renders the same frames in the
preview, headless checks and frame-exact exports. `window.THREE` is the full three.js namespace plus the
bundled addons (`OrbitControls`, `GLTFLoader`, `EffectComposer`, `RenderPass`, `UnrealBloomPass`,
`OutputPass`, `TextGeometry`, `FontLoader`, `RoundedBoxGeometry`, `RoomEnvironment`).

```js
const world = CV.three.world({ camera: { position: [0, 2, 8], lookAt: [0, 1, 0] }, lights: 'studio' });
world.ground();
const box = world.box({ material: 'plastic', color: '#ff5a36', position: [0, 0.5, 0] });
world.onFrame((dt, t) => { box.rotation.y = t; });
world.cameraMove.orbit([0, 0.5, 0], { radius: 6, height: 2, speed: 0.3 });
```

## Frame pipeline

update phase (after `CV.onUpdate` user code): time uniforms → characters, mixers, weather → `cameraMove`
→ your `world.onFrame` callbacks → interactive `controls` → lights/sky/fog. draw phase (render frames only):
environment map, shadow fit, render (or post chain) → the stage composites the 3D canvas at `world.order`
(default `-1000` = under 2D world drawings; `CV.onDraw` drawings at the default order land on top).
Change scene state in `onFrame`/`CV.onUpdate`, not in `CV.onDraw` (draw is skipped while fast-forwarding).

## CV.three

| Member | |
|---|---|
| `THREE` | Same namespace as `window.THREE`. |
| `world(opts?)` | Create a world (one WebGL renderer each — reuse one world; >2 warns). |

## world(opts) — WorldOptions (all optional)

| Option | Default | Notes |
|---|---|---|
| `camera` | `{ fov: 50, position: [0, 2.2, 8], lookAt: [0, 1, 0], near: 0.1, far: 2000, fit: 'auto' }` | Perspective camera. `fit`: on portrait stages `'auto'` widens the view (via `camera.zoom`) until the horizontal field equals `fov`, so scenes framed for 16:9 stay framed in 9:16; `'vertical'` = plain three.js (sides cropped). |
| `lights` | `'studio'` | One of the 10 presets below (synonyms like `'day'`, `'dusk'`, `'cloudy'` map to them), or `false` (no kit lights; add your own). |
| `background` | sky dome of the look | CSS color, or `'transparent'` (see the 2D stage underneath). |
| `fog` | auto for terrain/sky/day-night | `{ color?, density? }` → exp2; `{ color?, near, far }` → linear. |
| `shadows` | `true` | Soft PCF sun shadows; camera fitted to what you look at. |
| `toneMapping` | `'aces'` | `'aces' \| 'agx' \| 'neutral' \| 'none'`. |
| `exposure` | `1` | Multiplies the look's exposure. |
| `antialias` | `true` | MSAA (×4 desktop, ×2 phones) also inside the post chain. |
| `post` | `[]` | `'bloom' \| 'outline' \| 'pixelate' \| 'dof' \| 'fxaa' \| 'ssao'` (fixed order, see Post). |
| `bloom` | — | `{ strength=0.7, radius=0.45, threshold=auto }`; giving it enables bloom. |
| `style` | — | A `CV.style` id or `'auto'` (current style): uses its `render3d` hints (toon, outline, pixelate, bloom, flat). |
| `controls` | `'none'` | `'orbit' \| 'fly' \| 'firstPerson'` — interactive mode only (ignored in headless/record). |
| `order` | `-1000` | Stage composite order (`ORDER.composite`). |
| `resolution` | `1` | Render scale 0.25–1 of the stage buffer (the live preview goes down to 0.55 by itself where drawing the 3D makes it slow; exports never do). |

## World members

| Member | What it does |
|---|---|
| `THREE, scene, camera, renderer, canvas` | Raw three.js objects (`renderer` is `null` without WebGL: the world then shows the look's sky gradient and every call stays safe). |
| `add(obj)` / `remove(obj)` | Add/remove an Object3D or character; `remove` disposes geometries, materials and textures (shared kit textures are kept). |
| `onFrame(fn(dt, t))` → off | Per-frame callback (update phase, runs during fast-forward too). Errors are reported once. |
| `lights(preset)` | Switch lighting look: `studio, sunset, night, noon, overcast, neon, moody, space, underwater, golden` (also accepts `day/sunny→noon, dusk/evening→sunset, dawn/sunrise→golden, cloudy/rain→overcast, storm/dark→moody, midnight→night, cyberpunk/city→neon`). |
| `sky({ preset='day', sunElevation, sunAzimuth, stars, clouds })` | Sky dome + matching lights + environment. Presets `day, sunset, dawn, night, space, overcast, storm` (synonyms: `noon/clear→day, golden/dusk→sunset, sunrise→dawn, cloudy→overcast, rain→storm`). Angles in degrees; azimuth 0 = sun behind the default camera (+Z), 90 = +X. |
| `dayNight({ cycle=24, start=0.3 })` | Animated sun/moon, sky, light, fog and env map. `cycle` s per day, `start` 0–1 (0.25 sunrise, 0.5 noon, 0.75 sunset). |
| `weather(kind)` | `clear, rain, snow, fog, storm` — blends over 2.5 s; rain/snow follow the camera; storm = heavy rain, gusts, lightning (first strike ~2 s after it rolls in). |
| `ground({ size, color, material='matte', grid=false })` | Floor disc fading at its rim (seamless studio floor; 60 indoor / 400 outdoor). |
| `terrain({ biome='grassland', size=200, segments, height, seed, water })` → Terrain | Seeded fbm terrain with vertex colours by height/slope. Biomes `grassland(14), desert(10), snow(42), alien(20), volcanic(38), islands(16, water), canyon(30)` (default heights). `segments` 176 desktop / 128 phone. |
| `water({ size, level, color, waves=1 })` | Animated procedural water (normals, fresnel, sun glint, shoreline foam when on a terrain). Auto with `terrain({ water: true })`. |
| `trees({ kind, count=90/60, area, seed, on, clear })` | Instanced low-poly `pine, oak, palm, birch, cactus, alien, sakura`; default kind from the biome; placed on the terrain (`on` or the last one), avoiding water and steep slopes. `clear`: free radius around the origin (default 5 when area > 30). |
| `rocks({ count=40, area, seed, on, clear })` | Instanced jittered rocks coloured per biome. |
| `grass({ count=9000/5000, area=26, color, on, height=0.45 })` | Instanced blades in one draw call with a wind shader; `height`: mean blade height (0.2 = lawn). |
| `clouds({ count=14, height=45, area=320 })` | Low-poly cloud clusters drifting with the clock, lit by the sun. |
| `stars({ count=2500, radius=400 })` | Twinkling star points at infinity (night skies already have stars). |
| `city({ blocks=6/5, seed, night=false, neon=night })` | Street grid (intersection at the origin, streets every 36 m, 10 m wide), 3 facade styles, lamps, moving traffic, rooftop clutter; `night` lights windows, picks the night look and enables bloom; `neon` adds signs, edge strips and coloured light spill. |
| `material(preset, opts)` | New material from 18 presets (below). |
| `box/sphere/cylinder/plane(opts)` | Quick primitives, auto-added, shadows on (see Primitives). |
| `text3d(text, { size=1, depth=size/4, position, material, color='#fff' })` | Extruded, bevelled, centred text in the bundled Inter Display Bold (works offline; Latin + common symbols; other characters → `?` with one warning). |
| `character(spec)` → Character | Articulated low-poly person (see Characters). |
| `particles(preset, opts)` | GPU point particles (see Particles). |
| `cameraMove` | Clock-driven camera moves (see Camera). |
| `loadModel(asset)` → Promise<Object3D> | glTF/GLB project asset (see Models). |
| `pick(clientX, clientY)` → hits[] | Raycast from a pointer event's client coordinates; three.js intersections (`.object`, `.point`, `.distance`), nearest first; kit internals and particles excluded. |
| `order` | Composite order. |
| `dispose()` | Free the renderer and stop drawing. |

Terrain object: `mesh`, `size`, `heightAt(x, z)` (bilinear, exact on the mesh), `slopeAt(x, z)`
(0 flat … 1 vertical), `waterLevel` (or `null`), `biome`, `minHeight`, `maxHeight`.
Characters, trees, grass, rocks and particles follow it. The camera stays at least 1.2 above it: in every
`cameraMove`, and where the terrain appears around it; a `camera.position` you set yourself later is kept.

## Lights, sky and environment

Each light preset is a full "look": sun (shadow-casting directional), fill and rim lights, hemisphere,
environment map (studio softboxes, neon room or the live sky via PMREM), sky colours, exposure and fog.
`sky()` and `dayNight()` pick the matching look; an explicit `lights()` keeps your preset. Weather layers
gloom, fog, cloud cover and lightning on top of any look.

## Materials — `world.material(preset, { color, emissive, emissiveIntensity, roughness, metalness, opacity })`

`toon` (3-band ramp) · `clay` (soft bumpy matte) · `plastic` (clearcoat) · `metal` (brushed, rough 0.3) ·
`chrome` (mirror) · `gold` · `glass` (physical transmission, IOR 1.5) · `emissive` (glows, blooms) ·
`neon` (unlit HDR tube colour; ×4, set `emissiveIntensity`) · `matte` · `wood` (procedural grain) ·
`stone` (procedural, bump) · `water` (animated normals + transmission) · `hologram` (scanlines, fresnel,
flicker; additive) · `ice` · `lava` (animated emissive cracks) · `fabric` (sheen + weave) · `rubber`.
Each call returns a **new** material (procedural textures are shared and cached). `opacity < 1` makes it
transparent. Style hints: `flat` → flat shading, `toon` → presets become toon-shaded.
`glass`, `ice` and `water` refract only **opaque** things behind them (the sky, the ground, solid
meshes) — transparent objects and particles don't show through. Chrome and gold mirror the environment:
under `lights: 'studio'` flat faces (3D titles) catch the big front softbox.

## Primitives

`box({ size=[1,1,1], position, material, color })` (slightly rounded edges) ·
`sphere({ radius=0.5, segments=48, … })` · `cylinder({ radius=0.5, height=1, … })` ·
`plane({ size=[1,1], rotation=[x,y,z] radians, … })` (double-sided). Default material: `plastic`
(or `toon` with a toon style). All return `THREE.Mesh`, already in the scene (re-parent freely —
shadow defaults are applied to meshes inside groups too; opt out with `mesh.userData.cvNoShadow = true`).

## Characters — `world.character(spec)`

Spec: `style='lowpoly' | 'toon' | 'robot'`, `skin, top, bottom, hair` (colors; unset = seeded palette),
`scale=1`, `name` (lip sync voice: `talk` follows `CV.audio` voice level for this speaker when
available), `hairStyle` 0–3, `position=[x,y,z]`, `ground=true` (snap to terrain).
Heights at scale 1: lowpoly ≈ 1.8 m, toon ≈ 1.5 m (big head), robot ≈ 1.85 m. Feet at y = 0 of `object`.

| Member | What it does |
|---|---|
| `object` | Root `THREE.Group` (move/rotate it freely; rotation.y = heading, +Z forward). |
| `play(action, { speed=1, duration, seat })` | `idle, walk, run, wave, jump, dance, sit, talk`. Crossfades. `jump` is one-shot (1.05 s); `duration` returns to idle after N s; `seat` sits on a seat of that height (m), else on the ground. Same action again = no restart. |
| `moveTo([x,y,z], { speed, run })` → Promise | Turns, walks (or runs) with ease-in/out, feet synced to the distance (no sliding), follows the terrain, resolves on arrival (or when superseded). Default speed: walk 1.4 / run 3.6 m/s (toon 1.0 / 2.6). |
| `lookAt(target)` | Head (and a little spine) tracks a point, object or other character's eyes; `null` releases. Targets behind the shoulder turn the body when standing. |
| `mouth` | 0–1 mouth open for manual lip sync; the larger of this, the talk animation and the voice level wins. |
| `setColors({ skin, top, bottom, hair })` | Recolour (no rebuild). |
| `face(target)`, `stop()`, `action`, `moving`, `eyeHeight` | Turn the body toward a point · stop walking · current action · walking? · eye height (m). |

Animation is procedural and evaluated from clock time (no skinning): idle breathing/weight shift, walk/run
cycles with arm swing and leg IK, waving, talking (mouth + gestures), jump (crouch/air/land), 3 dance
routines at 120 bpm, sitting. Eyes blink on a seeded schedule.

## Particles — `world.particles(preset, opts)`

Presets: `snow, rain, fireflies, sparks, dust, stars, embers, bubbles, leaves`. Options: `count` (preset
default, lower on phones), `area` (box width), `color` (tints the preset palette), `height`,
`size` (world units), `speed=1`, `position=[x,y,z]` (local presets; default origin on the terrain),
`opacity=1`. `snow/rain/dust/leaves` are **ambient**: they wrap around the camera so you never fly out of
them. Stateless GPU motion (pure function of time + wind), soft round sprites (streaks for rain, tumbling
leaves, ringed bubbles, star rays), fog-aware, lit by the scene's light level. Returns a `THREE.Points`.

## Camera — `world.cameraMove`

Moves are pure functions of clock time from their start (`at`, default now), so seeking/replays are
exact. The latest-started active move drives the camera; finished moves release it at their end pose.

| Move | |
|---|---|
| `orbit(target, { radius, height, speed=0.25 rad/s, start })` → off | Continuous; radius/height/angle default to the current camera. |
| `dolly(from, to, { duration=3, at, ease='inOutSine', lookAt })` → Promise | Straight move; without `lookAt` keeps its heading. |
| `flyThrough(points, { duration, at, lookAt, ease, loop })` → Promise | Centripetal Catmull-Rom path, looks ahead along it (horizon kept steady) or at `lookAt`. Duration default = length / 6 m/s. `loop` = closed, continuous. |
| `follow(object, { offset=[0,3,8], lerp=0.1, lookAhead=0 })` → off | Smoothly trails an object/character. |
| `crane({ target, fromHeight, toHeight, radius, duration=4, at })` → Promise | Rise around a target (heights relative to it) with a slow 20° swing. |
| `shake(intensity=0.5, duration=0.5)` | Additive camera shake (render only; does not disturb moves). |
| `lookAt(target, duration=0)` | Re-aim (blend over `duration`), overriding the current move's aim. |

Ease names: any `CV.ease` name. In interactive mode, touching the controls stops scripted moves.

## Controls (interactive only)

`orbit`: drag rotate · right-drag/two-finger pan · wheel/pinch zoom · damping. `fly`: drag look ·
WASD/arrows move · E/Space up · Q/C down · Shift fast · two-finger drag pans (touch). `firstPerson`: like
fly at eye height on the ground; left half of a touch screen = move stick, right half = look.
Typing in inputs is ignored.

## Post — `post: [...]` (render → outline → ssao → bloom → dof → output → fxaa)

`bloom`: UnrealBloom with a **soft-knee** threshold that follows the lighting (dark looks glow from ~0.8;
daylight/studio only bloom speculars, the sun and HDR emissives; each pixel's input is capped so a tiny
chrome glint can't flare over the subject); set `bloom.threshold` to fix it.
`outline`: ink lines from depth edges (toon look; ink is at most 30% of the pixel's brightness, so lines read on dark ground too; keeps MSAA). `pixelate`: retro pixel render with edge highlights
(pixel size from the style, default 4; replaces outline). `dof`: Bokeh focused on the camera's look target.
`fxaa`: cheap AA (use with pixelate off). `ssao`: GTAO ambient occlusion — **heavy on phones** (warns).
`CV.fx` passes still apply to the whole stage afterwards.

## Models — `world.loadModel(assetName)`

Loads a project asset (`.glb`, or `.gltf` with its buffers/textures as other assets) with GLTFLoader
(+ meshopt). Missing asset → warning + an empty placeholder group (the promise still resolves). The model
is added to the scene, shadows on, and its first animation clip plays. Holds the start (`CV.start`) until
loaded. Extras on the returned group: `clips` (`THREE.AnimationClip[]`), `play(name?, { loop=true, fade=0.3, speed=1 })`
(AnimationMixer on the CV clock; crossfades), `fit(size)` (scale so the largest side = `size`, centre on
x/z, rest on y = 0). Draco- and KTX2-compressed files are not supported (offline bundle) — export plain or
meshopt-compressed GLB.

## Recipes

```js
// 1 · Product turntable (see examples/three-product.js)
const w = CV.three.world({ lights: 'studio', post: ['bloom'], camera: { fov: 30, position: [0, 2.3, 9], lookAt: [0, 1.2, 0] } });
w.ground({ color: '#a39e96' });
const table = new THREE.Group(); w.add(table);
table.add(w.sphere({ radius: 0.55, position: [-1.2, 0.77, 0], material: 'chrome' }));
w.text3d('AURUM', { size: 0.6, material: 'gold', position: [0, 2.8, -1.8] });
w.onFrame((dt, t) => { table.rotation.y = t * 0.4; });
```

```js
// 2 · Landscape fly-over with a day passing (see examples/three-landscape.js)
const w = CV.three.world({ camera: { position: [90, 34, 90], lookAt: [0, 6, 0] } });
w.sky({ preset: 'day' });
w.terrain({ biome: 'grassland', size: 240, height: 30, seed: 7, water: true });
w.trees({ kind: 'pine', count: 150 }); w.grass({ count: 9000, area: 70 }); w.clouds();
w.dayNight({ cycle: 40, start: 0.3 });
w.cameraMove.flyThrough([[96, 34, 88], [16, 16, 30], [-52, 20, -26]], { duration: 20 });
```

```js
// 3 · Two characters meet and talk (see examples/three-characters.js)
const a = w.character({ name: 'Ana', position: [-5, 0, 0] });
const b = w.character({ name: 'Bo', style: 'toon', position: [5, 0, 0] });
Promise.all([a.moveTo([-0.8, 0, 0]), b.moveTo([0.8, 0, 0])]).then(() => {
  a.lookAt(b); b.lookAt(a); a.play('wave', { duration: 1.5 }); CV.after(1.5, () => b.play('talk', { duration: 2 }));
});
```

```js
// 4 · Neon city at night with a dolly (see examples/three-city-night.js)
const w = CV.three.world({ post: ['bloom'], camera: { position: [0, 4, 104] } });
w.city({ night: true, neon: true, seed: 4 });
w.cameraMove.dolly([0, 4, 104], [0, 7, 26], { duration: 9, lookAt: [0, 16, -60] });
```

```js
// 5 · Weather timeline (see examples/three-weather.js)
w.weather('clear'); CV.after(4, () => w.weather('rain')); CV.after(9, () => w.weather('storm'));
CV.after(14, () => w.weather('snow'));
```

```js
// 6 · Click/tap to pick, follow a character, GLB model
window.addEventListener('pointerdown', (e) => { const hit = w.pick(e.clientX, e.clientY)[0]; if (hit) hit.object.scale.multiplyScalar(1.1); });
w.cameraMove.follow(hero, { offset: [0, 3, 7] });
CV.start(async () => { const ship = await w.loadModel('ship.glb'); ship.fit(4); ship.play(); });
```

```js
// 7 · Stylised: toon look with ink outlines from the current CV.style, or pixel art
CV.style.apply('comic'); const w = CV.three.world({ style: 'auto' });
const retro = CV.three.world({ post: ['pixelate'] });
```

## Gotchas

- Scene changes belong in `world.onFrame` / `CV.onUpdate` (they also run while seeking/fast-forwarding);
  drawing-phase code (`CV.onDraw`) is skipped on non-rendered frames.
- Never use `THREE.Clock`, `Math.random`, `Date.now` or `performance.now` for anything visible — use
  `t`/`dt`, `CV.random`/`CV.rng(seed)`; the kit's own randomness derives from the project seed.
- Characters, terrain, trees and city are seeded: same `seed` (or project seed) → same world.
- Rain/snow/dust/leaves follow the camera; local presets (fireflies, sparks, embers, bubbles, stars) stay
  at `position`.
- `world.remove()` disposes GPU memory; plain `scene.remove()` does not.
- Transparent/additive meshes don't cast shadows; the shadow camera is fitted around the camera's look
  target (radius 14–110 m) — very large scenes get softer distant shadows.
- `pick()` takes client (CSS px) coordinates from pointer events, not stage units.
- Portrait stages keep the framing factor in `camera.zoom`: multiply it (`camera.zoom *= 1.2`) rather than
  assigning it, then call `camera.updateProjectionMatrix()`.
- Bloom on bright daylight scenes only catches highlights by design; lower `bloom.threshold` to glow more.
- One world per piece (each world is a WebGL context; browsers cap contexts, phones at ~8).
- Losing the WebGL context (phones in background) pauses 3D and resumes when restored.
- Never `await` something that takes clock time (`moveTo`, `dolly`, `flyThrough`, `crane`) inside `CV.start`:
  the clock only starts once `CV.start` is done. Use `.then(…)` at the top level.
- Phone budget: 1 world, ≤ ~150k triangles, ≤ ~150 draw calls. Trees, rocks, grass, clouds and a city are
  instanced or merged (≈ 25 calls together); each character is ≈ 40 calls (30 without shadows), so keep to
  three. Avoid `ssao` and `dof` together; `resolution: 0.75` helps scenes that fill the screen with glass.
- Bundle: codevid-3d.js ≈ 1.08 MB minified (≈ 297 KB gzip): three.js core 732 KB, addons 160 KB,
  kit 150 KB, font 40 KB (≈ 241 KB brotli). It loads only when a project uses 3D.
