import { describe, expect, it } from 'vitest';
import type { AudioApi } from '../api';
import { tapAudio } from './audio-tap';

class FakeTrack {
  stopped = false;
  constructor(readonly id: string) {}
  clone(): FakeTrack {
    return new FakeTrack(`${this.id}-clone`);
  }
  stop(): void {
    this.stopped = true;
  }
}

function fakeStream(tracks: FakeTrack[]): MediaStream {
  return { getAudioTracks: () => tracks, getTracks: () => tracks } as unknown as MediaStream;
}

function fakeNode(log: string[], name: string) {
  return {
    connect: (to: { name?: string }) => log.push(`${name}->${to.name ?? '?'}`),
    disconnect: () => log.push(`${name} disconnect`),
  };
}

function fakeCtx(log: string[], opts: { constantSource?: boolean } = {}) {
  const destTrack = new FakeTrack('dest');
  const ctx: Record<string, unknown> = {
    state: 'running',
    createMediaStreamDestination: () => ({ ...fakeNode(log, 'dest'), name: 'dest', stream: fakeStream([destTrack]) }),
    createMediaStreamSource: () => ({ ...fakeNode(log, 'input'), name: 'input' }),
  };
  if (opts.constantSource !== false) {
    ctx.createConstantSource = () => ({
      ...fakeNode(log, 'keep'),
      name: 'keep',
      offset: { value: 1 },
      start: () => log.push('keep start'),
      stop: () => log.push('keep stop'),
    });
  }
  return { ctx: ctx as unknown as AudioContext, destTrack };
}

function fakeAudio(ctx: AudioContext | undefined, tracks: FakeTrack[]): AudioApi {
  return { ctx, stream: fakeStream(tracks) } as unknown as AudioApi;
}

describe('tapAudio', () => {
  it('routes the mix through a kept-alive private destination', () => {
    const log: string[] = [];
    const { ctx, destTrack } = fakeCtx(log);
    const warnings: string[] = [];
    const tap = tapAudio(fakeAudio(ctx, [new FakeTrack('mix')]), (m) => warnings.push(m));
    expect(tap).not.toBeNull();
    expect(tap!.tracks).toEqual([destTrack]);
    expect(log).toEqual(['input->dest', 'keep->dest', 'keep start']);
    tap!.dispose();
    tap!.dispose(); // idempotent
    expect(log.filter((l) => l === 'keep stop')).toHaveLength(1);
    expect(log).toContain('input disconnect');
    expect(destTrack.stopped).toBe(true);
    expect(warnings).toEqual([]);
  });

  it('falls back to track clones when the graph cannot be built', () => {
    const log: string[] = [];
    const { ctx } = fakeCtx(log, { constantSource: false });
    const mix = new FakeTrack('mix');
    const tap = tapAudio(fakeAudio(ctx, [mix]), () => undefined);
    expect(tap!.tracks.map((t) => t.id)).toEqual(['mix-clone']);
    tap!.dispose();
    expect((tap!.tracks[0] as unknown as FakeTrack).stopped).toBe(true);
    expect(mix.stopped).toBe(false); // the audio module's own track is never stopped
  });

  it('warns and clones when building the graph throws', () => {
    const ctx = {
      state: 'running',
      createMediaStreamDestination: () => {
        throw new Error('boom');
      },
      createMediaStreamSource: () => ({}),
      createConstantSource: () => ({}),
    } as unknown as AudioContext;
    const warnings: string[] = [];
    const tap = tapAudio(fakeAudio(ctx, [new FakeTrack('mix')]), (m) => warnings.push(m));
    expect(tap!.tracks.map((t) => t.id)).toEqual(['mix-clone']);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('boom');
  });

  it('returns null when there is no mix to record', () => {
    expect(tapAudio(fakeAudio(undefined, []), () => undefined)).toBeNull();
    expect(tapAudio({ stream: null } as unknown as AudioApi, () => undefined)).toBeNull();
    const throwing = {
      get stream(): MediaStream {
        throw new Error('stub');
      },
    } as unknown as AudioApi;
    expect(tapAudio(throwing, () => undefined)).toBeNull();
  });

  it('skips a closed context', () => {
    const log: string[] = [];
    const { ctx } = fakeCtx(log);
    (ctx as unknown as { state: string }).state = 'closed';
    const tap = tapAudio(fakeAudio(ctx, [new FakeTrack('mix')]), () => undefined);
    expect(tap!.tracks.map((t) => t.id)).toEqual(['mix-clone']);
    expect(log).toEqual([]);
  });
});
