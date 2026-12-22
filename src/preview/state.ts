/**
 * PreviewState reducer: pure functions from frame messages to immutable state snapshots
 * (new object on every change, so signals/memo see it). Frame data is untrusted — the piece
 * can read its boot channel — so every field is type-checked and bounded here.
 */
import type { FrameMessage, LogEntry, PreviewInfoReport, SerializedError } from '../../runtime/src/bridge-protocol';
import type { PreviewState } from '../services';

export const MAX_ERRORS = 50;
export const MAX_LOGS = 200;
const MAX_TEXT = 2000;
const MAX_STACK = 4000;

const ERROR_KINDS = new Set<SerializedError['kind']>(['error', 'unhandledrejection', 'console', 'runtime', 'timeout', 'start']);
const LOG_LEVELS = new Set<LogEntry['level']>(['log', 'info', 'warn', 'error', 'debug']);

const num = (v: unknown, fallback = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
const text = (v: unknown, max: number): string => {
  const s = typeof v === 'string' ? v : v === undefined || v === null ? '' : String(v);
  return s.length > max ? `${s.slice(0, max)}…` : s;
};

export function initialPreviewState(muted: boolean): PreviewState {
  return { status: 'idle', time: 0, duration: undefined, playing: false, fps: 0, muted, audioLocked: false, info: undefined, errors: [], logs: [], loadCount: 0 };
}

export function sanitizeError(raw: unknown): SerializedError {
  const e = (raw && typeof raw === 'object' ? raw : { message: raw }) as Partial<SerializedError>;
  const out: SerializedError = {
    message: text(e.message, MAX_TEXT) || 'Unknown error',
    kind: ERROR_KINDS.has(e.kind as SerializedError['kind']) ? (e.kind as SerializedError['kind']) : 'error',
    t: num(e.t),
  };
  if (typeof e.stack === 'string' && e.stack) out.stack = text(e.stack, MAX_STACK);
  if (typeof e.source === 'string' && e.source) out.source = text(e.source, 300);
  if (typeof e.line === 'number' && Number.isFinite(e.line)) out.line = e.line;
  if (typeof e.column === 'number' && Number.isFinite(e.column)) out.column = e.column;
  if (typeof e.count === 'number' && Number.isFinite(e.count) && e.count > 1) out.count = Math.floor(e.count);
  return out;
}

export function sanitizeLog(raw: unknown): LogEntry {
  const e = (raw && typeof raw === 'object' ? raw : { text: raw }) as Partial<LogEntry>;
  return { level: LOG_LEVELS.has(e.level as LogEntry['level']) ? (e.level as LogEntry['level']) : 'log', text: text(e.text, MAX_TEXT), t: num(e.t) };
}

export const errorKey = (e: SerializedError): string => `${e.message}\u0000${e.source ?? ''}\u0000${e.line ?? ''}`;

/** Fold identical errors (message + source + line) into one with a count; keep at most MAX_ERRORS. */
export function addError(list: readonly SerializedError[], e: SerializedError): SerializedError[] {
  const key = errorKey(e);
  const i = list.findIndex((x) => errorKey(x) === key);
  if (i >= 0) {
    const next = list.slice();
    next[i] = { ...list[i], count: (list[i].count ?? 1) + (e.count ?? 1) };
    return next;
  }
  // The first errors are usually the root cause: keep those when the list is full.
  if (list.length >= MAX_ERRORS) return list as SerializedError[];
  return [...list, e];
}

export function appendLog(list: readonly LogEntry[], entry: LogEntry): LogEntry[] {
  const next = list.length >= MAX_LOGS ? list.slice(list.length - MAX_LOGS + 1) : list.slice();
  next.push(entry);
  return next;
}

const MAX_NAMES = 50;
const MAX_NAME = 300;
/** Longest timeline the UI accepts from the frame (seconds). */
export const MAX_INFO_DURATION = 24 * 3600;
const MAX_STAGE_PX = 16384;
const BOOT_MODES = new Set<PreviewInfoReport['mode']>(['interactive', 'headless', 'record']);

const flag = (v: unknown): boolean => v === true;
const positive = (v: unknown, max: number): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.min(v, max) : undefined);
const names = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x !== '').slice(0, MAX_NAMES).map((x) => text(x, MAX_NAME)) : [];
const record = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});

