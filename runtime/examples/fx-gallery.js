// fx-gallery — every CV.fx pass (default params) over one rich test scene, labelled.
//
//   node runtime/build.mjs --dev --outdir=/tmp/cv-fx --modules=fx,gfx
//   node runtime/dev/harness.mjs runtime/examples/fx-gallery.js --runtime-dir=/tmp/cv-fx \
//     --mode=headless --duration=62 --height=360 --out=/tmp/cv-fx/out-fx-gallery \
//     --captures=1,3,5,7,9,11,13,15,17,19,21,23,25,27,29,31,33,35,37,39,41,43,45,47,49,51,53,55,57,59,61
//
// Slot i (order of GALLERY below) is on screen from 2i to 2i + 2 s — capture at 2i + 1.
// The scene is built to expose problems: gradients (banding), a bright sun (bloom/glow),
// saturated primaries (color passes), fine stripes + checker (moire / aliasing), a skin tone,
// a gray ramp (tone curves), small and large text (legibility) and motion (temporal passes).
// Labels are drawn in the 'overlay' phase, after the FX chain, so they stay readable.

const stage = CV.stage({ aspect: '16:9', background: '#000' });
const W = stage.width;
const H = stage.height;
const SLOT = 2;

const GALLERY = [
  ['source (no fx)', []],
  ['blur', ['blur']],
  ['kuwahara', ['kuwahara']],
  ['watercolor', ['watercolor']],
  ['sharpen', ['sharpen']],
  ['tiltShift', ['tiltShift']],
  ['pixelate', ['pixelate']],
  ['cel', ['cel']],
  ['posterize', ['posterize']],
  ['halftone', ['halftone']],
  ['outline', ['outline']],
  ['dither', ['dither']],
  ['grade', ['grade']],
  ['hue (speed 90°/s)', [{ name: 'hue', speed: 90 }]],
  ['mono', ['mono']],
  ['sepia', ['sepia']],
  ['noir', ['noir']],
  ['duotone', ['duotone']],
  ['invert', ['invert']],
  ['bloom', ['bloom']],
  ['lens', ['lens']],
  ['chromatic', ['chromatic']],
  ['rgbShift', ['rgbShift']],
  ['glitch', ['glitch']],
  ['vhs', ['vhs']],
  ['scanlines', ['scanlines']],
  ['vignette', ['vignette']],
  ['grain', ['grain']],
  ['crt', ['crt']],
  ['letterbox', ['letterbox']],
  ['flash (rate 1/s)', ['flash']],
];
CV.duration(GALLERY.length * SLOT);

// Derived from the clock (not toggled), so scrubbing and seeking always show the right pass.
let shown = -1;
const slotAt = (t) => Math.max(0, Math.min(GALLERY.length - 1, Math.floor(t / SLOT)));
CV.onUpdate((dt, t) => {
  const i = slotAt(t);
  if (i === shown) return;
  shown = i;
  CV.fx.use(GALLERY[i][1]);
});

function drawScene(ctx, t) {
  const sky = ctx.createLinearGradient(0, 0, 0, 760);
  sky.addColorStop(0, '#0b1d4a');
  sky.addColorStop(0.55, '#5a3f8f');
  sky.addColorStop(0.85, '#f08a5d');
  sky.addColorStop(1, '#ffd27a');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, W, H);

  const glow = ctx.createRadialGradient(1380, 560, 40, 1380, 560, 380);
  glow.addColorStop(0, 'rgba(255,240,200,0.9)');
  glow.addColorStop(0.3, 'rgba(255,190,120,0.35)');
  glow.addColorStop(1, 'rgba(255,150,100,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#fffbe8';
  ctx.beginPath();
  ctx.arc(1380, 560, 110, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#2a1f3d';
  ctx.beginPath();
  ctx.moveTo(0, 760);
  for (let x = 0; x <= W; x += 60) ctx.lineTo(x, 700 - Math.abs(Math.sin(x * 0.004) * 220) - Math.sin(x * 0.013) * 40);
  ctx.lineTo(W, H);
  ctx.lineTo(0, H);
  ctx.fill();

  const ground = ctx.createLinearGradient(0, 760, 0, H);
  ground.addColorStop(0, '#1d4d4f');
  ground.addColorStop(1, '#0c2023');
  ctx.fillStyle = ground;
  ctx.fillRect(0, 780, W, 300);

  ctx.lineWidth = 8;
  ctx.strokeStyle = '#ff2a6d';
  ctx.beginPath();
  ctx.moveTo(80, 1000);
  ctx.lineTo(820, 860);
  ctx.stroke();
  ctx.strokeStyle = '#05d9e8';
  ctx.beginPath();
  ctx.moveTo(80, 1040);
  ctx.lineTo(820, 900);
  ctx.stroke();

  ['#ff5e5b', '#ffd23f', '#00cecb', '#8fe388', '#7700ff'].forEach((c, i) => {
    ctx.fillStyle = c;
    ctx.beginPath();
    ctx.arc(160 + i * 150, 560 + Math.sin(t * 2 + i) * 20, 60, 0, Math.PI * 2);
    ctx.fill();
  });

  ctx.save();
  ctx.translate(1000, 880);
  ctx.rotate(t * 0.5);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(-70, -70, 140, 140);
  ctx.fillStyle = '#e63946';
  ctx.fillRect(-40, -40, 80, 80);
  ctx.restore();

  for (let i = 0; i < 40; i++) {
    ctx.fillStyle = i % 2 ? '#ffffff' : '#111111';
    ctx.fillRect(1560 + i * 8, 820, 8, 200);
  }
  for (let y = 0; y < 6; y++) {
    for (let x = 0; x < 6; x++) {
      ctx.fillStyle = (x + y) % 2 ? '#f2f2f2' : '#202020';
      ctx.fillRect(1240 + x * 40, 820 + y * 40, 40, 40);
    }
  }

  const skin = ctx.createRadialGradient(1700, 300, 20, 1700, 330, 170);
  skin.addColorStop(0, '#f6c9a8');
  skin.addColorStop(0.7, '#d99a74');
  skin.addColorStop(1, '#8a5a44');
  ctx.fillStyle = skin;
  ctx.beginPath();
  ctx.ellipse(1700, 320, 130, 165, 0, 0, Math.PI * 2);
  ctx.fill();

  for (let i = 0; i < 11; i++) {
    const v = Math.round((i / 10) * 255);
    ctx.fillStyle = `rgb(${v},${v},${v})`;
    ctx.fillRect(80 + i * 60, 680, 60, 40);
  }

  ctx.fillStyle = '#ffffff';
  ctx.font = '900 150px Helvetica, Arial, sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText('CodeVid FX', 90, 260);
  ctx.font = '500 44px Helvetica, Arial, sans-serif';
  ctx.fillStyle = '#ffd27a';
  ctx.fillText('The quick brown fox jumps over the lazy dog — 0123456789', 96, 340);
}

CV.onDraw((ctx, t) => drawScene(ctx, t));

// Label after FX + overlays (order 10 > the fx overlay at 0).
CV.on(
  'overlay',
  (ctx, t) => {
    const i = slotAt(t);
    const text = `${i + 1}/${GALLERY.length}  ${GALLERY[i][0]}`;
    ctx.font = '700 44px Helvetica, Arial, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const w = ctx.measureText(text).width;
    ctx.fillStyle = 'rgba(0,0,0,0.72)';
    ctx.fillRect(W - w - 84, 30, w + 54, 72);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(text, W - w - 57, 67);
  },
  10,
);
