// Movie composer pure logic: spec normalisation (tolerant of AI-written specs), timeline layout,
// frame → scene/transition mapping and audio duration sniffing. No canvas rendering.
import { describe, expect, it } from 'vitest';
import { coordOf, textAnchorOf } from './composer/coords';
import { audioDuration } from './composer/media';
import { makeTheme } from './composer/theme';
import { normalizeMovie } from './composer/spec';
import { MAX_AUTO_SCENE, frameScenes, layoutMovie, sceneWindow, walkEnd, type FrameScenes } from './composer/timeline';
import { estimateSpeech } from './character/speech';
import { createWarn } from './util/validate';

function collect() {
  const messages: string[] = [];
  const warn = createWarn((m) => messages.push(m), '[CV]');
  return { messages, warn };
}

const dur = (line: { text: string }) => estimateSpeech(line.text);
const frame = (): FrameScenes => ({ to: -1, from: -2, p: 0, nominal: -1 });

describe('normalizeMovie', () => {
  it('turns a missing or broken spec into a title card instead of throwing', () => {
    const { messages, warn } = collect();
    const m = normalizeMovie(undefined, warn);
    expect(m.scenes.length).toBe(1);
    expect(messages.length).toBeGreaterThan(0);
    const m2 = normalizeMovie({ scenes: 'nope' }, warn);
    expect(m2.scenes.length).toBe(1);
  });

  it('warns once per distinct problem', () => {
    const { messages, warn } = collect();
    normalizeMovie({ scenes: [{ elements: [{ type: 'wat' }, { type: 'wat' }] }], wibble: 1 }, warn);
    normalizeMovie({ scenes: [{ elements: [{ type: 'wat' }] }], wibble: 2 }, warn);
    const wat = messages.filter((m) => m.includes('"wat"'));
    const wib = messages.filter((m) => m.includes('wibble'));
    expect(wat.length).toBe(1);
    expect(wib.length).toBe(1);
  });

  it('accepts aliases, guesses element types and reads flat animate entries', () => {
    const { warn } = collect();
    const m = normalizeMovie(
      {
        scenes: [
          {
            bg: '#123456',
            narration: ['Hello there.', { text: 'Second line', speaker: 'bob' }],
            items: [
              { type: 'heading', text: 'Hi' },
              { name: 'Ada', role: 'Engineer' },
              { data: [{ label: 'a', value: 1 }] },
              { type: 'circle', r: 40 },
              { type: 'char', character: {}, animate: [{ at: 2, action: 'wave' }, { at: 1, x: 300, duration: 0.5 }] },
            ],
          },
        ],
      },
      warn,
    );
    const sc = m.scenes[0];
    expect(sc.background).toEqual({ kind: 'color', color: '#123456' });
    expect(sc.voice.map((v) => v.text)).toEqual(['Hello there.', 'Second line']);
    expect(sc.voice[1].speaker).toBe('bob');
    expect(sc.elements.map((e) => e.type)).toEqual(['title', 'lowerThird', 'bars', 'shape', 'character']);
    expect(sc.elements[3].raw.shape).toBe('circle');
    const anim = sc.elements[4].animate;
    expect(anim.map((a) => a.at)).toEqual([1, 2]);
    expect(anim[0].keys).toEqual(['x']);
    expect(anim[1].keys).toEqual(['action']);
    expect(anim[1].values).toEqual(['wave']);
  });

  it('normalises backgrounds: gradients in degrees, skies with ground, unknown values', () => {
    const { messages, warn } = collect();
    const m = normalizeMovie(
      {
        scenes: [
          { background: { gradient: ['#000', '#fff'], angle: 90 } },
          { background: { sky: 'sunrise', ground: 'sand' } },
          { background: { sky: 'day', ground: true } },
          { background: 'none' },
          { background: 'plaid' },
        ],
      },
      warn,
    );
    const [g, s, d, n, bad] = m.scenes.map((x) => x.background);
    expect(g && g.kind === 'gradient' && Math.abs(g.angle - Math.PI / 2) < 1e-9).toBe(true);
    expect(s).toMatchObject({ kind: 'sky', sky: 'dawn', ground: '#e4c78e' });
    expect(d && d.ground).toBeTruthy();
    expect(n).toEqual({ kind: 'none' });
    expect(bad).toBeNull();
    expect(messages.some((x) => x.includes('plaid'))).toBe(true);
  });

  it('resolves transitions and captions settings', () => {
    const { warn } = collect();
    const m = normalizeMovie({ transition: 'wipe-left', captions: { position: 'top' }, scenes: [{}, { transition: { type: 'Circle In', duration: 2 } }] }, warn);
    expect(m.transition.type).toBe('wipeLeft');
    expect(m.captions).toBe(true);
    expect(m.captionStyle).toEqual({ position: 'top' });
    expect(m.scenes[1].transition).toEqual({ type: 'circleIn', duration: 2 });
    expect(normalizeMovie({ captions: false, scenes: [{}] }, warn).captions).toBe(false);
  });

  it('suffixes duplicate scene ids', () => {
    const { warn } = collect();
    const m = normalizeMovie({ scenes: [{ id: 'a' }, { id: 'a' }] }, warn);
    expect(new Set(m.scenes.map((s) => s.id)).size).toBe(2);
  });
});