/**
 * The runtime's info report, every field type-checked and bounded (a missing or malformed field
 * gets its empty value), or undefined when it is not an object at all.
 */
export function sanitizeInfo(raw: unknown): PreviewInfoReport | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as Record<string, unknown>;
  const u = record(r.uses);
  const s = record(r.stage);
  const width = positive(s.width, MAX_STAGE_PX);
  const height = positive(s.height, MAX_STAGE_PX);
  const uses: PreviewInfoReport['uses'] = {
    three: flag(u.three),
    audio: flag(u.audio),
    game: flag(u.game),
    movie: flag(u.movie),
    fx: names(u.fx),
    stage: flag(u.stage),
    extraCanvases: Math.floor(positive(u.extraCanvases, 1000) ?? 0),
  };
  if (typeof u.style === 'string' && u.style) uses.style = text(u.style, 60);
  return {
    version: text(r.version, 60) || 'unknown',
    mode: BOOT_MODES.has(r.mode as PreviewInfoReport['mode']) ? (r.mode as PreviewInfoReport['mode']) : 'interactive',
    stage: width && height ? { width, height, aspect: positive(s.aspect, MAX_STAGE_PX) ?? width / height } : null,
    duration: positive(r.duration, MAX_INFO_DURATION),
    uses,
    assetsMissing: names(r.assetsMissing),
    fontsFailed: names(r.fontsFailed),
  };
}

export interface ReduceOptions {
  /** The host already reported precise syntax errors from acorn: drop the browser's vaguer SyntaxError reports. */
  suppressSyntaxErrors?: boolean;
}

export interface Reduced {
  state: PreviewState;
  /** Notify listeners now instead of throttling (status, play state, errors). */
  urgent: boolean;
}

/** Apply one frame message. Returns the same state object when nothing changed. */
export function reduceFrameMessage(s: PreviewState, msg: FrameMessage, opts: ReduceOptions = {}): Reduced {
  switch (msg.type) {
    case 'cv:ready': {
      const info = sanitizeInfo(msg.info);
      return { state: { ...s, info: info ?? s.info, duration: info?.duration ?? s.duration }, urgent: true };
    }
    case 'cv:started': {
      const info = sanitizeInfo(msg.info) ?? s.info;
      return { state: { ...s, status: 'running', info, duration: info?.duration ?? s.duration }, urgent: true };
    }
    case 'cv:time': {
      const time = Math.max(0, num(msg.time, s.time));
      const duration = typeof msg.duration === 'number' && Number.isFinite(msg.duration) && msg.duration > 0 ? msg.duration : undefined;
      const playing = msg.playing === true;
      const fps = Math.max(0, num(msg.fps, s.fps));
      if (time === s.time && duration === s.duration && playing === s.playing && fps === s.fps) return { state: s, urgent: false };
      return { state: { ...s, time, duration, playing, fps }, urgent: playing !== s.playing || duration !== s.duration };
    }
    case 'cv:ended':
      return { state: { ...s, playing: false, time: s.duration ?? s.time }, urgent: true };
    case 'cv:error': {
      const e = sanitizeError(msg.error);
      if (opts.suppressSyntaxErrors && /SyntaxError/.test(e.message)) return { state: s, urgent: false };
      const errors = addError(s.errors, e);
      return errors === s.errors ? { state: s, urgent: false } : { state: { ...s, errors }, urgent: true };
    }
    case 'cv:log':
      return { state: { ...s, logs: appendLog(s.logs, sanitizeLog(msg.entry)) }, urgent: false };
    case 'cv:audio-locked': {
      const audioLocked = msg.locked === true;
      return audioLocked === s.audioLocked ? { state: s, urgent: false } : { state: { ...s, audioLocked }, urgent: true };
    }
    default:
      return { state: s, urgent: false };
  }
}

/** A host-side problem shown with the piece's errors (source "preview"). */
export function hostError(message: string, kind: SerializedError['kind'] = 'timeout', t = 0): SerializedError {
  return { message, kind, source: 'preview', t };
}

/** acorn syntax issues as SerializedErrors (1-based line and column). */
export function syntaxErrorsAsSerialized(issues: readonly { file: string; line: number; column: number; message: string }[]): SerializedError[] {
  return issues.map((i) => ({ message: i.message, kind: 'error' as const, source: i.file, line: i.line, column: i.column, t: 0 }));
}
