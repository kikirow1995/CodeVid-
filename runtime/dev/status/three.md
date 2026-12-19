# three — status (owner: three)

- ready: codevid-3d.js → CV.three { THREE, world(opts) } + window.THREE (full r187 namespace + used addons); warns and does nothing without the kernel
- ready: World3D — offscreen WebGLRenderer composited via stage.composite (order ORDER.composite), follows 'stage' resizes, clock-driven (no THREE.Clock), ACES/AgX/Neutral/None, soft PCF shadows with fitted sun camera, context-loss pause/restore, 2D sky fallback without WebGL
- ready: lights (10 presets, everyday synonyms like 'day'/'dusk' accepted) + PMREM environments (studio softboxes, neon room, live sky); sky (7 presets, sun/stars/clouds), dayNight (deterministic keyframed cycle), weather (clear/rain/snow/fog/storm with lightning; timeline, seek-safe)
- ready: ground, terrain (7 biomes, seeded fbm, heightAt/slopeAt, water), water, trees (7 kinds, instanced), rocks, grass (wind shader), clouds, stars, city (day/night, neon signs, traffic shader)
- ready: material(18 presets), box/sphere/cylinder/plane, text3d (bundled Inter Display Bold, offline), particles (9 GPU presets)
- ready: character (lowpoly/toon/robot; idle/walk/run/wave/jump/dance/sit/talk; moveTo/lookAt/face/mouth/setColors)
- ready: cameraMove orbit/dolly/flyThrough/follow/crane/shake/lookAt; controls orbit/fly/firstPerson (interactive only, touch)
- ready: post bloom (soft-knee, lighting-aware threshold)/outline (ink, MSAA kept)/pixelate/dof/fxaa/ssao(GTAO); style hints via k.services.styles (comic style verified: toon + ink outlines)
- ready: loadModel (GLB/glTF assets, meshopt, AnimationMixer on the clock, play/fit), pick(), add/remove (dispose)/onFrame
- verified: runtime/examples/three-landscape|city-night|characters|product|weather.js through runtime/dev/harness.mjs --3d (headless, frames inspected, no errors/warnings); interactive mode; 14 vitest tests (npx vitest run runtime/src/three)
