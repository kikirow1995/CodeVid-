# audio — status (owner: audio module)

- ready: engine — one AudioContext (interactive latency), buses music/sfx/voice/ambience → master → glue comp → limiter → −1 dBFS ceiling (makeup gain measured and cancelled: unity below −16 dBFS), generated-IR reverb send, CV.audio.stream; volume/muted are listening-only (exports unaffected)
- ready: modes — live in interactive + realtime record; headless + smooth record never sound but log, time and estimate everything; nothing starts while fast-forwarding; a smooth export that falls back to real time switches to live sound when the recorder reads CV.audio.stream (verified with the export bundle removed: −15.3 LUFS vs −15.1 smooth)
- ready: unlock — first pointerdown/touchend/keydown resumes; "Tap for sound" pill + cv:audio-locked true/false in interactive only (verified with autoplay blocked: pill shown, click unlocks)
- ready: clock sync — 25 ms lookahead scheduler; pause/play, seek, loop restart, ffend, rate 0.5/2 measured in the harness: onsets stay within LEAD (25 ms) + one frame of the clock
- ready: event log + CV.audio.renderOffline(duration, sampleRate=48000) — same synthesis code, bus gains, ducks, master chain; smooth export carries the soundtrack (music example: −16.0 LUFS, −2.8 dBTP); realtime recording of the same piece matches it (corr 0.999, lag ≤ 1 frame)
- ready: sfx — all 51 effects, pitch/pan/volume/variation/at, calibrated levels (UI ≈ −24, game ≈ −19, impacts ≈ −13 dBFS max-RMS; peaks ≤ −3 dBFS raw)
- ready: ambience — 16 seamless seeded beds with fadeIn, levels calibrated (−32 … −20 LUFS)
- ready: music — 14 moods × 14 genres, intensity-driven arrangement, proper ending, MusicTrack (beat/bar/section/onBeat/onBar deterministic); per-genre mix template → every genre −15.7 … −17.7 LUFS through the master, peaks ≤ −2.7 dBFS, beat grid verified
- ready: play(asset|AudioBuffer) via CV.load.audio (works before decoding finishes), tone, duck, stopAll
- ready: analyser level/bands/beat — deterministic estimates in every mode (preview == export), models calibrated against renders; beat() follows kicks/snares (≈ quarter notes at 120 bpm, not every hat/bass note), lone hits/UI sounds fire whatever the frame phase
- ready: CV.voice say/script/voices/level(speaker)/speaking — asset lines on the voice bus, device speech preview-only (warns once), captions via CV.captions, music/ambience ducking, lip-sync envelope
- examples: audio-sfx.js, audio-music.js, audio-ambience.js, audio-voice.js (headless + smooth/realtime record verified); docs: runtime/docs/audio.md
- dev tool: node runtime/src/audio/dev/lab.mjs sfx|inst|amb|music|stems|estimate|chain [--wav] — offline renders + loudness/peak/DC/centroid/tempo checks
- tests: npx vitest run runtime/src/audio — 35 unit tests (registries/name resolution, record timelines, exact duck curves, clock sync, ambience planning, speech timing, analyser estimates and beats, mix template, composer)
