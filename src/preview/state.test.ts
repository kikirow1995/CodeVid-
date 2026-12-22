import { describe, expect, it } from 'vitest';
import type { FrameMessage } from '../../runtime/src/bridge-protocol';
import { MAX_ERRORS, MAX_INFO_DURATION, MAX_LOGS, addError, appendLog, initialPreviewState, reduceFrameMessage, sanitizeError, sanitizeInfo } from './state';
import { info } from './testing';

const ch = 'c1';
const reduce = (msgs: FrameMessage[], opts = {}) => msgs.reduce((s, m) => reduceFrameMessage(s, m, opts).state, initialPreviewState(false));

describe('reduceFrameMessage', () => {
  it('moves loading → running on cv:started and takes the duration from the info report', () => {
    const s = reduce([
      { type: 'cv:ready', channel: ch, info: info({ duration: undefined }) },
      { type: 'cv:started', channel: ch, info: info({ duration: 8 }) },
    ]);
    expect(s.status).toBe('running');
    expect(s.duration).toBe(8);
    expect(s.info?.version).toBe('test');
  });

  it('tracks time and marks play-state changes as urgent but plain ticks as throttleable', () => {
    const s0 = initialPreviewState(false);
    const a = reduceFrameMessage(s0, { type: 'cv:time', channel: ch, time: 1, duration: 8, playing: true, fps: 60, frame: 60 });
    expect(a.state).toMatchObject({ time: 1, duration: 8, playing: true, fps: 60 });
    expect(a.urgent).toBe(true);
    const b = reduceFrameMessage(a.state, { type: 'cv:time', channel: ch, time: 1.25, duration: 8, playing: true, fps: 59, frame: 75 });
    expect(b.urgent).toBe(false);
    const same = reduceFrameMessage(b.state, { type: 'cv:time', channel: ch, time: 1.25, duration: 8, playing: true, fps: 59, frame: 75 });
    expect(same.state).toBe(b.state);
  });

  it('stops playing at the end and tracks the audio lock', () => {
    const s = reduce([
      { type: 'cv:time', channel: ch, time: 7.9, duration: 8, playing: true, fps: 60, frame: 1 },
      { type: 'cv:ended', channel: ch },
      { type: 'cv:audio-locked', channel: ch, locked: true },
    ]);
    expect(s).toMatchObject({ playing: false, time: 8, audioLocked: true });
  });

  it('folds identical errors with a count and drops browser SyntaxErrors when acorn already reported them', () => {
    const err = (message: string, line = 3) => ({ type: 'cv:error', channel: ch, error: { message, source: 'main.js', line, kind: 'error', t: 1 } }) as FrameMessage;
    const s = reduce([err('boom'), err('boom'), err('boom', 4), err('Uncaught SyntaxError: Unexpected token')], { suppressSyntaxErrors: true });
    expect(s.errors).toHaveLength(2);
    expect(s.errors[0].count).toBe(2);
    expect(s.errors[1].line).toBe(4);
  });

  it('sanitizes untrusted frame data', () => {
    const s = reduce([
      { type: 'cv:error', channel: ch, error: 'just a string' } as unknown as FrameMessage,
      { type: 'cv:error', channel: ch, error: { message: 'x'.repeat(5000), kind: 'bogus', line: 'no' } } as unknown as FrameMessage,
      { type: 'cv:log', channel: ch, entry: { level: 'shout', text: 42 } } as unknown as FrameMessage,
      { type: 'cv:time', channel: ch, time: Number.NaN, duration: -1, playing: 'yes', fps: Infinity, frame: 0 } as unknown as FrameMessage,
    ]);
    expect(s.errors[0]).toEqual({ message: 'just a string', kind: 'error', t: 0 });
    expect(s.errors[1].message.length).toBeLessThan(2100);
    expect(s.errors[1].kind).toBe('error');
    expect(s.errors[1].line).toBeUndefined();
    expect(s.logs[0]).toEqual({ level: 'log', text: '42', t: 0 });
    expect(s).toMatchObject({ time: 0, duration: undefined, playing: false, fps: 0 });
  });
});

