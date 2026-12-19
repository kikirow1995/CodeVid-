/*
 * A tiny stand-in for runtime/codevid.js that speaks just enough of the bridge protocol
 * (runtime/src/bridge-protocol.ts) to drive failure paths the real runtime cannot be forced into:
 *   title contains "[hang]"          → posts cv:ready, then never starts (and never reports)
 *   title contains "[no-webcodecs]"  → a smooth export fails on the encoder; a real-time one succeeds
 * Everything else starts at once and reports an empty successful run.
 */
(function () {
  'use strict';
  var boot = window.__CV_BOOT__ || {};
  var title = String(boot.title || '');
  var target = window.parent !== window ? window.parent : window;
  function post(msg) {
    msg.channel = boot.channel;
    target.postMessage(msg, '*');
  }
  var info = {
    version: 'fake',
    mode: boot.mode,
    stage: { width: 1920, height: 1080, aspect: 16 / 9 },
    duration: 4,
    uses: { three: false, audio: false, game: false, movie: false, fx: [], stage: true, extraCanvases: 0 },
    assetsMissing: [],
    fontsFailed: [],
  };
  var noop = function () {};
  window.CV = {
    version: 'fake',
    mode: boot.mode,
    stage: function () { return { width: 1920, height: 1080, cx: 960, cy: 540 }; },
    duration: noop,
    onDraw: noop,
    start: noop,
    lib: { define: function (name, value) { window.CV.lib[name] = value; } },
  };
  post({ type: 'cv:ready', info: info });

  function run() {
    if (title.indexOf('[hang]') >= 0) return;
    post({ type: 'cv:started', info: info });
    if (boot.mode === 'headless') {
      post({
        type: 'cv:headless-result',
        report: {
          ok: true, info: info, errors: [], logs: [], frames: [], timedOut: false,
          stats: { simulated: 4, frames: 120, avgFrameMs: 1, maxFrameMs: 2, realMs: 50, blankFrames: 0, startMs: 5 },
        },
      });
    } else if (boot.mode === 'record') {
      var rec = boot.record || {};
      post({ type: 'cv:record-progress', progress: 0, stage: 'preparing' });
      if (rec.method === 'smooth' && title.indexOf('[no-webcodecs]') >= 0) {
        post({ type: 'cv:record-error', message: 'Video export failed: VideoEncoder does not support this configuration' });
        return;
      }
      post({ type: 'cv:record-progress', progress: 0.5, stage: 'video' });
      var blob = new Blob([new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3, 4])], { type: 'video/webm' });
      post({ type: 'cv:record-result', blob: blob, mime: 'video/webm', duration: 1, width: 640, height: 360, method: rec.method || 'realtime', fps: 30 });
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run);
  else run();
})();