describe('layoutMovie', () => {
  it('times scenes from their voice lines (+0.8 s, min 3 s) and sequences lines with gaps', () => {
    const { warn } = collect();
    const m = normalizeMovie(
      {
        scenes: [
          { voice: [{ text: 'One two three four five six seven eight nine ten eleven twelve.' }, { text: 'And more words here to say.' }] },
          { elements: [{ type: 'title', text: 'Short' }] },
          { duration: 5, voice: [{ text: 'Hi.', at: 1 }] },
        ],
      },
      warn,
    );
    const total = layoutMovie(m, dur, warn);
    const [a, b, c] = m.scenes;
    const l0 = a.voice[0];
    const l1 = a.voice[1];
    expect(l0.start).toBeCloseTo(0.4);
    expect(l1.start).toBeCloseTo(l0.start + l0.duration + 0.25);
    expect(a.duration).toBeCloseTo(l1.start + l1.duration + 0.8);
    expect(b.duration).toBe(3);
    expect(c.duration).toBe(5);
    expect(b.start).toBeCloseTo(a.end);
    expect(total).toBeCloseTo(c.end);
  });

  it('clamps transitions to half the shorter neighbour and only plays an explicit intro', () => {
    const { warn } = collect();
    const m = normalizeMovie({ transition: { type: 'fade', duration: 3 }, scenes: [{ duration: 3 }, { duration: 4 }, { duration: 4, transition: 'cut' }] }, warn);
    layoutMovie(m, dur, warn);
    expect(m.scenes[0].tIn).toBeNull();
    expect(m.scenes[1].tIn).toEqual({ type: 'fade', duration: 1.5 });
    expect(m.scenes[2].tIn).toBeNull();
  });

  it('warns when lines overrun an explicit duration', () => {
    const { messages, warn } = collect();
    const m = normalizeMovie({ scenes: [{ duration: 1, voice: ['This line is far too long to fit into one second of screen time.'] }] }, warn);
    layoutMovie(m, dur, warn);
    expect(messages.some((x) => x.includes('cut off'))).toBe(true);
  });
});

