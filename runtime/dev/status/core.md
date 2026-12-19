# core — status (owner: core)

- ready: kernel end-to-end through the real preview path (cv:ready → CV.start + holds, 8 s cap → first frame → cv:started); engine loop runs even without CV calls — verified headless/interactive/record in the harness
- ready: time virtualization (rAF/cAF, performance.now, Date.now/new Date; busy-wait guard) in all modes — core-raf.js shows exact 2.000 s / 2000 ms in headless and smooth export
- ready: clock (play/pause/toggle/seek/restart/rate/loop/duration; wrap → 'restart', end → 'end' + cv:ended; backward seek/restart → cv:request-reload), FrameDriver (rAF loop, step, advanceTo with ffstart/ffend, barriers, onFrameEnd, fps)
- ready: phases update/draw/post/overlay (stable order, try/catch + folded errors, ctx reset), k.on / k.onEvent, CV.on/onUpdate/onDraw/after/every/start
- ready: stage (lazy, letterboxed, DPR-capped buffer, setRenderHeight, composite, createBuffer, post-processor/autoClear display canvas) — gfx + fx examples verified on the real core
- ready: CSS/WAAPI animations + <video> follow the engine clock (frame-exact headless/export, pause/resume, rewind on loop wrap)
- ready: headless runner (fixed fps, captures, blank detection, simulateInput, timeout → partial report), k.capture / host:capture (stage, largest canvas ≥ 20 % viewport, DOM snapshot fallback)
- ready: bridge (cv:log/cv:error with file:line + folding, cv:time 4×/s, host:control play/pause/toggle/restart/seek/mute/unmute/volume/rate/debug)
- ready: CV.timeline/tween, ease (+ GSAP/CSS names), math, rng/random, noise, color (OKLab), asset/assets/load, lib, debug
- verified: determinism (same seed → byte-identical frames, 4 examples) and startAt fast-forward (identical frames vs. a run from 0)
- harness: serves https://cv.test (secure context → WebCodecs smooth export works); new flags --start-at, --paused, --controls=pause@1,seek:4@1.5,…
