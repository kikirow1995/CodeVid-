// fx-styles — every CV.style applied to the same composition (palette, fonts, ink, outline
// hint and FX chain all come from the style), labelled with the style name and its FX.
//
//   node runtime/build.mjs --dev --outdir=/tmp/cv-fx --modules=fx,gfx
//   node runtime/dev/harness.mjs runtime/examples/fx-styles.js --runtime-dir=/tmp/cv-fx \
//     --mode=headless --duration=54 --height=360 --out=/tmp/cv-fx/out-fx-styles \
//     --captures=1.5,4.5,7.5,10.5,13.5,16.5,19.5,22.5,25.5,28.5,31.5,34.5,37.5,40.5,43.5,46.5,49.5,52.5
//
// Style i is applied at 3i s (capture at 3i + 1.5). Offline previews fall back to each
// style's system font stack when its web fonts cannot load.

const stage = CV.stage({ aspect: '16:9' });
const W = stage.width;
const H = stage.height;
const SLOT = 3;
const IDS = CV.style.list();
CV.duration(IDS.length * SLOT);

let current = -1;
let look = CV.style.get('auto');
const slotAt = (t) => Math.max(0, Math.min(IDS.length - 1, Math.floor(t / SLOT)));
CV.onUpdate((dt, t) => {
  const i = slotAt(t);
  if (i === current) return;
  current = i;
  look = CV.style.apply(IDS[i]);
});

function strokeIfOutlined(ctx) {
  if (look.outline > 0) {
    ctx.lineWidth = look.outline * 1.5;
    ctx.strokeStyle = look.ink;
    ctx.stroke();
  }
}

CV.onDraw((ctx, t) => {
  const pal = look.palette;
  const local = (t % SLOT) / SLOT;

  // sky band + sun in the accent color
  const sky = ctx.createLinearGradient(0, 0, 0, H * 0.75);
  sky.addColorStop(0, look.background);
  sky.addColorStop(1, pal[1 % pal.length]);
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = look.accent;
  ctx.beginPath();
  ctx.arc(1460, 420, 190, 0, Math.PI * 2);
  ctx.fill();
  strokeIfOutlined(ctx);

  // rolling hills from the palette
  for (let layer = 0; layer < 3; layer++) {
    ctx.fillStyle = pal[(layer + 2) % pal.length];
    ctx.beginPath();
    ctx.moveTo(0, H);
    for (let x = 0; x <= W; x += 40) {
      ctx.lineTo(x, 640 + layer * 120 + Math.sin(x * 0.004 + layer * 1.7 + t * 0.3) * (60 - layer * 12));
    }
    ctx.lineTo(W, H);
    ctx.closePath();
    ctx.fill();
    strokeIfOutlined(ctx);
  }

  // a bouncing "hero" blob that squashes with the style's motion
  const bounce = Math.abs(Math.sin(local * Math.PI * 2));
  ctx.save();
  ctx.translate(980, 760 - bounce * 180);
  ctx.scale(1 + (1 - bounce) * 0.12, 1 - (1 - bounce) * 0.12);
  ctx.fillStyle = pal[0];
  ctx.beginPath();
  ctx.ellipse(0, 0, 120, 110, 0, 0, Math.PI * 2);
  ctx.fill();
  strokeIfOutlined(ctx);
  ctx.fillStyle = look.ink;
  ctx.beginPath();
  ctx.arc(-38, -20, 14, 0, Math.PI * 2);
  ctx.arc(38, -20, 14, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // palette swatches
  pal.forEach((c, i) => {
    ctx.fillStyle = c;
    ctx.beginPath();
    ctx.arc(150 + i * 120, 560, 46, 0, Math.PI * 2);
    ctx.fill();
    strokeIfOutlined(ctx);
  });

  // title + body in the style's fonts and ink
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = look.ink;
  ctx.font = `700 150px ${look.fonts.display}`;
  ctx.fillText(look.name, 110, 240);
  ctx.font = `400 46px ${look.fonts.body}`;
  ctx.fillText(`${look.music.mood} · ${look.music.genre} · ${look.music.bpm} bpm · ease ${look.ease}`, 116, 330);
});

CV.on(
  'overlay',
  (ctx, t) => {
    const i = slotAt(t);
    const fx = look.fx.map((s) => (typeof s === 'string' ? s : s.name)).join(' + ') || 'no fx';
    const text = `${i + 1}/${IDS.length}  ${IDS[i]}  ·  ${fx}`;
    ctx.font = '700 36px Helvetica, Arial, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const w = ctx.measureText(text).width;
    ctx.fillStyle = 'rgba(0,0,0,0.72)';
    ctx.fillRect(40, H - 108, w + 48, 64);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(text, 64, H - 76);
  },
  10,
);
