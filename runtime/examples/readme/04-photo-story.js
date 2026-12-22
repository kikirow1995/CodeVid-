// Photo story from generated images (assets: forest.jpg, cabin.jpg, lake.jpg, vo-cabin.mp3)
CV.stage({ aspect: '16:9' });
CV.movie({
  style: 'cinematic',                         // letterbox, film grade and grain
  music: { mood: 'calm', genre: 'piano', volume: 0.6 },
  ambience: 'forest',
  transition: { type: 'crossfade', duration: 1.2 },
  scenes: [
    {
      duration: 5,
      background: { image: 'forest.jpg', kenBurns: { from: { scale: 1.15, x: -60 }, to: { scale: 1 } } },
      elements: [{ type: 'title', text: 'The Long Way North', subtitle: 'a travel diary', layout: 'lower' }],
    },
    {
      background: { image: 'cabin.jpg' },     // default Ken Burns: a slow push-in
      voice: [{ text: 'We found the cabin just before dark.', asset: 'vo-cabin.mp3' }],
      ambience: 'night',
    },
    {
      duration: 6,
      background: { image: 'lake.jpg', kenBurns: { to: { scale: 1.2, y: 40 } } },
      ambience: 'river',
      elements: [{ type: 'text', text: 'Day 3 · Lake Inari', x: 'left', y: '82%', style: { size: 52, effect: 'fade' } }],
    },
  ],
});
