// recorder-api — recording from project code with CV.recorder (interactive preview only).
//
// Tap the stage (or press R) to record the next 3 s of what is playing. The clip is shown in a
// player in the corner when done. This is a real-time capture of the live preview: for
// frame-exact files at a chosen resolution, use the app's Export button (record mode) instead.
//
//   node runtime/dev/harness.mjs runtime/examples/recorder-api.js --mode=interactive --seconds=2

const stage = CV.stage({ aspect: '16:9', background: '#111' });
const W = stage.width;
const H = stage.height;

let status = 'tap or press R to record 3 s';
let progress = 0;
let player = null;

function showClip(url) {
  if (!player) {
    player = document.createElement('video');
    player.controls = true;
    player.playsInline = true;
    player.style.cssText = 'position:fixed;right:12px;bottom:12px;width:32%;border:2px solid #7cf2c4;border-radius:8px;z-index:10;background:#000';
    document.body.appendChild(player);
  } else if (player.src) {
    URL.revokeObjectURL(player.src);
  }
  player.src = url;
}

async function recordClip() {
  if (CV.recorder.recording) return;
  status = 'recording...';
  try {
    const clip = await CV.recorder.record({
      duration: 3,
      fps: 30,
      height: 720,
      onProgress: (p) => (progress = p),
    });
    status = `done: ${clip.width}x${clip.height}, ${clip.duration.toFixed(2)} s, ${clip.mime}, ${(clip.blob.size / 1e6).toFixed(2)} MB`;
    if (clip.blob.size > 0) showClip(URL.createObjectURL(clip.blob));
  } catch (err) {
    status = `failed: ${err && err.message}`;
  }
  progress = 0;
}

window.addEventListener('pointerdown', recordClip);
window.addEventListener('keydown', (e) => {
  if (e.key === 'r' || e.key === 'R') recordClip();
});

CV.onDraw((ctx, t) => {
  for (let i = 0; i < 8; i++) {
    const a = t * 1.3 + (i * Math.PI) / 4;
    CV.draw.circle(W / 2 + Math.cos(a) * 360, H / 2 + Math.sin(a * 1.5) * 220, 46, { fill: `hsl(${i * 45}, 80%, 60%)` });
  }
  CV.draw.text(status, W / 2, 90, { size: 44, color: '#fff', align: 'center', maxWidth: W - 160 });
  if (CV.recorder.recording) {
    CV.draw.circle(80, 80, 22, { fill: t % 1 < 0.5 ? '#ff3b3b' : '#7a1d1d' });
    CV.draw.rect(80, H - 70, (W - 160) * progress, 14, { fill: '#ff3b3b' });
  }
});
