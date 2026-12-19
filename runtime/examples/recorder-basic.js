// recorder-basic — a 5 s animated canvas piece with sound, used to test video export.
//
//   node runtime/dev/harness.mjs runtime/examples/recorder-basic.js --mode=record --method=smooth --height=720 --fps=30 --duration=4
//   node runtime/dev/harness.mjs runtime/examples/recorder-basic.js --mode=record --method=realtime --height=720 --fps=30 --duration=4
//
// What to look for in the exported file:
//   - the readout shows the clock: in a smooth export, frame n reads t = n / fps exactly;
//   - a white ring flashes at 0.5 s, 1.5 s, 2.5 s ... together with a short beep (A/V sync);
//   - the bar at the bottom fills over the 5 s of the piece.

const stage = CV.stage({ aspect: '16:9', background: '#0d1020' });
CV.duration(5);

const W = stage.width;
const H = stage.height;
const BEEPS = [0.5, 1.5, 2.5, 3.5, 4.5];

// Deterministic scene: the same seed gives the same orbs in the preview and in every export.
const rng = CV.rng('recorder-basic');
const orbs = [];
for (let i = 0; i < 24; i++) {
  orbs.push({
    radius: rng.float(120, 420),
    speed: rng.float(0.4, 1.2) * rng.sign(),
    phase: rng.float(0, Math.PI * 2),
    size: rng.float(10, 34),
    color: `hsl(${(i * 15) % 360}, 85%, 62%)`,
  });
}

// Sounds are scheduled on the master clock, so a smooth export renders them offline at the
// same instants the flashes appear. Guarded: the piece still renders without the audio module.
try {
  BEEPS.forEach((at, i) => CV.audio.tone(i % 2 ? 660 : 880, 0.15, { at, volume: 0.5, type: 'sine' }));
  CV.audio.sfx('whoosh', { at: 0.05, volume: 0.6 });
} catch (err) {
  console.warn('recorder-basic: audio unavailable', err);
}

CV.onDraw((ctx, t) => {
  const cx = W / 2;
  const cy = H / 2;
  CV.draw.sky(['#0d1020', '#2a1446']);

  for (const o of orbs) {
    const a = o.phase + t * o.speed;
    CV.draw.circle(cx + Math.cos(a) * o.radius * 1.6, cy + Math.sin(a) * o.radius * 0.8, o.size, { fill: o.color });
  }

  // Sync marker: a ring that starts exactly on each beep.
  for (const b of BEEPS) {
    const k = (t - b) / 0.35;
    if (k >= 0 && k < 1) CV.draw.circle(cx, cy, 160 + k * 260, { stroke: '#ffffff', lineWidth: 4 + 24 * (1 - k), alpha: 1 - k });
  }

  CV.draw.text(`t = ${t.toFixed(3)} s`, cx, cy - 30, { size: 120, weight: 800, color: '#ffffff', align: 'center', baseline: 'middle' });
  CV.draw.text('CodeVid export test', cx, cy + 90, { size: 48, color: '#c9c3ff', align: 'center', baseline: 'middle' });

  CV.draw.rect(80, H - 90, W - 160, 18, { fill: 'rgba(255,255,255,0.15)' });
  CV.draw.rect(80, H - 90, (W - 160) * Math.min(1, t / 5), 18, { fill: '#7cf2c4' });
});
