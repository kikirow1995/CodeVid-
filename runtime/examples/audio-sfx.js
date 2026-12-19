// audio-sfx — every procedural sound effect, one every 0.26 s, with a live spectrum and level
// meter driven by CV.audio.analyser (deterministic estimates: the export matches the preview).
CV.stage({ background: '#0b0d14' });

const NAMES = [
  'whoosh', 'swoosh', 'swish', 'impact', 'hit', 'punch', 'explosion', 'boom', 'laser',
  'zap', 'coin', 'pickup', 'powerup', 'jump', 'land', 'step', 'click', 'pop', 'bubble',
  'blip', 'select', 'error', 'success', 'fail', 'riser', 'drop', 'thunder', 'glass',
  'bell', 'chime', 'magic', 'sparkle', 'heartbeat', 'alarm', 'engine', 'door', 'typing',
  'camera', 'notification', 'sword', 'shield', 'hurt', 'death', 'levelup', 'countdown',
  'drumroll', 'cymbal', 'splash', 'wind-gust', 'tick', 'gong',
];
const T0 = 0.4;
const STEP = 0.26;
CV.duration(T0 + NAMES.length * STEP + 3);

// Schedule the whole sequence up front: `at` is clock time, so pausing, seeking and the
// frame-stepped export all hear exactly the same thing.
NAMES.forEach((name, i) => CV.audio.sfx(name, { at: T0 + i * STEP, pan: ((i % 9) - 4) / 8 }));

const D = CV.draw;
const COLS = 9;
const CW = 190;
const CH = 92;
const GX = (1920 - COLS * CW) / 2;
const GY = 150;

CV.onDraw((ctx, t) => {
  D.sky(['#0b0d14', '#12162a']);
  D.text('51 procedural sound effects', 960, 80, { size: 54, weight: 800, color: '#ffffff', align: 'center' });
  const current = Math.floor((t - T0) / STEP);
  NAMES.forEach((name, i) => {
    const x = GX + (i % COLS) * CW;
    const y = GY + Math.floor(i / COLS) * CH;
    const age = t - (T0 + i * STEP);
    const hot = age >= 0 && age < 0.6 ? 1 - age / 0.6 : 0;
    D.roundRect(x + 6, y + 6, CW - 12, CH - 12, 16, {
      fill: hot > 0 ? `rgba(255, 196, 92, ${0.25 + 0.6 * hot})` : i < current ? '#1b2140' : '#151a30',
      stroke: i === current ? '#ffc45c' : 'rgba(255,255,255,0.08)',
      lineWidth: 3,
    });
    D.text(name, x + CW / 2, y + CH / 2 + 2, { size: 26, weight: 700, color: hot > 0.3 ? '#14121f' : '#cfd6ff', align: 'center', baseline: 'middle' });
  });

  // Spectrum (32 log bands) and the overall level.
  const bands = CV.audio.analyser.bands(32);
  const bw = 1200 / bands.length;
  bands.forEach((v, i) => {
    const h = 8 + v * 230;
    D.roundRect(360 + i * bw + 3, 1030 - h, bw - 6, h, 6, { fill: `hsl(${200 + i * 4}, 90%, ${45 + v * 25}%)` });
  });
  const level = CV.audio.analyser.level();
  D.roundRect(1620, 1030 - level * 230, 60, level * 230 + 8, 8, { fill: CV.audio.analyser.beat() ? '#ffffff' : '#ffc45c' });
  D.text('level', 1650, 1062, { size: 22, color: '#8890b8', align: 'center' });
});
