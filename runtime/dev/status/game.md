# game — status (owner: game module)

- ready: CV.game.create — fixed step (1/120, ≤ 8 steps/frame), swept rect/circle physics (no tunnelling at 2000 u/s), one-way tiles, moving platforms, collide/overlap/destroy/damage events, invulnerability + flash, score/lives, title/over/win/pause screens, restart() + setup pattern, player-death convention
- ready: CV.input (keys/actions/axis/pointer/tap/swipe/gamepad/bind/vibrate, step-consistent edges) + DOM touch controls ('auto' per controller) — verified interactive (arrows+jump, joystick+fire overlays)
- ready: CV.controllers platformer/topdown/runner/flappy/car/ship; CV.ai patrol/chase(A*)/flee/wander/walker/shooter/fsm
- ready: CV.tilemap create/generate (caves, dungeon, platformer, maze, overworld), 11 procedural styles, chunk cache with a pixel budget; CV.hud; CV.sprites.make (37 kinds); CV.save
- ready: k.services.simulateInput autopilot — headless frames of all 5 examples show real gameplay (game-platformer/topdown/flappy/runner/space.js: ok, no errors/warnings); deterministic (byte-identical frames across runs) and --start-at matches a run from 0
- ready: degrades without gfx (own world renderer + follow camera) and without audio (silent)
- ready: runtime/docs/game.md (reference, recipes, gotchas); 27 vitest tests (physics, generators, tilemap, input edges, save)
- note: sounds go through CV.audio.sfx when the audio module is present (examples use CV.audio?.sfx); audio is unlocked on the first real gesture
