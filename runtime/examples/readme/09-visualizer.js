// Music visualizer: generative track, analyser bands, beat-synced pulses and bursts
CV.stage({ background: '#07070d' });
CV.duration(16);
CV.fx.use(['bloom', { name: 'vignette', amount: 0.5 }, 'grain']);
const track = CV.audio.music({ genre: 'house', mood: 'uplifting', bpm: 124, duration: 16, seed: 3, intensity: 0.3 });
track.onBar((bar) => { track.intensity = Math.min(1, 0.3 + bar * 0.1); });   // builds up, next bar
const sparks = CV.particles('sparks', { x: 960, y: 540, autoStart: false });
track.onBeat((beat) => { if (beat % 4 === 0) sparks.burst(40); });          // deterministic callbacks

CV.onDraw((ctx, t) => {
  const bands = CV.audio.analyser.bands(48);     // estimates: identical in preview and export
  const level = CV.audio.analyser.level('music');
  const pulse = 1 - CV.math.fract(track.beat);    // 1 on each beat, fades to 0
  CV.draw.circle(960, 540, 150 + level * 120 + pulse * 30, { fill: '#ff2a6d', glow: { color: '#ff2a6d', blur: 60 } });
  bands.forEach((v, i) => {
    const a = (i / bands.length) * CV.math.TAU + t * 0.2;
    const r0 = 250, r1 = r0 + 30 + v * 300;
    CV.draw.line(960 + Math.cos(a) * r0, 540 + Math.sin(a) * r0, 960 + Math.cos(a) * r1, 540 + Math.sin(a) * r1,
      { stroke: `hsl(${190 + i * 3}, 90%, 62%)`, lineWidth: 14, lineCap: 'round' });
  });
  CV.draw.text(`${track.bpm} BPM · ${track.section}`, 960, 990, { align: 'center', size: 40, color: '#9aa4c7' });
});