describe('caps', () => {
  it('keeps the first MAX_ERRORS distinct errors', () => {
    let list = [sanitizeError({ message: 'first' })];
    for (let i = 0; i < MAX_ERRORS + 10; i++) list = addError(list, sanitizeError({ message: `e${i}` }));
    expect(list).toHaveLength(MAX_ERRORS);
    expect(list[0].message).toBe('first');
  });

  it('keeps the last MAX_LOGS log lines', () => {
    let logs = appendLog([], { level: 'log', text: 'old', t: 0 });
    for (let i = 0; i < MAX_LOGS + 5; i++) logs = appendLog(logs, { level: 'info', text: `l${i}`, t: i });
    expect(logs).toHaveLength(MAX_LOGS);
    expect(logs.at(-1)!.text).toBe(`l${MAX_LOGS + 4}`);
    expect(logs.some((l) => l.text === 'old')).toBe(false);
  });
});

describe('sanitizeInfo (frame data is untrusted)', () => {
  it('turns a forged empty info into a complete, empty report instead of passing it through', () => {
    // The piece can read its boot channel and post cv:* messages itself.
    const s = reduce([{ type: 'cv:started', channel: ch, info: {} as never }]);
    expect(s.status).toBe('running');
    expect(s.info).toEqual({
      version: 'unknown',
      mode: 'interactive',
      stage: null,
      duration: undefined,
      uses: { three: false, audio: false, game: false, movie: false, fx: [], stage: false, extraCanvases: 0 },
      assetsMissing: [],
      fontsFailed: [],
    });
    // What Player.tsx and ExportSheet.tsx read no longer throws.
    expect(s.info!.uses.audio).toBe(false);
  });

  it('type-checks and bounds every field', () => {
    const forged = {
      version: { toString: () => 'x' },
      mode: 'evil',
      stage: { width: 'wide', height: 1080 },
      duration: 1e300,
      uses: { three: 'yes', audio: 1, game: true, movie: null, fx: ['bloom', 7, '', 'x'.repeat(5000)], style: 42, stage: true, extraCanvases: -3 },
      assetsMissing: 'hero.png',
      fontsFailed: Array.from({ length: 500 }, (_, i) => `f${i}`),
    };
    const info = sanitizeInfo(forged)!;
    expect(info.mode).toBe('interactive');
    expect(info.stage).toBeNull();
    expect(info.duration).toBe(MAX_INFO_DURATION);
    expect(info.uses).toMatchObject({ three: false, audio: false, game: true, movie: false, stage: true, extraCanvases: 0 });
    expect(info.uses.style).toBeUndefined();
    expect(info.uses.fx).toHaveLength(2);
    expect(info.uses.fx[1].length).toBeLessThan(400);
    expect(info.assetsMissing).toEqual([]);
    expect(info.fontsFailed).toHaveLength(50);
    expect(typeof info.version).toBe('string');
    expect(sanitizeInfo('nope')).toBeUndefined();
    expect(sanitizeInfo(null)).toBeUndefined();
  });

  it('keeps a well-formed report as it is', () => {
    const good = { version: '1.0.0', mode: 'headless' as const, stage: { width: 1920, height: 1080, aspect: 16 / 9 }, duration: 6, uses: { three: true, audio: true, game: false, movie: false, fx: ['bloom'], style: 'noir', stage: true, extraCanvases: 1 }, assetsMissing: ['a.png'], fontsFailed: [] };
    expect(sanitizeInfo(good)).toEqual(good);
  });

  it('does not let a forged duration reach the timeline', () => {
    const s = reduce([{ type: 'cv:ready', channel: ch, info: { duration: 'long' } as never }]);
    expect(s.duration).toBeUndefined();
  });
});
