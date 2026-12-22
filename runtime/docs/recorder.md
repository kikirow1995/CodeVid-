# CV.recorder & video export — reference

A piece becomes a video in one of two ways:

| Route | Who starts it | Method | Result |
|---|---|---|---|
| **App Export** (record mode) | the user, from the app | `smooth` (default): frame-stepped, frame-exact; `realtime`: plays and captures | posted to the app as `cv:record-result` |
| **`CV.recorder.record()`** | project code, in the interactive preview | always real time: captures what is playing | `Promise<{ blob, mime, … }>` |

Project code rarely needs `CV.recorder`. What matters is writing pieces that **export well** (below):
the app's Export button does the rest.

## What ends up in the video

Captured: everything drawn on the stage — `CV.draw`, display list, text, particles, FX/looks, transitions,
captions, HUD, composited WebGL/3D — and everything played through `CV.audio` (sfx, tones, music,
ambience, asset sounds, generated voice assets). A piece that draws on its own `<canvas>` (no `CV.stage`) is
recorded from the largest visible canvas.

Not captured: DOM elements (HTML overlays, CSS text, touch controls), device speech synthesis
(`speechSynthesis`, i.e. `CV.voice.say` lines without an `asset`), sounds played with your own
`new Audio()` / `AudioContext`, and anything outside the sandboxed preview. Because device speech is not
in the file, the music/ambience ducking under it is skipped in exports (the mix stays at full level);
ducking under generated voice assets is kept. Games are played by the deterministic autopilot during an
export (see game.md); the host can opt out with `record.simulateInput: false`.
A **DOM-only** piece (no canvas at all) cannot be exported: the export fails with
"Nothing to record: this piece does not draw on a canvas".

## Writing pieces that export well

- Declare the length: `CV.duration(10)`. Export length = record `duration` ?? `CV.duration` ?? the app's hint ?? **10 s**.
- Animate from clock time: `CV.onDraw((ctx, t) => …)`, `CV.clock.time`, timelines/tweens, `CV.after/every`.
  Hand-written `requestAnimationFrame`, `performance.now()`, `Date.now()` and timers follow the clock too.
- Randomness from `CV.random` / `CV.rng(seed)`. (`Math.random()` is seeded as well, so an export, which is a
  fresh run of the piece, matches the preview either way.)
- Schedule sound through `CV.audio` with clock times (`at:` seconds) or from clock callbacks
  (`CV.after`, timeline callbacks, `onUpdate`): smooth export renders the whole mix offline afterwards
  and lines it up with the frames sample-exactly. A piece that never makes a sound gets no audio track.
- Draw everything that should be in the video on the stage (titles with `CV.draw.text` / `CV.text`, not HTML).
- Don't wait for user input to make the piece progress: nobody clicks during an export
  (games export whatever the piece shows without input — e.g. an attract/demo mode).
- Heavy scenes are fine for smooth export (it never drops frames; it just takes longer).
  Real-time recording drops frames when the device cannot keep up.

## CV.recorder

```ts
CV.recorder.recording: boolean   // true while a recording runs (record mode: while the app export runs)
CV.recorder.record(opts?): Promise<{ blob: Blob; mime: string; duration: number; width: number; height: number }>
CV.recorder.stop(): void         // end early; record() still resolves with what was captured
```

`record(opts)` options (all optional):

| Option | Default | Notes |
|---|---|---|
| `duration` | `CV.duration` ?? app hint ?? 10 | seconds of **playing** time (0.1–600) |
| `fps` | 30 | 1–120 |
| `height` | live canvas height, max 1080 | output height in px; width = even(height × aspect) |
| `includeAudio` | true | the `CV.audio` mix |
| `method` | `'realtime'` | `'smooth'` is accepted but records in real time (warns once) |
| `onProgress` | — | `(p) => …`, overall 0–1, monotonic |

