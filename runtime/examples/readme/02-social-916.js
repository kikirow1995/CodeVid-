// 11 s vertical social clip (9:16): CV.scenes with transitions, layout from the stage size
const stage = CV.stage({ aspect: '9:16' });   // 1080 × 1920 design units
CV.style.apply('vaporwave');
CV.duration(11);
CV.audio.music({ genre: 'lofi', mood: 'playful', duration: 11 });
const W = stage.width, H = stage.height;
const tips = ['Drink water first thing', 'Walk ten minutes after lunch', 'Phone away an hour before bed'];
const colors = ['#ff71ce', '#01cdfe', '#b967ff'];

CV.scenes.define('intro', {
  duration: 1.8, next: 'tip0',
  enter() { CV.text.create('3 tiny habits', { y: H * 0.45, size: 140, effect: 'pop', by: 'word' }); },
});
tips.forEach((tip, i) => CV.scenes.define('tip' + i, {
  duration: 2.6, next: i < 2 ? 'tip' + (i + 1) : 'outro', transition: 'slideLeft',
  background() { CV.draw.sky(['#2d1b4e', colors[i]]); },
  enter() {
    const now = CV.clock.time;
    CV.text.create(String(i + 1), { y: H * 0.32, size: 420, effect: 'drop', at: now });
    CV.text.create(tip, { y: H * 0.56, size: 92, maxWidth: W * 0.8, effect: 'slideUp', by: 'word', at: now + 0.3, duration: 0.5 });
    CV.audio.sfx('pop', { at: now + 0.1 });
  },
}));
CV.scenes.define('outro', {
  transition: { type: 'zoomIn', duration: 0.5 },
  enter() {
    CV.text.create('Save this ♥', { y: H * 0.45, size: 120, effect: 'bounce', idle: 'pulse' });
    CV.particles('hearts', { x: W / 2, y: H * 0.78 });
  },
});
CV.scenes.go('intro');
