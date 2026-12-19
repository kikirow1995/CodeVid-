// audio-ambience — eight procedural ambience beds, crossfading every 5 s, with a couple of
// one-shot accents. Beds are seamless and seeded: the export is the same soundscape you hear.
CV.stage({ background: '#07090d' });

const BEDS = [
  { name: 'rain', hue: 210, note: 'steady rain on leaves and roofs' },
  { name: 'storm', hue: 250, note: 'heavy rain, wind and distant thunder' },
  { name: 'forest', hue: 130, note: 'birdsong, leaves, a woodpecker' },
  { name: 'ocean', hue: 190, note: 'waves rolling in and out' },
  { name: 'city', hue: 30, note: 'traffic, passing cars, a far horn' },
  { name: 'cafe', hue: 20, note: 'murmur, cups and spoons' },
  { name: 'fire', hue: 12, note: 'crackling campfire' },
  { name: 'space', hue: 270, note: 'a slow, deep drone' },
];
const SEG = 5;
const XFADE = 1.5;
CV.duration(BEDS.length * SEG + 1);

BEDS.forEach((bed, i) => {
  // Each bed fades in at its slot and fades out as the next one fades in.
  const sound = CV.audio.ambience(bed.name, { at: i * SEG, fadeIn: i === 0 ? 0.6 : XFADE });
  CV.after((i + 1) * SEG, () => sound.stop(i === BEDS.length - 1 ? 1 : XFADE));
});
// Accents on the sfx bus (scheduled on the clock like everything else).
CV.audio.sfx('thunder', { at: SEG + 1.2, volume: 0.8, pan: -0.4 });
CV.audio.sfx('wind-gust', { at: 2 * SEG + 1, volume: 0.6, pan: 0.5 });
CV.audio.sfx('engine', { at: 4 * SEG + 1.5, volume: 0.5, pan: 0.6 });
CV.audio.sfx('glass', { at: 5 * SEG + 2.5, volume: 0.35, pan: -0.3 });

const D = CV.draw;
CV.onDraw((ctx, t) => {
  const i = Math.max(0, Math.min(BEDS.length - 1, Math.floor(t / SEG)));
  const bed = BEDS[i];
  const local = t - i * SEG;
  const appear = Math.min(1, local / 0.8);
  D.sky([`hsl(${bed.hue}, 35%, 10%)`, `hsl(${bed.hue + 20}, 40%, 4%)`]);

  // A soft "wave" built from the estimated spectrum of the ambience bus.
  const bands = CV.audio.analyser.bands(64);
  const level = CV.audio.analyser.level('ambience');
  for (let layer = 0; layer < 3; layer++) {
    const pts = [];
    for (let k = 0; k <= 64; k++) {
      const v = bands[Math.min(63, k)];
      const x = (k / 64) * 1920;
      const y = 1000 - layer * 40 - v * (140 + layer * 50) - Math.sin(k * 0.35 + t * (0.8 + layer * 0.3)) * 14 * (1 + level * 3);
      pts.push([x, y]);
    }
    pts.push([1920, 1080], [0, 1080]);
    D.polygon(pts, { fill: `hsla(${bed.hue + layer * 18}, 70%, ${40 + layer * 8}%, ${0.14 + layer * 0.06})` });
  }

  D.with({ alpha: appear }, () => {
    D.text(bed.name, 960, 380, { size: 120, weight: 800, color: '#ffffff', align: 'center', baseline: 'middle' });
    D.text(bed.note, 960, 470, { size: 34, color: `hsl(${bed.hue}, 60%, 80%)`, align: 'center', baseline: 'middle' });
    D.text(`CV.audio.ambience('${bed.name}')`, 960, 540, { size: 26, color: 'rgba(255,255,255,0.55)', align: 'center', baseline: 'middle', font: 'monospace' });
  });

  // Level meter (ambience bus) and progress dots.
  D.roundRect(860, 620, 200, 10, 5, { fill: 'rgba(255,255,255,0.12)' });
  D.roundRect(860, 620, 200 * level, 10, 5, { fill: `hsl(${bed.hue}, 85%, 65%)` });
  BEDS.forEach((b, k) => D.circle(960 + (k - (BEDS.length - 1) / 2) * 34, 1010, k === i ? 9 : 6, { fill: k === i ? '#ffffff' : 'rgba(255,255,255,0.3)' }));
});
