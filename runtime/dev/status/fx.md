# fx + style — status (owner: fx module)

- ready: CV.fx.use/add/remove/params — 30 passes, canonical order, live tweenable params, alias-tolerant specs with one warning per mistake (verified in vitest + a mock kernel)
- ready: WebGL2 post chain (WebGL1 fallback, ping-pong FBOs, context-loss safe, px params scaled from 1080p) — every pass rendered and inspected (swiftshader)
- ready: no-WebGL Canvas2D fallback for grain, vignette, letterbox, mono, sepia, noir, invert, flash (others warn once and are skipped)
- ready: post-processor installed only while the chain is non-empty; k.uses.fx mirrors the chain
- ready: CV.fx.flash / fadeTo / fadeFrom — overlay phase, pure function of clock time, seek/loop safe
- ready: k.services.transition — pure painter for all 20 transitions (timing documented in runtime/docs/fx.md)
- ready: CV.fx.transition(name, duration, onMidpoint) — display snapshot, start/mid switch, promise resolves at p = 1
- ready: CV.style apply/get/list/current — 18 styles; background now or when the stage appears; fonts via CV.fonts (held); k.services.styles + k.uses.style
- verified: fx-gallery / fx-transitions / fx-styles end-to-end with the real core via runtime/dev/harness.mjs (headless + interactive, no errors/warnings, every frame inspected)
- verified: gfx CV.scenes.go(..., { transition }) renders through k.services.transition (spin/pixelate/blinds/glitch/dissolve/circleOut under a cinematic chain)
- note: heavy chains on the harness's swiftshader GPU are ~20–35 ms/frame — pass --timeout=240000 for long FX pieces (real GPUs are far faster)
