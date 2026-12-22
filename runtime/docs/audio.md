# CV.audio & CV.voice — reference

Procedural sound effects, ambience beds and generative music with no assets, project audio assets,
and spoken lines. Every call becomes a record in an **event log** timed on the master clock, so
pausing, seeking, looping, rate changes and the frame-exact export all hear the same thing: the
smooth exporter steps the piece, then calls `CV.audio.renderOffline()`, which replays the whole log
through the same synthesis code, mix and master chain.

```js
CV.audio.music({ mood: 'uplifting', genre: 'electronic', duration: 30 });   // composed from its seed
CV.audio.ambience('rain', { fadeIn: 2 });                                   // seamless procedural bed
CV.audio.sfx('whoosh', { at: 1.2 });                                        // at = clock seconds
CV.voice.say('Welcome back.', { asset: 'vo-welcome', at: 2 });              // ducks music, adds a caption
CV.onDraw((ctx, t) => drawBars(CV.audio.analyser.bands(32)));                // deterministic analyser
```

## How it plays

- **Modes.** `interactive` and realtime recording play live. `headless` and smooth recording never make
  a sound, but they log, time and estimate everything the same way (so captures and exports match).
- **Clock.** Sounds are scheduled ~150 ms ahead on a 25 ms timer from the clock. Pause/play, seek,
  loop restart, the end of a fast-forward (backward seeks reload and fast-forward) and rate changes
  resync: whatever should be sounding picks up at the right offset (music, ambience, assets, voice, long
  effects and tones); short effects already in the past are skipped. Nothing starts while fast-forwarding.
- **Loop restart.** Records made during setup (top-level code) replay on every loop; records made
  later (in `CV.after`, `onUpdate`, input handlers) are dropped at the wrap — the code that made them
  runs again.
- **Unlock.** Browsers need a gesture before sound. The first pointerdown/touchend/keydown anywhere in
  the frame unlocks. If sound is needed while still locked, a small "Tap for sound" pill appears at the
  bottom centre (interactive only; never in headless/record) and `cv:audio-locked` is posted.
- **Mix.** buses `music | sfx | voice | ambience` → master → gentle glue compressor → limiter →
  −1 dBFS ceiling → speakers, plus a shared generated-IR reverb send. Below ≈ −16 dBFS everything
  passes at unity. Levels are calibrated: music ≈ −16 LUFS, ambience −32…−20 LUFS, UI sounds quiet,
  impacts loud.
- **Determinism.** Everything audible derives from the boot seed and clock times (never
  `Math.random`/`Date.now`). Same seed → same piece, same variations.

## CV.audio