describe('positions', () => {
  const frame = { W: 1920, H: 1080, top: 0, bottom: 1080, floor: 972 };
  it('reads numbers, pixel strings, percentages and named anchors', () => {
    expect(coordOf(300, 'x', frame)).toBe(300);
    expect(coordOf('300px', 'x', frame)).toBe(300);
    expect(coordOf('25%', 'x', frame)).toBe(480);
    expect(coordOf('50%', 'y', frame)).toBe(540);
    expect(coordOf('right', 'x', frame)).toBe(1440);
    expect(coordOf('Middle', 'y', frame)).toBe(540);
    expect(coordOf('floor', 'y', frame)).toBe(972);
    expect(coordOf('Ground', 'y', frame)).toBe(972);
    expect(coordOf('far', 'x', frame)).toBeUndefined();
    expect(coordOf(NaN, 'x', frame)).toBeUndefined();
    expect(coordOf({}, 'y', frame)).toBeUndefined();
    expect(textAnchorOf('left')).toBe('left');
    expect(textAnchorOf('center')).toBeUndefined();
  });

  it('stands characters above the captions', () => {
    expect(makeTheme(undefined, 1920, 1080).floor).toBe(972);
    expect(makeTheme(undefined, 1920, 1080, false, 880).floor).toBeLessThan(880);
    // Portrait captions sit high, above the phone app's own buttons: the floor is higher still.
    expect(makeTheme(undefined, 1080, 1920, false, 1500).floor).toBeCloseTo(1344);
  });

  it('keeps named y anchors inside a letterbox band', () => {
    const lb = { W: 1920, H: 1080, top: 138, bottom: 942, floor: 1080 * 0.9 };
    const top = coordOf('top', 'y', lb) as number;
    const bottom = coordOf('bottom', 'y', lb) as number;
    expect(top).toBeGreaterThan(138);
    expect(bottom).toBeLessThan(942);
  });
});

describe('scene length from elements', () => {
  it('estimates chained walks so a content-timed scene does not cut them', () => {
    const { warn } = collect();
    const m = normalizeMovie({ scenes: [{ elements: [{ type: 'character', character: {}, x: 200, walkTo: [{ x: 900 }, { x: 1700, run: true }] }] }] }, warn);
    const el = m.scenes[0].elements[0];
    const end = walkEnd(el);
    // 700 units walking at 0.78 × 360 u/s, then 800 running at 2 × 360 u/s, + 0.6 s settle.
    expect(end).toBeCloseTo(700 / (0.78 * 360) + 800 / 720 + 0.6, 3);
    layoutMovie(m, dur, warn);
    expect(m.scenes[0].duration).toBeGreaterThanOrEqual(end);
  });

  it('caps absurd element times and warns about elements that never show', () => {
    const { messages, warn } = collect();
    const m = normalizeMovie({ scenes: [{ elements: [{ type: 'title', text: 'Stay', out: 999 }] }, { elements: [{ type: 'title', text: 'Late', in: 500 }], duration: 4 }] }, warn);
    layoutMovie(m, dur, warn);
    expect(m.scenes[0].duration).toBe(MAX_AUTO_SCENE);
    expect(m.scenes[1].duration).toBe(4);
    expect(messages.some((x) => x.includes('capped'))).toBe(true);
    expect(messages.some((x) => x.includes('never show'))).toBe(true);
  });

  it('lifts flat text style onto the element style', () => {
    const { warn } = collect();
    const m = normalizeMovie({ scenes: [{ elements: [{ type: 'text', text: 'Hi', fontSize: 90, color: '#ff0000', style: { align: 'left' } }] }] }, warn);
    expect(m.scenes[0].elements[0].raw.style).toEqual({ align: 'left', size: 90, color: '#ff0000' });
  });
});

