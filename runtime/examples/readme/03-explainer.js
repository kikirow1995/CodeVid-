// Narrated explainer: CV.movie with characters, a chart and captions (16:9)
CV.stage({ aspect: '16:9' });
CV.movie({
  style: 'cartoon',
  music: { mood: 'playful', volume: 0.5 },
  scenes: [
    {
      background: { sky: 'day' },
      elements: [
        { id: 'ava', type: 'character', x: 560, action: 'wave',
          character: { species: 'human', hair: { style: 'ponytail', color: '#3b2314' }, outfit: { top: '#ff5e5b' } } },
        { type: 'title', text: 'Why do cats purr?', layout: 'upper' },
      ],
      // Give every line a generated speech asset ({ text, asset: 'vo-1.mp3' }) so the voice exports.
      voice: [{ text: 'Ever wondered why cats purr?', speaker: 'ava' }],
    },
    {
      background: { gradient: ['#fff4d6', '#ffd6a5'] },
      transition: { type: 'wipeLeft', duration: 0.6 },
      elements: [
        { id: 'tom', type: 'character', x: 1500, expression: 'happy', character: { species: 'cat', outfit: { accessory: 'bow' } } },
        { type: 'bars', title: 'When cats purr', x: 700, data: [
          { label: 'Happy', value: 62 }, { label: 'Hurt', value: 21 }, { label: 'Hungry', value: 17 } ] },
      ],
      voice: [{ text: 'Mostly when they are happy, but also to calm down when they are hurt.', speaker: 'tom' }],
    },
    {
      background: { pattern: 'dots', colors: ['#2b2d42', '#3d405b'] },
      elements: [
        { type: 'title', text: 'Purring heals', subtitle: '25–150 Hz vibrations help bones mend' },
        { type: 'particles', preset: 'hearts' },
      ],
      voice: [{ text: 'Scientists think the vibrations even help their bones heal.' }],
      sfx: [{ name: 'chime', at: 0.4 }],
    },
  ],
});