| Member | What it does |
|---|---|
| `sfx(name, opts?)` | Procedural effect (51 names, below). opts: `volume=1` (0–4), `pitch=1` (0.25–4, ×speed), `pan=0` (−1…1), `variation` (0–1, per-effect default; seeded detune/level/timing), `at=now`, `duration` (s; stretches riser, drumroll, typing, wind-gust), `bus='sfx'`. Returns nothing. |
| `play(source, opts?)` | Asset name (decoded via `CV.load.audio`, cached) or an `AudioBuffer`. PlayOptions: `at=now`, `volume=1`, `loop=false`, `rate=1` (0.0625–8), `pan=0`, `fadeIn=0`, `fadeOut=0` (before the natural end), `offset=0` (s into the source), `duration` (s, default whole/endless), `bus` (guessed from the name: music/bgm/theme/song/track/loop → music, voice/vo_/narration/dialog → voice, amb/atmos/room/background → ambience, else sfx). Returns a **Sound**. Called before the asset is decoded, it starts on time anyway (late start → offset). |
| `ambience(name, opts?)` | Seamless seeded bed (16 names). opts: `volume=1`, `fadeIn=1.5`, `at=now`, `duration` (s; endless by default) with `fadeOut=1.5` at its end. The same name again crossfades to a fresh bed. Returns a Sound (`stop()` default fade 1 s, `duration` Infinity). |
| `music(opts?)` | Generative piece → **MusicTrack**. MusicOptions: `mood`, `genre` (either, both or neither — default from `CV.style` or calm/ambient…), `bpm` (40–220, default from mood+genre), `key` ('C', 'Am', 'F#m'…), `duration` (default: clock duration − at, else endless; resolves with a final chord + tail), `at=now`, `volume=1`, `seed` (default from boot seed), `intensity=0.6` (0–1), `structure` (section names), `barsPerSection=4`. A new piece replaces the current one (1.2 s crossfade). |
| `tone(freq, duration=0.3, opts?)` | Simple synth note. opts: `type='sine'` (sine/square/sawtooth/triangle), `volume=1`, `attack=0.01`, `release=min(0.1, d/2)`, `at=now`, `bus='sfx'`. |
| `duck(bus, amount=0.3, duration=1)` | Lower a bus to `amount` (0–1 gain) for `duration` s from now (attack 0.08 s, release 0.4 s). Logged → exported. |
| `stopAll(fade=0.3)` | Stop everything playing or scheduled (future sounds are cancelled) and device speech. |
| `analyser.level(bus?)` | Smoothed loudness 0–1 of the mix or one bus (≈0.65 for a full music mix, 1 for an explosion). |
| `analyser.bands(n)` | n log-spaced bands 40 Hz–16 kHz, each 0–1. |
| `analyser.beat()` | `true` on the frame of a strong onset: kicks/snares in music (not every hat or bass note), hits and UI sounds on their own. |
| `volume` / `muted` | Listening volume 0–1 / mute (host controls set these). Not applied to recordings. |
| `ctx` | THE AudioContext (`latencyHint: 'interactive'`). In headless/smooth record it is silent and its `currentTime` is the piece's clock. |
| `master`, `buses.{music,sfx,voice,ambience}` | GainNodes. `.gain.value` and ramps (`gain.linearRampToValueAtTime(0.2, CV.audio.ctx.currentTime + 2)`) work live and in exports: the level is sampled every frame. |
| `unlocked` / `unlock()` | Context running? / resume it (call from a gesture). Always true/resolved in silent modes. |
| `stream` | MediaStream of the full mix (before volume/mute) for realtime recording. |
| `renderOffline(duration, sampleRate=48000)` | Render the whole log offline (waits for pending decodes) → `AudioBuffer`. Optional 3rd arg `onProgress(p)` (0–1). |

The analyser is an **estimate** computed from the log (sound models, composed notes, buffer
envelopes, speech envelopes) in every mode — never a live AnalyserNode — so audio-reactive visuals
are identical in the preview, headless captures and the export.

### Sound (play, ambience)

`playing` (bool) · `duration` (s; asset length ÷ rate, Infinity when looping, 0 until decoded) ·
`volume` (settable, ramped 50 ms, logged) · `rate` (settable for assets, logged) ·
`stop(fade)` (play: 0.05 s, ambience: 1 s) · `ended` (Promise, resolves at the end/stop — and
immediately for skipped sounds).

### MusicTrack

| Member | What it does |
|---|---|
| `bpm`, `key` | Tempo and key label (`'A'`, `'E harmonic minor'`). |
| `beat` | Current beat (float, 0 before the start) on the clock. Pulse: `1 - (track.beat % 1)`. |
| `section` | `'intro'…'outro'` while playing, `''` before the start, `'end'` after. |
| `intensity` | 0–1, settable: more instruments, busier patterns, fills. Changes apply from the **next bar** (logged → exported). |
| `volume` | Settable (ramped, logged). |
| `beatTime(n)`, `barTime(n)` | Clock seconds of beat/bar n — schedule visuals or sfx on the grid. |
| `onBeat(fn(beat))`, `onBar(fn(bar))` | Called from the update phase on every frame that crosses a beat/bar, in order (deterministic, also in export). Return `Off`. |
| `stop(fade=1)` | Stop the piece. |

**Moods** (default genre, bpm): epic (cinematic 84–100) · happy (electronic 112–128) · sad (piano
64–78) · tense (cinematic 96–124) · calm (ambient 66–84) · mysterious (cinematic 76–96) · romantic
(piano 68–86) · heroic (orchestral 96–116) · playful (orchestral 112–132) · dark (cinematic 68–88) ·
uplifting (cinematic 110–126) · dreamy (ambient 68–88) · action (trailer 128–148) · spooky
(cinematic 66–86).