describe('frameScenes', () => {
  const { warn } = collect();
  const m = normalizeMovie({ transition: { type: 'crossfade', duration: 1 }, scenes: [{ duration: 4, transition: 'fade' }, { duration: 4 }, { duration: 4 }] }, warn);
  layoutMovie(m, dur, warn);
  m.scenes[0].tIn = { type: 'fade', duration: 1 };

  it('maps time to single scenes and centred transition windows', () => {
    const f = frame();
    frameScenes(m.scenes, 2, f);
    expect(f).toMatchObject({ to: 0, from: -2, nominal: 0 });
    frameScenes(m.scenes, 3.75, f);
    expect(f.from).toBe(0);
    expect(f.to).toBe(1);
    expect(f.p).toBeCloseTo(0.25);
    expect(f.nominal).toBe(0);
    frameScenes(m.scenes, 4.25, f);
    expect(f).toMatchObject({ from: 0, to: 1, nominal: 1 });
    expect(f.p).toBeCloseTo(0.75);
    frameScenes(m.scenes, 20, f);
    expect(f).toMatchObject({ to: 2, from: -2, nominal: 2 });
  });

  it('plays the first scene in from black', () => {
    const f = frame();
    frameScenes(m.scenes, 0.5, f);
    expect(f.from).toBe(-1);
    expect(f.p).toBeCloseTo(0.5);
  });

  it('reports scene windows including half transitions', () => {
    expect(sceneWindow(m.scenes, 1)).toEqual({ start: 3.5, end: 8.5 });
  });
});

// ── audio header sniffing ─────────────────────────────────────────────────────

function wav(seconds: number, rate = 8000): ArrayBuffer {
  const dataLen = Math.round(seconds * rate) * 2;
  const b = new ArrayBuffer(44 + dataLen);
  const v = new DataView(b);
  const s = (o: number, str: string) => [...str].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  s(0, 'RIFF');
  v.setUint32(4, 36 + dataLen, true);
  s(8, 'WAVE');
  s(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  s(36, 'data');
  v.setUint32(40, dataLen, true);
  return b;
}

/** CBR MPEG-1 Layer III, 128 kbps, 44.1 kHz: 417-byte frames of 1152 samples. */
function mp3(frames: number): ArrayBuffer {
  const size = 417;
  const u = new Uint8Array(frames * size);
  for (let i = 0; i < frames; i++) {
    u[i * size] = 0xff;
    u[i * size + 1] = 0xfb;
    u[i * size + 2] = 0x90;
    u[i * size + 3] = 0x64;
  }
  return u.buffer;
}

function mp4(seconds: number): ArrayBuffer {
  const timescale = 1000;
  const mvhd = new Uint8Array(8 + 100);
  const dv = new DataView(mvhd.buffer);
  dv.setUint32(0, mvhd.length);
  mvhd.set([0x6d, 0x76, 0x68, 0x64], 4); // mvhd
  dv.setUint32(20, timescale);
  dv.setUint32(24, Math.round(seconds * timescale));
  const moov = new Uint8Array(8 + mvhd.length);
  new DataView(moov.buffer).setUint32(0, moov.length);
  moov.set([0x6d, 0x6f, 0x6f, 0x76], 4); // moov
  moov.set(mvhd, 8);
  const ftyp = new Uint8Array([0, 0, 0, 16, 0x66, 0x74, 0x79, 0x70, 0x4d, 0x34, 0x41, 0x20, 0, 0, 0, 0]);
  const out = new Uint8Array(ftyp.length + moov.length);
  out.set(ftyp, 0);
  out.set(moov, ftyp.length);
  return out.buffer;
}

describe('audioDuration', () => {
  it('reads WAV durations exactly', () => {
    expect(audioDuration(wav(2.5))).toBeCloseTo(2.5, 3);
  });

  it('reads CBR MP3 durations from frame headers', () => {
    const d = audioDuration(mp3(100));
    expect(d).toBeDefined();
    expect(d as number).toBeCloseTo((100 * 1152) / 44100, 1);
  });

  it('reads MP4/M4A durations from mvhd', () => {
    expect(audioDuration(mp4(3.25))).toBeCloseTo(3.25, 3);
  });

  it('returns undefined for unknown or broken data', () => {
    expect(audioDuration(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]).buffer)).toBeUndefined();
    expect(audioDuration(undefined)).toBeUndefined();
    expect(audioDuration(new ArrayBuffer(0))).toBeUndefined();
  });
});
