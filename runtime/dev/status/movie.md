# movie — status (owner: movie module)

- ready: CV.character — 6 styles × 10 species, hair/outfit/accessories (flat spec fields tolerated), 9 expressions, 13 actions, seeded blinking, lip-sync (voiceLevel or procedural), say() + bubbles, moveTo/lookAt
- ready: CV.movie — tolerant spec normaliser (one warning per mistake), voice-driven scene timing (element timings stretch untimed scenes, capped at 60 s), transitions centred on boundaries (k.services.transition, own fallback painter), CV.duration set
- ready: backgrounds colour / gradient / image (Ken Burns) / video / sky presets (+ ground) / patterns; scene camera (keys, shake, default drift)
- ready: elements text (CV.text kinetic when gfx present), title, lowerThird, image, video, shape, character (actions, expressions, walkTo chains), particles, bars, counter, custom draw; staggered default entrances, enter/exit overrides; animate keyframes; positions as units, "25%" or named anchors
- ready: sound scheduled up front — CV.voice lines (captions + lip-sync), sfx (procedural or asset), music (procedural or asset), ambience beds per scene run
- ready: layouts adapt to portrait (characters above the captions, charts above them) and letterboxed styles
- verified: movie-explainer / movie-story / movie-trailer / characters-gallery headless through the real core (gfx, fx, audio, movie), 16:9 and 9:16 — no errors, frames inspected
- verified: --start-at fast-forward frames byte-identical to a run from 0 (story, explainer, trailer); interactive seek/pause/play; a chaos spec (nulls, bad types, throwing callbacks) renders with one warning per problem
- docs: runtime/docs/movie.md (every recipe run in the harness) · tests: npx vitest run runtime/src/movie (31 passing)
- note for core: a post-processor installed before the stage exists is not shown until the stage is re-configured — CV.movie works around it