**Genres** (instruments; default mood): cinematic (strings, low strings, piano, timpani; epic) ·
orchestral (strings, brass, pizzicato; heroic) · electronic (pad, synth bass, lead, arp, 4-on-floor;
uplifting) · synthwave (warm pad, pulse bass, lead, gated drums; epic) · lofi (e-piano, soft bass,
bells, swung boom-bap, vinyl; romantic) · chiptune (pulse/triangle voices, chip drums; happy) ·
ambient (air pad, sub, bells, no drums; calm) · rock (distorted guitars, pick bass, rock kit; action) ·
hiphop (e-piano, 808 sub, boom-bap; mysterious) · house (house piano stabs, pumping bass, pluck;
happy) · piano (solo piano; romantic) · trailer (braams, taiko, risers, impacts; epic) · funk (clav,
slap-ish bass, brass lead; happy) · jazz (e-piano, upright, sax, brushes/ride, swing; romantic).
Synonyms are accepted with one warning (`'lo-fi'`, `'edm'`, `'8bit'`, `'chill'`, `'scary'`…).

**Sections**: intro, verse, build, drop, chorus, bridge, breakdown, outro. Default form depends on the
genre and the duration; `structure: ['intro','build','drop','outro']` with `barsPerSection` forces it.

### Sound effects (51)

whoosh swoosh swish impact hit punch explosion boom laser zap coin pickup powerup jump land step
click pop bubble blip select error success fail riser drop thunder glass bell chime magic sparkle
heartbeat alarm engine door typing camera notification sword shield hurt death levelup countdown
drumroll cymbal splash wind-gust tick gong

Common synonyms map with one warning (`woosh`, `power-up`, `shoot`, `ding`, `footstep`, `Laser.wav`…).
Unknown names are skipped with one warning listing the valid ones. The same effect within 35 ms is
ignored and at most 8 copies overlap (stops machine-gun spam from per-frame code).

### Ambience beds (16)

rain · storm (rain, wind, distant thunder) · wind · ocean · forest (birds, leaves, woodpecker) ·
night (crickets, owl) · city (traffic, passing cars, horn) · fire · space (drone) · cave (drips) ·
underwater · crowd · cafe (murmur, cups) · river · birds · room-tone. Synonyms: `waves`,
`thunderstorm`, `traffic`, `campfire`, `coffee-shop`, `stream`…

## CV.voice

| Member | What it does |
|---|---|
| `say(text, opts?)` | Speak a line → **VoiceLine**. opts: `asset` (speech file — plays on the voice bus, its real length sets the timing, exports), `at` (clock s; default: after the line in progress + 0.2 s, else now), `until` (clock s: cut the line off there), `volume=1`, `captions=true`, `speaker` (name for `level(speaker)`), `voice`/`rate=1`/`pitch=1` (device speech only). Speech files are levelled to about −16 LUFS, so `volume` is relative to that. Ducks music to 0.25 and ambience to 0.7 while speaking. |
| `script(lines)` | `[{ text, asset?, at?, speaker?, gap?=0.25 }]` — lines follow each other; `gap` is the pause before that line; an explicit `at` is honoured. Returns VoiceLines. |
| `voices()` | Device voice names (`[]` when unavailable). |
| `level(speaker?)` | Speech loudness 0–1 for lip sync: from the asset's envelope, or a deterministic syllable envelope for device speech. With `speaker`, only that speaker's lines. Also `k.services.voiceLevel`. |
| `speaking` | Any line sounding now. |

**VoiceLine**: `text`, `start`, `duration`, `done` (Promise), `stop()`.

Without an `asset`, `say()` uses the device's speech synthesis — **interactive preview only**: it is
not in exports, voices differ per device, and the runtime warns once. The timing (≈ 2.6 words/s,
pauses at punctuation), captions and lip-sync level are still deterministic everywhere, so the
export keeps the same pacing. The music/ambience ducking under such a line is heard in the preview
only: the exported mix (smooth or realtime) skips it rather than dipping the music under silence.
Generate a speech asset per line for the final video.

## Recipes

