import { describe, expect, it } from 'vitest';
import { LIMITS, RECORD_DEFAULTS, frameCount, resolveDuration, resolveRecordOptions } from './options';
import { baseMime, mimePreference, pickRecorderMime } from './mime';
import { ProgressReporter, type RecordStage } from './progress';

const collect = () => {
  const warnings: string[] = [];
  return { warnings, warn: (m: string) => warnings.push(m) };
};

describe('resolveRecordOptions', () => {
  it('applies the bridge-protocol defaults', () => {
    const { warn, warnings } = collect();
    const r = resolveRecordOptions(undefined, {}, warn);
    expect(r).toEqual({ method: 'smooth', fps: 30, height: 1080, duration: 10, includeAudio: true, container: 'auto' });
    expect(warnings).toEqual([]);
  });

  it('takes duration from the request, then CV.duration, then the hint', () => {
    const { warn } = collect();
    expect(resolveRecordOptions({ duration: 4 }, { clockDuration: 8, durationHint: 6 }, warn).duration).toBe(4);
    expect(resolveRecordOptions({}, { clockDuration: 8, durationHint: 6 }, warn).duration).toBe(8);
    expect(resolveRecordOptions({}, { durationHint: 6 }, warn).duration).toBe(6);
    expect(resolveRecordOptions({}, {}, warn).duration).toBe(RECORD_DEFAULTS.duration);
  });

  it('falls back and warns once per bad value from AI-written code', () => {
    const { warn, warnings } = collect();
    const r = resolveRecordOptions(
      { method: 'fast' as never, fps: -3, height: Number.NaN, duration: 'long' as never, container: 'avi' as never, videoBitrate: 0 },
      { clockDuration: 5 },
      warn,
    );
    expect(r.method).toBe('smooth');
    expect(r.fps).toBe(30);
    expect(r.height).toBe(1080);
    expect(r.duration).toBe(5);
    expect(r.container).toBe('auto');
    expect(r.videoBitrate).toBeUndefined();
    expect(warnings.length).toBe(6);
  });

  it('clamps to limits and keeps heights even', () => {
    const { warn, warnings } = collect();
    const r = resolveRecordOptions({ fps: 500, height: 721, duration: 10_000, videoBitrate: 1e12 }, {}, warn);
    expect(r.fps).toBe(LIMITS.fps[1]);
    expect(r.height).toBe(722);
    expect(r.duration).toBe(LIMITS.duration[1]);
    expect(r.videoBitrate).toBe(LIMITS.bitrate[1]);
    expect(warnings.length).toBe(3);
    expect(resolveRecordOptions({ height: 10 }, {}, warn).height).toBe(LIMITS.height[0]);
  });

  it('treats includeAudio as on unless explicitly false', () => {
    const { warn } = collect();
    expect(resolveRecordOptions({ includeAudio: false }, {}, warn).includeAudio).toBe(false);
    expect(resolveRecordOptions({ includeAudio: undefined as never }, {}, warn).includeAudio).toBe(true);
  });

  it('resolveDuration ignores non-positive values', () => {
    const { warn } = collect();
    expect(resolveDuration(0, 3, undefined, warn)).toBe(3);
    expect(resolveDuration(undefined, Number.POSITIVE_INFINITY, 7, warn)).toBe(7);
  });

  it('frameCount rounds and never returns 0', () => {
    expect(frameCount(4, 30)).toBe(120);
    expect(frameCount(1 / 3, 30)).toBe(10);
    expect(frameCount(0.001, 30)).toBe(1);
  });
});

describe('MediaRecorder mime selection', () => {
  it('prefers H.264/AAC MP4, then WebM', () => {
    expect(mimePreference('auto')[0]).toBe('video/mp4;codecs=avc1.640028,mp4a.40.2');
    expect(mimePreference('webm')[0]).toBe('video/webm;codecs=vp9,opus');
  });

  it('picks the first supported type', () => {
    const supported = new Set(['video/webm;codecs=vp8,opus', 'video/webm']);
    expect(pickRecorderMime('auto', { isTypeSupported: (t) => supported.has(t) })).toBe('video/webm;codecs=vp8,opus');
    expect(pickRecorderMime('auto', { isTypeSupported: () => false })).toBe('');
    expect(pickRecorderMime('auto', {})).toBe('');
    expect(pickRecorderMime('auto', undefined)).toBeNull();
  });

  it('survives engines that throw on unknown codec strings', () => {
    const r = pickRecorderMime('auto', {
      isTypeSupported: (t) => {
        if (t.includes('codecs')) throw new Error('parse');
        return t === 'video/mp4';
      },
    });
    expect(r).toBe('video/mp4');
  });

  it('baseMime strips parameters', () => {
    expect(baseMime('video/webm;codecs=vp9,opus')).toBe('video/webm');
    expect(baseMime('Video/MP4; codecs="avc1"')).toBe('video/mp4');
    expect(baseMime('')).toBe('video/webm');
  });
});

describe('ProgressReporter', () => {
  const run = (audio: boolean, steps: [RecordStage, number][]) => {
    const out: [number, RecordStage][] = [];
    const r = new ProgressReporter((p, s) => out.push([p, s]));
    r.setAudioPass(audio);
    for (const [s, p] of steps) r.report(s, p);
    return out;
  };

  it('throttles to ~2% steps and is monotonic across stages', () => {
    const steps: [RecordStage, number][] = [['preparing', 0]];
    for (let i = 1; i <= 300; i++) steps.push(['video', i / 300]);
    steps.push(['audio', 0], ['audio', 1], ['finalizing', 0], ['finalizing', 1]);
    const out = run(true, steps);
    expect(out.length).toBeLessThan(60);
    expect(out.length).toBeGreaterThan(40);
    for (let i = 1; i < out.length; i++) expect(out[i]![0]).toBeGreaterThanOrEqual(out[i - 1]![0]);
    expect(out[out.length - 1]).toEqual([1, 'finalizing']);
    expect(out.some(([, s]) => s === 'audio')).toBe(true);
  });

  it('gives the video pass most of the bar when there is no audio pass', () => {
    const out = run(false, [['video', 1]]);
    expect(out[0]![0]).toBeCloseTo(0.96, 5);
  });

  it('ignores garbage progress values', () => {
    const out = run(false, [['video', Number.NaN], ['video', -1], ['video', 2]]);
    expect(out.map(([p]) => p)).toEqual([0.02, 0.96]);
  });
});
