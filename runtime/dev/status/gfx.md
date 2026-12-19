# gfx — status (owner: gfx)

- ready: CV.draw (shapes, path, text w/ wrap/spacing/stroke/shadow/glow, image fit, gradients, sky, vignette, grain, with) — verified end-to-end in headless Chromium
- ready: display list — layers background/world(camera)/fx/ui, CV.add/remove/group(+clip)/shape(trim)/sprite(sheets, tint)/node, z sort; k.services.gfx {renderNode, updateNode, detach}
- ready: CV.fonts.load + auto-fetch of web fonts named in styles (Inter default; failures → k.fontsFailed)
- ready: CV.text kinetic typography — all 20 effects (entrance + exit, by char/word/line), idles, enter()/exit(); runtime/examples/gfx-kinetic.js
- ready: CV.particles — 23 presets tuned at 1080p (seeded, pooled, prewarmed ambients), start/stop/burst/follow; runtime/examples/gfx-particles.js
- ready: CV.camera — follow (lerp + offset), zoom/rotation, shake, bounds, toWorld/toScreen; runtime/examples/gfx-camera.js
- ready: CV.scenes — define/go, duration/next on exact boundaries, scene-owned nodes, transitions via fx (built-in fallback), mid-switch for fade/flash; runtime/examples/gfx-scenes.js
- ready: CV.captions (+ k.services.captions) — paginated 2-line cues, fades, karaoke, box/outline styles
- docs: runtime/docs/gfx.md · unit tests: npx vitest run runtime/src/gfx (29 passing)