**Music-synced visuals.**
```js
const track = CV.audio.music({ genre: 'house', duration: 24 });
CV.onDraw((ctx, t) => {
  const pulse = Math.pow(1 - (track.beat % 1), 3);          // 1 on each beat → 0
  CV.draw.circle(960, 540, 200 + pulse * 40, { fill: '#ff3d7f' });
});
track.onBar((bar) => { if (bar % 4 === 0) CV.fx.flash('#fff', 0.2); });
CV.audio.sfx('impact', { at: track.barTime(8) });           // land a hit exactly on bar 8
```

**Build-up to a drop.**
```js
const track = CV.audio.music({ genre: 'electronic', intensity: 0.3, structure: ['intro', 'build', 'drop', 'outro'], barsPerSection: 4 });
track.onBar((bar) => (track.intensity = Math.min(1, 0.3 + bar * 0.08)));
CV.audio.sfx('riser', { at: track.barTime(6), duration: track.barTime(8) - track.barTime(6) });
```

**Narrated explainer with captions.**
```js
CV.audio.music({ mood: 'calm', genre: 'lofi' });               // ducks under the voice automatically
const lines = CV.voice.script([
  { text: 'Every cell has a nucleus.', asset: 'vo-1' },
  { text: 'Inside it lives the DNA.', asset: 'vo-2', gap: 0.6 },
]);
const last = lines[lines.length - 1];
CV.duration(last.start + last.duration + 1);                   // may come after music(): its form still fits
CV.onDraw(() => drawMouth(CV.voice.level()));
```

**Scene soundscape with crossfades.**
```js
const rain = CV.audio.ambience('rain', { fadeIn: 2 });
CV.after(8, () => { rain.stop(2); CV.audio.ambience('forest', { fadeIn: 2 }); });
CV.audio.sfx('thunder', { at: 3.5, volume: 0.8, pan: -0.5 });
```

**Game feedback** (sfx are cheap; per-frame calls are de-duplicated).
```js
game.player.on('overlap', (o) => {
  if (o.tag !== 'coin') return;
  o.destroy();
  CV.audio.sfx('coin', { pitch: 1 + combo++ * 0.06 });
});
game.player.on('damage', (from) => CV.audio.sfx('hit', { pan: from ? (from.x - 960) / 960 : 0, variation: 0.4 }));
```

**Audio-reactive spectrum.**
```js
CV.onDraw(() => CV.audio.analyser.bands(48).forEach((v, i) =>
  CV.draw.rect(100 + i * 36, 1000 - v * 400, 28, v * 400, { fill: `hsl(${180 + i * 3} 80% 60%)` })));
```

**Project audio file as soundtrack.**
```js
const song = CV.audio.play('song', { fadeIn: 1, loop: true });   // bus 'music' guessed from the name
CV.after(20, () => song.stop(3));
```

## Gotchas

- **Use `at` for anything timed.** `at` is clock time; scheduling everything at setup is the most
  robust pattern (seek/loop/export-safe). Calls without `at` play "now" (the current clock time).
- **Device speech is not exported** — give lines an `asset`. Captions/timing still work without.
- **Intensity takes effect at the next bar**, not instantly (the composer writes each bar 0.3 s ahead).
- **`music()` again replaces the current piece**; to layer, use `play()` with an asset. Several
  `music({ at })` calls queue pieces back to back (each with its own `duration`).
- **Volume/mute are for listening only**; to change the exported mix, use `volume` on sounds/tracks,
  `buses.*.gain`, or `duck()`.
- **`analyser` is an estimate**, not an FFT of the speakers: great for visuals, consistent in export,
  but it does not see sounds you route yourself through `ctx`.
- **Raw Web Audio via `CV.audio.ctx`** plays live only — it is not in the log, so smooth exports will
  not contain it. Prefer `play(buffer)` with a rendered `AudioBuffer`.
- **Phones:** iOS plays through the silent switch (audio session 'playback' where supported); the
  first tap unlocks. Keep `stopAll()` for scene changes rather than piling up endless loops.
- **Asset names**: `play('boom')` uses the project asset named `boom`; a missing or undecodable asset
  warns once, plays silence, and its Sound's `ended` resolves at its start time. Use `sfx('boom')` for
  the procedural one.
