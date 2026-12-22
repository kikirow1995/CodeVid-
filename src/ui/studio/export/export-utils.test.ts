import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_EXPORT_PREFS, estimateBytes, etaLabel, exportDims, formatHint, formatName, missingSound, mp4Support, sanitizePrefs } from './export-utils';

describe('export utils', () => {
  it('treats quality as the short side, with even dimensions', () => {
    expect(exportDims('16:9', 1080)).toEqual({ width: 1920, height: 1080 });
    expect(exportDims('9:16', 1080)).toEqual({ width: 1080, height: 1920 });
    expect(exportDims('1:1', 720)).toEqual({ width: 720, height: 720 });
    expect(exportDims('4:5', 1080)).toEqual({ width: 1080, height: 1350 });
    const wide = exportDims('21:9', 720);
    expect(wide.height).toBe(720);
    expect(wide.width % 2).toBe(0);
  });
  it('estimates sizes in a sane range', () => {
    const mb = estimateBytes({ width: 1920, height: 1080 }, 30, 10) / 1e6;
    expect(mb).toBeGreaterThan(3);
    expect(mb).toBeLessThan(15);
    expect(estimateBytes({ width: 1920, height: 1080 }, 30, 0)).toBe(0);
  });
  it('only guesses an ETA once there is signal', () => {
    expect(etaLabel(0.01, 5000)).toBeUndefined();
    expect(etaLabel(0.5, 500)).toBeUndefined();
    expect(etaLabel(0.5, 20_000)).toBe('about 20 s left');
    expect(etaLabel(0.1, 60_000)).toBe('about 9 min left');
    expect(etaLabel(0.99, 60_000)).toBe('almost done');
    expect(etaLabel(1, 60_000)).toBeUndefined();
  });
  it('sanitizes remembered prefs', () => {
    expect(sanitizePrefs(null)).toEqual(DEFAULT_EXPORT_PREFS);
    expect(sanitizePrefs({ quality: 4000, fps: 60, method: 'realtime', container: 'gif', includeAudio: false })).toEqual({
      quality: 1080,
      fps: 60,
      method: 'realtime',
      container: 'auto',
      includeAudio: false,
    });
  });
  it('names formats', () => {
    expect(formatName('video/mp4;codecs=avc1')).toBe('MP4');
    expect(formatName('video/webm')).toBe('WebM');
    expect(formatName('video/quicktime')).toBe('MOV');
    expect(formatName('text/html')).toBe('HTML');
  });
  it('says what sound a finished video lacks', () => {
    expect(missingSound({ audio: 'included' })).toBeNull();
    expect(missingSound({ audio: 'none' })).toBeNull();
    expect(missingSound({})).toBeNull();
    expect(missingSound({ audio: 'unsupported', method: 'smooth' })?.text).toMatch(/no sound.*Real-time/);
    expect(missingSound({ audio: 'unsupported', method: 'realtime' })?.text).toMatch(/no sound.*Smooth/);
    expect(missingSound({ audio: 'included', speechMissing: true })).toMatchObject({ voice: true, text: expect.stringMatching(/Add a voice service/) });
    // No voice service can be reached from inside Claude.
    expect(missingSound({ audio: 'included', speechMissing: true }, true)?.text).toMatch(/Upload a recording/);
  });
  it('says which file the export makes, and the way out when it is no use', () => {
    const base = { container: 'auto', method: 'smooth', mp4: 'full', mov: false, inClaudeApp: false, realtimeOk: true } as const;
    expect(formatHint(base)).toMatch(/^MP4 plays everywhere/);
    expect(formatHint({ ...base, mp4: null })).toMatch(/^MP4 plays everywhere/);
    expect(formatHint({ ...base, container: 'webm' })).toMatch(/^WebM/);
    expect(formatHint({ ...base, mp4: 'none' })).toMatch(/you’ll get WebM/);
    expect(formatHint({ ...base, container: 'mp4', mp4: 'none' })).toMatch(/Try the other method/);
    // H.264 but no AAC: Auto falls back to WebM; asked for (or recorded live), the MP4 gets Opus sound.
    expect(formatHint({ ...base, mp4: 'opus' })).toMatch(/With sound.*you’ll get WebM/);
    expect(formatHint({ ...base, mp4: 'opus', container: 'mp4' })).toMatch(/may play silently/);
    expect(formatHint({ ...base, mp4: 'opus', method: 'realtime' })).toMatch(/may play silently/);
    expect(formatHint({ ...base, mov: true })).toMatch(/Photos and most apps open it/);
    expect(formatHint({ ...base, mov: true, inClaudeApp: true })).toMatch(/Claude can’t save.*Pick Real-time/);
    expect(formatHint({ ...base, mov: true, inClaudeApp: true, realtimeOk: false })).toMatch(/Turn off “Include audio”/);
  });
});

describe('mp4Support', () => {
  const o = { method: 'smooth', dims: { width: 1920, height: 1080 }, fps: 30, sound: true } as const;
  /** A browser that encodes these WebCodecs codecs and records these MediaRecorder types. */
  function browser(codecs: string[], recorder: string[] | null = []) {
    const encoder = { isConfigSupported: async ({ codec }: { codec: string }) => ({ supported: codecs.some((c) => codec.startsWith(c)) }) };
    vi.stubGlobal('VideoEncoder', encoder);
    vi.stubGlobal('AudioEncoder', encoder);
    vi.stubGlobal('MediaRecorder', recorder ? { isTypeSupported: (t: string) => recorder.includes(t) } : undefined);
  }
  afterEach(() => vi.unstubAllGlobals());

  it('needs H.264, and AAC for sound that plays everywhere', async () => {
    browser(['avc1', 'mp4a']);
    expect(await mp4Support(o)).toBe('full');
    browser(['avc1', 'opus']);
    expect(await mp4Support(o)).toBe('opus');
    expect(await mp4Support({ ...o, sound: false })).toBe('full');
    browser(['vp09', 'opus']);
    expect(await mp4Support(o)).toBe('none');
    vi.stubGlobal('VideoEncoder', undefined);
    expect(await mp4Support(o)).toBe('none');
  });

  it('in real time, takes what the recorder writes, else what a conversion can do', async () => {
    browser([], ['video/mp4;codecs=avc1.640028,mp4a.40.2']);
    expect(await mp4Support({ ...o, method: 'realtime' })).toBe('full');
    browser(['avc1', 'opus'], ['video/webm']);
    expect(await mp4Support({ ...o, method: 'realtime' })).toBe('opus');
    browser([], ['video/webm']);
    expect(await mp4Support({ ...o, method: 'realtime' })).toBe('none');
  });
});
