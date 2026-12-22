import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProbeOptions } from './probe';

const support = vi.hoisted(() => ({ video: [] as string[], audio: [] as string[] }));
vi.mock('mediabunny', () => ({
  Quality: class {},
  canEncodeVideo: async (codec: string) => support.video.includes(codec),
  canEncodeAudio: async (codec: string) => support.audio.includes(codec),
}));

/** A browser that encodes just these codecs (null: it has no such encoder at all). */
function browser(video: string[] | null, audio: string[] | null) {
  support.video = video ?? [];
  support.audio = audio ?? [];
  for (const name of ['VideoEncoder', 'VideoFrame']) vi.stubGlobal(name, video ? class {} : undefined);
  for (const name of ['AudioEncoder', 'AudioData']) vi.stubGlobal(name, audio ? class {} : undefined);
}

async function pick(container: ProbeOptions['container'], audio = true) {
  const { probe } = await import('./probe');
  const r = await probe({ width: 1920, height: 1080, fps: 30, container, audio });
  return r && `${r.container} ${r.videoCodec} ${r.audioCodec}`;
}

beforeEach(() => vi.resetModules()); // support is remembered per page
afterEach(() => vi.unstubAllGlobals());

describe('probe', () => {
  it('prefers MP4 with AAC', async () => {
    browser(['avc', 'vp9', 'vp8', 'hevc'], ['aac', 'opus']);
    expect(await pick('auto')).toBe('mp4 avc aac');
    expect(await pick('mp4')).toBe('mp4 avc aac');
    expect(await pick('webm')).toBe('webm vp9 opus');
    expect(await pick('auto', false)).toBe('mp4 avc null');
  });

  it('keeps the sound where only Opus can be encoded', async () => {
    browser(['avc', 'vp9', 'vp8'], ['opus']);
    expect(await pick('auto')).toBe('webm vp9 opus');
    expect(await pick('mp4')).toBe('mp4 avc opus');
  });

  it('writes uncompressed sound into a QuickTime file without an audio encoder', async () => {
    browser(['avc', 'hevc', 'vp9'], null);
    expect(await pick('auto')).toBe('mov avc pcm-s16');
    expect(await pick('mp4')).toBe('mov avc pcm-s16');
    expect(await pick('webm')).toBe('mov avc pcm-s16');
    expect(await pick('auto', false)).toBe('mp4 avc null');
    expect(await pick('webm', false)).toBe('webm vp9 null');
  });

  it('settles for a silent file only when nothing can carry sound', async () => {
    browser(['vp9'], null);
    expect(await pick('auto')).toBe('webm vp9 null');
    browser(null, null);
    vi.resetModules();
    expect(await pick('auto')).toBeNull();
  });
});
