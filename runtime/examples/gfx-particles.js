// gfx-particles — preset gallery: every CV.particles preset running in its own clipped cell.
// Presets are tuned for a full 1920×1080 frame; here each runs at scale 0.36 inside a cell.
CV.stage({ background: '#04050b' });
CV.duration(8);

const D = CV.draw;
const COLS = 6;
const CW = 320;
const CH = 270;
const S = 0.36;

const fromTop = { y: -150, area: { w: 1000 } };
const fill = { y: 0, area: { w: 900, h: 760 } };
const rise = { y: 150, area: { w: 900 } };
const place = {
  fire: { y: 90 }, smoke: { y: 110 }, sparks: { y: 60 }, rain: fromTop, snow: fromTop, confetti: fromTop,
  magic: { y: 10 }, dust: fill, explosion: { y: 0 }, bubbles: rise, stars: fill, fireflies: fill,
  leaves: fromTop, embers: rise, steam: { y: 95 }, hearts: { y: 95 }, coins: { y: 105 },
  warp: { y: -10, area: { r: 30 } }, petals: fromTop, glitter: fill, debris: { y: 100 }, splash: { y: 105 },
  trail: { y: 0 },
};
const bursts = new Set(['explosion', 'coins', 'debris', 'splash']);

Object.keys(place).forEach((name, i) => {
  const col = i % COLS;
  const row = Math.floor(i / COLS);
  const cell = CV.group({ x: CW * col + CW / 2, y: CH * row + CH / 2, layer: 'fx' });
  cell.clip = { x: -CW / 2 + 6, y: -CH / 2 + 6, w: CW - 12, h: CH - 12, r: 18 };
  cell.add(CV.node(() => D.roundRect(-CW / 2 + 6, -CH / 2 + 6, CW - 12, CH - 12, 18, { fill: '#0c0f1d' })));

  const e = cell.add(CV.particles(name, { x: 0, ...place[name], scale: S, autoStart: !bursts.has(name) }));
  if (bursts.has(name)) {
    CV.after(0.25 + col * 0.12, () => {
      e.burst();
      CV.every(1.6, () => e.burst());
    });
  }
  if (name === 'trail') {
    // a comet looping a figure-eight leaves the trail behind
    e.update = (dt, t) => {
      e.x = Math.cos(t * 2.1) * 95;
      e.y = Math.sin(t * 4.2) * 55 - 10;
    };
  }
  cell.add(CV.node(() => {
    D.text(name, 0, CH / 2 - 28, { size: 24, weight: 700, align: 'center', color: 'rgba(255,255,255,0.88)', shadow: { color: '#000', blur: 6, y: 1 } });
  }));
});

// 24th cell: the API in one line
CV.node(() => {
  const x = CW * 5 + CW / 2;
  const y = CH * 3 + CH / 2;
  D.roundRect(x - CW / 2 + 6, y - CH / 2 + 6, CW - 12, CH - 12, 18, { fill: '#121735', stroke: 'rgba(255,255,255,0.12)', lineWidth: 2 });
  D.text("CV.particles('fire',\n  { x, y })", x, y - 10, { font: CV.fonts.stacks.mono, size: 24, align: 'center', color: '#9fb4ff', lineHeight: 1.5 });
  D.text('23 presets', x, y + CH / 2 - 28, { size: 24, weight: 700, align: 'center' });
}, { layer: 'ui' });
