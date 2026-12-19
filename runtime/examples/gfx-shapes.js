// gfx-shapes — immediate-mode CV.draw primitives + retained shape nodes with draw-on (trim).
CV.stage({ background: '#0a0f1f' });
CV.duration(6);

const D = CV.draw;
const W = 1920;
const H = 1080;

// Backdrop on the background layer (under every node).
CV.node(() => {
  D.sky(['#0b1026', '#17123d', '#2d1b4e']);
  D.circle(1520, 260, 420, { fill: D.radialGradient(1520, 260, 0, 420, ['rgba(255,120,200,0.35)', 'rgba(255,120,200,0)']) });
}, { layer: 'background' });

// Retained shapes: outlines that draw themselves on, then fill in.
const palette = ['#ff5d8f', '#ffd166', '#06d6a0', '#4cc9f0', '#b388ff'];
const kinds = [
  ['circle', { r: 90 }],
  ['roundRect', { w: 200, h: 170, r: 32 }],
  ['star', { points: 5, r: 105, inner: 46 }],
  ['ngon', { sides: 6, r: 100 }],
  ['path', { d: 'M -100 40 C -60 -120 60 -120 100 40 Z' }],
];
const shapes = kinds.map(([kind, geo], i) => {
  const s = CV.shape(kind, {
    ...geo,
    x: 300 + i * 330,
    y: 380,
    style: { fill: palette[i], stroke: '#ffffff', lineWidth: 6, glow: { color: palette[i], blur: 26 } },
  });
  s.trim = 0;
  CV.tween(s, { trim: 1 }, { duration: 1.4, delay: 0.25 + i * 0.18, ease: 'inOutCubic' });
  CV.tween(s, { rotation: Math.PI * 2 }, { duration: 6, ease: 'linear', delay: 1.8 + i * 0.1 });
  return s;
});

// A line that sweeps in under the shapes.
const rule = CV.shape('line', { x: 160, y: 560, x2: 1760, y2: 560, style: { stroke: 'rgba(255,255,255,0.6)', lineWidth: 4, dash: [18, 14] } });
rule.trim = 0;
CV.tween(rule, { trim: 1 }, { duration: 1.6, delay: 0.6, ease: 'outCubic' });

// Immediate mode on top: text, polygons, arcs, gradients.
CV.onDraw((ctx, t) => {
  const box = D.text('CV.draw + shape nodes', 160, 700, {
    font: CV.fonts.stacks.display,
    size: 72,
    weight: 800,
    color: '#ffffff',
    shadow: { color: 'rgba(0,0,0,0.5)', blur: 18, y: 6 },
  });
  D.text('rect · roundRect · circle · ellipse · line · polygon · ngon · star · arc · path · text · image', 160, 700 + box.height / 2 + 44, {
    size: 30,
    color: 'rgba(255,255,255,0.72)',
    letterSpacing: 1,
  });
  // animated arcs (progress rings)
  for (let i = 0; i < 3; i++) {
    const p = (Math.sin(t * 1.2 + i) + 1) / 2;
    D.arc(1330 + i * 150, 910, 52, -Math.PI / 2, -Math.PI / 2 + p * Math.PI * 2, { stroke: palette[i + 1], lineWidth: 12, lineCap: 'round' });
    D.circle(1330 + i * 150, 910, 52, { stroke: 'rgba(255,255,255,0.12)', lineWidth: 12 });
  }
  D.ellipse(250, 930, 90, 44, t * 0.6, { fill: D.linearGradient(160, 930, 340, 930, ['#4cc9f0', '#b388ff']) });
  D.polygon([{ x: 420, y: 980 }, { x: 520, y: 860 }, { x: 620, y: 980 }], { fill: 'rgba(255,209,102,0.9)', stroke: '#fff', lineWidth: 3 });
  D.roundRect(700, 870, 260, 110, 24, { fill: 'rgba(255,255,255,0.08)', stroke: 'rgba(255,255,255,0.35)', lineWidth: 2 });
  D.text('roundRect', 830, 925, { size: 34, align: 'center', weight: 600 });
  D.star(1080, 925, 6, 60, 28, { fill: '#ff5d8f', glow: { color: '#ff5d8f', blur: 20 } });
  D.vignette(0.55);
  D.grain(0.06);
});

void shapes;
void W;
void H;
