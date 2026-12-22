// 8 s kinetic-type promo (16:9): CV.text effects + a timeline + music
CV.style.apply('cyberpunk');                 // palette, fonts, FX look, default ease
CV.stage({ aspect: '16:9' });                // design units: 1920 × 1080
CV.duration(8);
CV.audio.music({ genre: 'synthwave', mood: 'epic', duration: 8 });

const words = [['FAST', 'pop'], ['BOLD', 'glitch'], ['LOUD', 'scramble']];
words.forEach(([word, effect], i) => {
  const at = 0.3 + i * 1.3;                  // clock seconds
  CV.text.create(word, { y: 480, size: 280, weight: 900, effect, at, duration: 0.5, out: at + 1.05 });
  CV.audio.sfx('whoosh', { at, volume: 0.6 });
});

// A bar grows under the words, then shrinks away: one seekable timeline.
const bar = CV.shape('rect', { x: 960, y: 700, w: 0, h: 18 });   // fill = style accent
CV.timeline({ start: 0.3 })
  .to(bar, { w: 900 }, { duration: 0.8, ease: 'inOutCubic' })
  .to(bar, { w: 0 }, { duration: 0.4, at: 3.6 });

// Finale: words slide up one by one with a gradient fill, then float; confetti on the hit.
CV.text.create('Your story, in motion.', {
  size: 130, effect: 'slideUp', by: 'word', at: 4.6, gradient: ['#ffffff', '#ff2a6d'], idle: 'float',
});
const confetti = CV.particles('confetti', { autoStart: false });
CV.after(5.1, () => confetti.burst(160));
CV.audio.sfx('success', { at: 5.1 });
CV.captions.add('Fast. Bold. Loud.', 0.3, 4.2);
