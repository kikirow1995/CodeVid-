import { describe, expect, it } from 'vitest';
import { DEFAULT_EXPORT_PREFS, estimateBytes, etaLabel, exportDims, formatHint, formatName, missingSound, sanitizePrefs } from './export-utils';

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
    const base = { container: 'auto', method: 'smooth', mp4: true, mov: false, inClaudeApp: false, realtimeOk: true } as const;
    expect(formatHint(base)).toMatch(/^MP4 plays everywhere/);
    expect(formatHint({ ...base, mp4: null })).toMatch(/^MP4 plays everywhere/);
    expect(formatHint({ ...base, container: 'webm' })).toMatch(/^WebM/);
    expect(formatHint({ ...base, mp4: false })).toMatch(/you’ll get WebM/);
    expect(formatHint({ ...base, container: 'mp4', mp4: false })).toMatch(/Try the other method/);
    expect(formatHint({ ...base, mov: true })).toMatch(/Photos and most apps open it/);
    expect(formatHint({ ...base, mov: true, inClaudeApp: true })).toMatch(/Claude can’t save.*Pick Real-time/);
    expect(formatHint({ ...base, mov: true, inClaudeApp: true, realtimeOk: false })).toMatch(/Turn off “Include audio”/);
  });
});
