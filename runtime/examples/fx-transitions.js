// fx-transitions — every CV.fx.transition between two contrasting scenes, labelled.
//
//   node runtime/build.mjs --dev --outdir=/tmp/cv-fx --modules=fx,gfx
//   node runtime/dev/harness.mjs runtime/examples/fx-transitions.js --runtime-dir=/tmp/cv-fx \
//     --mode=headless --duration=41 --height=360 --out=/tmp/cv-fx/out-fx-transitions \
//     --captures=1.3,1.6,1.9,3.3,3.6,3.9,5.3,5.6,5.9
//
// Transition i starts at 1 + 2i s and lasts 1.2 s, so captures at 1 + 2i + {0.3, 0.6, 0.9}
// show it at p = 0.25 / 0.5 / 0.75. Scene A is a dark night city, scene B a bright flat poster;
// each transition goes to the other scene. The switch happens in onMidpoint: immediately for
// 'start'-timed transitions, at p = 0.5 for 'mid'-timed ones (cut, fade, fadeWhite, flash,
// pixelate, spin) — the label shows which.

const stage = CV.stage({ aspect: '16:9', background: '#000' });
const W = stage.width;
const H = stage.height;
const SLOT = 2;
const START = 1;
const DUR = 1.2;
const NAMES = [
  'cut', 'fade', 'fadeWhite', 'crossfade', 'wipeLeft', 'wipeRight', 'wipeUp', 'wipeDown', 'circleIn', 'circleOut',
  'zoomIn', 'zoomOut', 'slideLeft', 'slideRight', 'glitch', 'pixelate', 'flash', 'spin', 'dissolve', 'blinds',
];
const MID = new Set(['cut', 'fade', 'fadeWhite', 'flash', 'pixelate', 'spin']);
CV.duration(START + NAMES.length * SLOT);

let showB = false;
let started = -1;
let startedAt = 0;
const indexAt = (t) => Math.floor((t - START) / SLOT);
// Transition i lands on B when i is even, back on A when odd. Seeking back resyncs from the clock.
CV.onUpdate((dt, t) => {
  const i = indexAt(t);
  if (i < started) {
    started = i;
    showB = i >= 0 && i % 2 === 0;
    return;
  }
  if (i > started && i < NAMES.length) {
    started = i;
    startedAt = t;
    CV.fx.transition(NAMES[i], DUR, () => {
      showB = i % 2 === 0;
    });
  }
});

function sceneA(ctx, t) {
  const sky = ctx.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, '#060818');
  sky.addColorStop(0.7, '#1b1446');
  sky.addColorStop(1, '#3a1d5c');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#f5f1d6';
  ctx.beginPath();
  ctx.arc(1520, 220, 90, 0, Math.PI * 2);
  ctx.fill();
  for (let i = 0; i < 14; i++) {
    const bw = 90 + ((i * 53) % 70);
    const bh = 260 + ((i * 137) % 420);
    const x = i * 140 - 20;
    ctx.fillStyle = i % 2 ? '#141030' : '#1d1740';
    ctx.fillRect(x, H - bh, bw, bh);
    ctx.fillStyle = i % 3 ? '#ffcf5a' : '#5af0ff';
    for (let wy = H - bh + 30; wy < H - 40; wy += 46) {
      for (let wx = x + 16; wx < x + bw - 20; wx += 30) {
        if ((wx * 7 + wy * 13 + i) % 5 < 2) ctx.fillRect(wx, wy, 12, 20);
      }
    }
  }
  ctx.fillStyle = '#ff2a6d';
  ctx.fillRect(0, H - 40, W, 40);
  ctx.save();
  ctx.translate(300 + ((t * 260) % (W - 400)), 700);
  ctx.fillStyle = '#05d9e8';
  ctx.fillRect(-80, -30, 160, 60);
  ctx.restore();
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 170px Helvetica, Arial, sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText('SCENE A', 110, 300);
}

function sceneB(ctx, t) {
  ctx.fillStyle = '#f4efe6';
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#ff6b5b';
  ctx.beginPath();
  ctx.arc(1400, 540, 300 + Math.sin(t * 3) * 12, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#1d3557';
  ctx.fillRect(160, 700, 760, 130);
  ctx.fillStyle = '#2a9d8f';
  ctx.fillRect(160, 860, 460, 60);
  ctx.fillStyle = '#111111';
  ctx.font = '900 210px Helvetica, Arial, sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText('SCENE B', 140, 520);
}

CV.onDraw((ctx, t) => (showB ? sceneB(ctx, t) : sceneA(ctx, t)));

CV.on(
  'overlay',
  (ctx, t) => {
    const i = Math.max(0, Math.min(NAMES.length - 1, started));
    const p = started < 0 ? 0 : Math.max(0, Math.min(1, (t - startedAt) / DUR));
    const text = `${i + 1}/${NAMES.length}  ${NAMES[i]}  ·  ${MID.has(NAMES[i]) ? 'switch at midpoint' : 'switch at start'}  ·  p ${p.toFixed(2)}`;
    // Full-width opaque bar: the transition's `from` snapshot contains the previous frame's
    // label (overlay drawings are part of the display), so cover it completely.
    ctx.fillStyle = '#101018';
    ctx.fillRect(0, H - 96, W, 96);
    ctx.font = '700 40px Helvetica, Arial, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffffff';
    ctx.fillText(text, 48, H - 48);
  },
  10,
);
