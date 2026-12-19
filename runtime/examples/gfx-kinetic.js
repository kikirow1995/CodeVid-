// gfx-kinetic — a 10 s title sequence that plays every CV.text effect (entrance + exit),
// a few idle animations and the persistent looks (neon, marker highlight, typing caret).
CV.stage({ background: '#07070f' });
CV.duration(10);

const D = CV.draw;
CV.node(() => {
  D.sky(['#090a1a', '#141033', '#1d0f2e']);
  D.vignette(0.6);
}, { layer: 'background' });
CV.onDraw(() => D.grain(0.05));

const fx = CV.text.effects; // all 20
const rows = [150, 345, 540, 735, 930];
const colors = ['#ffffff', '#ffd166', '#7cf7ff', '#ff8fab', '#b8f28b'];
const special = {
  typewriter: { font: CV.fonts.stacks.mono, weight: 700, color: '#b8f28b', size: 92 },
  scramble: { font: CV.fonts.stacks.mono, weight: 700, color: '#7cf7ff', size: 92 },
  neon: { color: '#ff4fd8', glow: { color: '#ff4fd8', blur: 40 } },
  highlight: { highlightColor: '#ffd166', color: '#14121f' },
  glitch: { color: '#ffffff', letterSpacing: 4 },
  blurIn: { letterSpacing: 10 },
};
const idles = { wave: 'wave', pop: 'pulse', bounce: 'float', neon: 'glow', elastic: 'shake' };

fx.forEach((name, i) => {
  const at = 0.15 + i * 0.38;
  CV.text.create(name, {
    x: 960,
    y: rows[i % rows.length],
    size: 104,
    weight: 800,
    color: colors[i % colors.length],
    effect: name,
    at,
    duration: 0.7,
    out: at + 1.45,
    exitDuration: 0.35,
    idle: idles[name] || 'none',
    ...(special[name] || {}),
  });
});

// Closing title: words stagger in, gradient fill, soft glow, gentle float.
CV.text.create('Every effect. One API.', {
  y: 540,
  size: 132,
  weight: 900,
  effect: 'slideUp',
  by: 'word',
  at: 8.75,
  duration: 0.6,
  gradient: ['#ffffff', '#ffd166'],
  glow: { color: 'rgba(255,209,102,0.55)', blur: 30 },
  idle: 'float',
});
