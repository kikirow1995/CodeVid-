// characters-gallery — every CV.character species × style, cycling through all 13 actions and
// 9 expressions (2.5 s each). Use it to check the whole character matrix at a glance.
//
//   node runtime/build.mjs --dev --outdir=/tmp/cv-movie --modules=gfx,movie
//   node runtime/dev/harness.mjs runtime/examples/characters-gallery.js --runtime-dir=/tmp/cv-movie \
//     --mode=headless --duration=33 --out=/tmp/cv-movie/out-gallery --captures=1.2,3.7,6.2,8.7,11.2,16.2,26.2,31.2

const stage = CV.stage({ aspect: '16:9', background: '#f4efe4' });
const W = stage.width;

const SPECIES = ['human', 'cat', 'dog', 'bear', 'rabbit', 'fox', 'robot', 'monster', 'alien', 'bird'];
const STYLES = ['cartoon', 'chibi', 'flat', 'stick', 'blob', 'robot'];
const ACTIONS = ['idle', 'walk', 'run', 'jump', 'wave', 'talk', 'dance', 'sit', 'cheer', 'sad', 'think', 'point', 'fall'];
const EXPRESSIONS = ['neutral', 'happy', 'sad', 'angry', 'surprised', 'wink', 'love', 'scared', 'sleepy'];
const SLOT = 2.5;
CV.duration(ACTIONS.length * SLOT);

const LEFT = 170;
const TOP = 170;
const CELL_W = (W - LEFT - 30) / SPECIES.length;
const ROW_H = 146;

const cast = [];
STYLES.forEach((style, r) => {
  SPECIES.forEach((species, c) => {
    const ch = CV.character(
      { style, species, height: 118, seed: 11 + r * 17 + c * 5 },
      { x: LEFT + CELL_W * (c + 0.5), y: TOP + ROW_H * (r + 1) - 14 },
    );
    // alternate facing so both profiles get checked
    ch.facing = (r + c) % 2 === 0 ? 1 : -1;
    cast.push(ch);
  });
});

let shown = -1;
CV.onUpdate((dt, t) => {
  const i = Math.min(ACTIONS.length - 1, Math.floor(t / SLOT));
  if (i === shown) return;
  shown = i;
  for (const ch of cast) {
    ch.action = ACTIONS[i];
    ch.expression = EXPRESSIONS[i % EXPRESSIONS.length];
  }
});

CV.onDraw((ctx, t) => {
  const i = Math.min(ACTIONS.length - 1, Math.floor(t / SLOT));
  ctx.save();
  ctx.fillStyle = '#2b2235';
  ctx.textBaseline = 'middle';
  ctx.font = '800 46px Inter, system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('CV.character', 40, 56);
  ctx.font = '600 32px Inter, system-ui, sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText(`action: ${ACTIONS[i]}   ·   expression: ${EXPRESSIONS[i % EXPRESSIONS.length]}`, W - 40, 56);
  ctx.font = '600 22px Inter, system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.globalAlpha = 0.7;
  SPECIES.forEach((s, c) => ctx.fillText(s, LEFT + CELL_W * (c + 0.5), TOP - 40));
  ctx.textAlign = 'left';
  STYLES.forEach((s, r) => ctx.fillText(s, 30, TOP + ROW_H * (r + 0.55)));
  // row guides
  ctx.globalAlpha = 0.12;
  ctx.fillStyle = '#2b2235';
  for (let r = 0; r < STYLES.length; r++) ctx.fillRect(LEFT - 10, TOP + ROW_H * (r + 1) - 12, W - LEFT - 20, 2);
  ctx.restore();
}, -2000);