Behaviour by mode:
- **interactive**: real-time capture of the live preview from the current moment. It starts the clock if paused,
  pauses with the clock (only playing time counts) and ends after `duration`, at a non-looping end, or on `stop()`.
  A looping piece keeps looping inside the clip. The picture is the live canvas scaled to `height`
  (not re-rendered), so the preview's own resolution limits sharpness. Restarting or seeking back reloads the
  preview, which ends the recording without a result. The file is the browser's own MediaRecorder output (the
  export bundle is only loaded for App Export): Chrome → fragmented MP4 (VP9 + Opus), Safari → MP4 (H.264 + AAC),
  Firefox → WebM. Fine for a `<video>`; App Export makes the polished file.
- **record** (the app is exporting this document): returns the app export's result; does not start another.
- **headless** (the app's automatic checks): resolves at once with an empty video (`blob.size === 0`, 0×0) and warns.
- Called while recording: warns and returns the running recording's promise.
- Rejects with an `Error` whose message explains the problem (DOM-only piece, no MediaRecorder, …).

Result: `blob` (video file), `mime` (`'video/mp4'`, `'video/webm'` or `'video/quicktime'`, no codecs suffix), `duration` (s),
`width`/`height` (px). Use `URL.createObjectURL(blob)` to show it in a `<video>`; the preview frame is
sandboxed, so downloads are the app's job (its Export button).

## App Export (record mode)

The app runs the piece in a fresh preview frame with `boot.mode = 'record'` and `boot.record`:

| Field | Default | Meaning |
|---|---|---|
| `method` | `'smooth'` | `'smooth'` frame-exact encode; `'realtime'` MediaRecorder while playing |
| `fps` | 30 | 1–120 |
| `height` | 1080 | **output** height; width = even(height × stage aspect); long side capped at 3840 |
| `duration` | `CV.duration` ?? `boot.durationHint` ?? 10 | seconds (0.1–600); a non-looping piece that ends earlier ends the export |
| `includeAudio` | true | mix of `CV.audio` |
| `container` | `'auto'` | `'auto'`: MP4 (H.264 + AAC), else WebM, else MOV (H.264 + uncompressed sound, for iPhones that cannot encode AAC); `'mp4'`, `'webm'` force a preference |
| `videoBitrate` | from size & fps | bits/s (200 k–100 M) |
| `simulateInput` | true | games (`CV.game`) are played by the deterministic autopilot; `false` = no synthesized input |

Sizes for `height` 1080: 16:9 → 1920×1080 · 9:16 → 608×1080 · 1:1 → 1080×1080 · 4:5 → 864×1080 ·
21:9 → 2520×1080. **For a 1080×1920 vertical video pass `height: 1920`.**

### smooth (default)
1. Waits until the piece has started (setup, fonts and preloads done, first frame rendered), then steps frames itself.
2. Re-renders the stage at exactly the output size (pixel-exact, no scaling) and frame 0 at t = 0.
3. Frame n is rendered at t = n / fps and encoded with WebCodecs (H.264 / VP9 / VP8 / AV1), keyframe every 2 s.
4. Audio pass: `CV.audio.renderOffline(frames / fps, 48000)` renders every scheduled sound offline; the result
   is trimmed/padded to the video length and encoded (AAC in MP4, Opus in WebM/MP4, 16-bit PCM in MOV).
5. Finalize: picture and sound are copied into the final file → `cv:record-result`. MP4/MOV files up to 32 MB
   have their index first (they play while downloading), larger ones at the end; WebM gets duration + cues.

Speed (headless desktop Chromium, software encoders, simple 2D scenes, render + encode): 720p 200–235 frames/s
H.264, 125–170 VP9; 1080p 85–140 H.264, 63–100 VP9. Heavy scenes and slow phones take longer; the result is identical.

Falls back to **realtime** (with a warning, sound included) when: the export bundle is not loaded; WebCodecs video
encoding is missing (insecure context, old browser); or the encoder cannot start at that size.

### realtime
1. Re-renders the stage at the output size, then plays from t = 0 in real time.
2. MediaRecorder records a fixed-size mirror of the stage (`captureStream(fps)`) plus a continuous tap of
   `CV.audio.stream`. Type preference: `video/mp4;codecs=avc1.640028,mp4a.40.2` → `video/mp4` →
   `video/webm;codecs=vp9,opus` → `…vp8,opus` → `video/webm` (WebM first only for `container: 'webm'`).
3. Stops at `duration` of playing time, at the piece's end, or on `host:record-stop`. A watchdog ends it early
   (warning) when the piece renders nothing for 5 s while playing, or needs > 4× real time; nothing rendered at all
   is an error.
4. With the export bundle loaded: converted to an H.264 MP4 unless `container: 'webm'`
   (H.264 input is copied, VP8/VP9 transcoded at a constant `fps`; failure keeps the original), and any WebM is
   remuxed to be seekable.

### Messages (frame → host)
| Message | Fields |
|---|---|
| `cv:record-progress` | `progress` overall 0–1 (monotonic, ~every 2 %), `stage`: `'preparing'` → `'video'` → `'audio'` → `'finalizing'` |
| `cv:record-result` | `blob`, `mime`, `duration`, `width`, `height`, `method` (actually used), `fps`, `audio` (`'included'`, `'none'` or `'unsupported'`), `speechMissing` (lines spoken by the device are not in the file) |
| `cv:record-error` | `message` (human readable, shown to the user) |

Progress spans: preparing 0–2 %, video 2–90 %, audio 90–96 %, finalizing 96–100 % (no audio pass: video 2–96 %).
`host:record-stop` (or `CV.recorder.stop()`) ends early and still delivers the recorded part.

## Bitrates

`8 Mbps × (pixels / 1920×1080)^0.85 × (fps / 30)^0.8 × codec factor`, clamped to 0.8–60 Mbps.
Codec factors: H.264 1, HEVC 0.7, VP9 0.75, AV1 0.6, VP8 1.15. Examples (H.264): 720p30 ≈ 4.0 Mbps,
1080p30 = 8 Mbps, 1080p60 ≈ 13.9 Mbps, 2160p30 ≈ 26 Mbps. Audio: AAC 160 kbps, Opus 128 kbps, 48 kHz stereo.

## Export bundle (`codevid-export.js` → `window.__CV_EXPORT__`)

Loaded by the app for record mode (mediabunny + WebCodecs). Runtime/app internals; projects never call it.

```ts
probe({ width, height, fps, container, audio }): Promise<{ container, videoCodec, audioCodec | null, mime } | null>
createEncoder({ width, height, fps, container, videoBitrate?, audio?, audioLater?, keyFrameInterval?, background? }): Promise<FrameEncoder>
  encoder.addFrame(canvas, timestampSec, durationSec): Promise<void>   // other sizes are scaled (letterboxed if aspect differs > 1 %)
  encoder.setAudio(buffer | null)          // audio to mux at finish (needs audioLater / audio); null = no audio track
  encoder.finish(): Promise<Blob>          // MP4, MOV or WebM
  encoder.cancel(): Promise<void>
  encoder.{ mime, container, width, height, videoCodec, audioCodec, videoBitrate, frames }
toMp4(blob, { onProgress?, frameRate? }?): Promise<{ blob, mime }>  // any recording → H.264 MP4 (re-encodes at constant frameRate); input on failure
fixWebm(blob): Promise<{ blob, mime }>              // MediaRecorder WebM → seekable WebM (no re-encode)
```

`probe` order for `'auto'`: MP4 H.264+AAC → WebM (VP9/VP8/AV1 + Opus/Vorbis) → MOV H.264+PCM → the same without sound;
`null` = no WebCodecs video encoder. Dimensions are made even; `fps` ≤ 240.

## Recipes

### 1. An export-ready piece
```js
CV.stage({ aspect: '16:9', background: '#0b0f1a' });
CV.duration(8);                                   // export length (and preview loop)
const rng = CV.rng('stars');
const stars = Array.from({ length: 200 }, () => ({ x: rng.float(0, 1920), y: rng.float(0, 1080), s: rng.float(1, 3) }));
CV.audio.tone(440, 0.2, { at: 1 });               // sound at t = 1 s, in preview and in the export
CV.onDraw((ctx, t) => {
  for (const st of stars) CV.draw.circle((st.x + t * 60 * st.s) % 1920, st.y, st.s, { fill: '#fff' });
  CV.draw.text('Hello', 960, 540, { size: 140, weight: 800, color: '#fff', align: 'center', alpha: Math.min(1, t) });
});
```

### 2. Sounds tied to events
```js
CV.every(1, () => CV.audio.sfx('tick'));          // clock timers: same instants in preview and export
CV.after(4.5, () => CV.audio.sfx('impact'));
CV.audio.music({ /* … */ });                      // generative music is rendered offline for smooth export
```

### 3. Vertical (9:16) video
```js
CV.stage({ aspect: '9:16' });                     // design 1080×1920
// The app exports with height 1920 for 1080×1920 (height is the OUTPUT height; 1080 gives 608×1080).
```

### 4. In-preview record button (real time)
```js
let bar = 0;                                      // 0–1: draw it as a progress bar on the stage
window.addEventListener('keydown', async (e) => {
  if (e.key !== 'r' || CV.recorder.recording) return;
  const clip = await CV.recorder.record({ duration: 3, height: 720, onProgress: (p) => (bar = p) });
  const v = Object.assign(document.createElement('video'), { src: URL.createObjectURL(clip.blob), controls: true });
  document.body.appendChild(v);                   // DOM: shown in the preview, never in exports
});
```
See `runtime/examples/recorder-api.js`.

### 5. End an export early
```js
// The export runs for its duration; stop() ends it at a moment the piece decides and keeps what was recorded.
let gameOver = false;                             // set by the game logic
CV.onUpdate(() => { if (gameOver && CV.recorder.recording) CV.recorder.stop(); });
```

### 6. Own-canvas pieces
```js
const c = document.body.appendChild(document.createElement('canvas'));
c.width = 1280; c.height = 720;                   // no CV.stage: the largest visible canvas is recorded,
requestAnimationFrame(function loop(now) { /* draw with now (virtual ms) */ requestAnimationFrame(loop); });
// scaled to the export height. Prefer CV.stage for pixel-exact exports at any size.
```

### 7. Checking an export from the command line
```bash
node runtime/dev/harness.mjs runtime/examples/recorder-basic.js --mode=record --method=smooth --height=720 --fps=30 --duration=4 --out=/tmp/rec
ffprobe -v error -show_entries stream=codec_name,width,height,nb_frames,r_frame_rate -of compact /tmp/rec/recording.*
```

## Gotchas

- `height` is the **output** height, for every aspect: 9:16 at 1080 is 608×1080. Use 1920 for full-HD vertical.
- WebCodecs needs a secure context (https or localhost). On plain http, smooth export falls back to real time.
- iOS Safari < 16.4 / old Android WebViews have no `VideoEncoder`: exports are real time (MediaRecorder MP4 on iOS).
- Browsers without an AAC encoder (e.g. Chromium builds without proprietary codecs, Firefox) produce WebM for
  `'auto'` when the piece has sound; `container: 'mp4'` gives MP4 with Opus audio there.
- Browsers with WebCodecs video but no `AudioEncoder` (Safari before 26) export a MOV with uncompressed sound,
  which takes about 11 MB per minute instead of 1. Photos and most apps open it.
- Real-time recordings start the audio context; if the browser blocks it (no user gesture), the clip is silent.
- `CV.recorder.record()` in the preview captures the canvas as displayed: post-FX output, current resolution,
  and the playing loop. Use the app's Export for exact length, resolution and frames.
- DOM overlays are never recorded; draw titles and UI on the stage.
- The last stage ('finalizing', 96–100 %) can take seconds on slow phones: the file is put together there, and
  real-time recordings are converted to MP4. The picture is kept in Blobs, which browsers can move to disk; the
  rendered sound of a long piece is the largest part in memory (about 23 MB per minute).
