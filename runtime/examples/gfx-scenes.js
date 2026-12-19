// gfx-scenes — CV.scenes: three scenes that auto-advance (duration → next) with transitions,
// scene-owned nodes (destroyed on exit), a per-scene background pass, and karaoke captions on top.
CV.stage({ background: '#05060d' });
CV.duration(11);

const D = CV.draw;
const now = () => CV.clock.time;

// ── 1. title ──
CV.scenes.define('title', {
  duration: 3.6,
  next: 'cards',
  background() {
    D.sky(['#0b0f33', '#251a5e', '#5a2a7c']);
    D.vignette(0.55);
  },
  enter() {
    CV.particles('stars');
    CV.text.create('Scenes', { y: 450, effect: 'pop', by: 'char', size: 210, weight: 900, idle: 'float', glow: { color: '#a98bff', blur: 30 } });
    CV.text.create('three acts · one script', { y: 600, effect: 'fade', by: 'word', size: 56, weight: 500, color: '#d6ccff', at: now() + 0.6 });
  },
});

// ── 2. cards (enters with its own transition: a wipe) ──
const CARDS = [
  { title: 'enter()', body: 'build the scene', color: '#ff5d8f' },
  { title: 'update()', body: 'clock-driven logic', color: '#ffd166' },
  { title: 'draw()', body: 'immediate mode', color: '#4ecdc4' },
];
CV.scenes.define('cards', {
  duration: 3.8,
  next: 'finale',
  transition: { type: 'wipeLeft', duration: 0.7 },
  background() {
    D.sky(['#1a0f24', '#3b1d3a', '#7a3448']);
    D.vignette(0.5);
  },
  enter() {
    CARDS.forEach((c, i) => {
      const x = 480 + i * 480;
      const card = CV.shape('roundRect', { x, y: 1300, w: 400, h: 420, r: 36, layer: 'world', style: { fill: 'rgba(255,255,255,0.08)', stroke: c.color, lineWidth: 5 } });
      CV.tween(card, { y: 500 }, { at: now() + 0.15 + i * 0.12, duration: 0.9, ease: 'outBack' });
      CV.text.create(c.title, { x, y: 450, size: 64, weight: 800, color: c.color, effect: 'slideUp', by: 'char', at: now() + 0.6 + i * 0.12 });
      CV.text.create(c.body, { x, y: 560, size: 34, weight: 500, color: 'rgba(255,255,255,0.85)', effect: 'blurIn', by: 'word', at: now() + 0.9 + i * 0.12 });
    });
  },
  draw(ctx, t) {
    // scene-local time drives a progress bar
    const p = Math.min(1, t / 3.8);
    D.roundRect(480 - 200, 840, 1360, 12, 6, { fill: 'rgba(255,255,255,0.12)' });
    D.roundRect(480 - 200, 840, 1360 * p, 12, 6, { fill: '#ffd166' });
  },
});

// ── 3. finale (a fade: the scene starts at the transition's midpoint, when it becomes visible) ──
CV.scenes.define('finale', {
  transition: { type: 'fade', duration: 0.8 },
  background() {
    D.sky(['#03030a', '#0b0b22']);
  },
  enter() {
    CV.particles('confetti');
    CV.text.create("That's a wrap.", { y: 500, effect: 'neon', by: 'char', size: 150, weight: 800, color: '#ff4fd8', idle: 'glow' });
  },
});

CV.scenes.go('title');

// captions sit above everything (scenes, transitions, ui) and highlight the spoken word
CV.captions.style({ karaoke: true, highlightColor: '#ffd166' });
CV.captions.fromLines([
  { text: 'Every scene enters, updates and draws on the clock.', start: 0.4, end: 3.3 },
  { text: 'Nodes made in a scene are cleaned up when it exits.', start: 3.8, end: 7.1 },
  { text: 'Captions stay on top, karaoke included.', start: 7.9, end: 10.6 },
]);

// a tiny HUD: current scene + scene-local time
CV.node(() => {
  D.text(`${CV.scenes.current} · ${CV.scenes.time.toFixed(1)} s`, 1860, 50, { size: 26, align: 'right', font: CV.fonts.stacks.mono, color: 'rgba(255,255,255,0.6)' });
}, { layer: 'ui' });
