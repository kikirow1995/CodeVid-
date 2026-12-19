# recorder + export — status (owner: recorder module)

- ready: codevid-export.js → window.__CV_EXPORT__ {probe, createEncoder, toMp4, fixWebm} (mediabunny; MP4 H.264+AAC/Opus or WebM VP9/VP8+Opus, fast-start, 2 s keyframes)
- ready: record mode 'smooth' — frame-exact WebCodecs export, verified with the real core + gfx + fx + audio in the harness: 720p/1080p H.264, WebM VP9, 9:16 1080×1920, raw-canvas pieces, FX display canvas, 60 s 1080p
- ready: smooth audio = CV.audio.renderOffline muxed in (recorder-basic.js: tone onsets land exactly on the frames that draw them)
- ready: record mode 'realtime' — MediaRecorder on the stage + continuous CV.audio.stream tap → fast-start H.264 MP4 at constant fps (verified with the real audio module)
- ready: smooth → realtime fallback with a warning (no export bundle / no WebCodecs video encoder); no audio encoder → frame-exact but silent (warns)
- note: the realtime FALLBACK is silent with the current audio module (it chose model-only at boot from boot.record.method) — see recorder notes to audio
- ready: export ends at the requested duration or the piece's (non-looping) end; host:record-stop / CV.recorder.stop() end early and still deliver; DOM-only pieces → clear cv:record-error
- ready: cv:record-progress = overall 0–1 (monotonic, ~2 % steps) + stage label
- ready: CV.recorder API (record/stop/recording); interactive record() verified with live audio (runtime/examples/recorder-api.js)
