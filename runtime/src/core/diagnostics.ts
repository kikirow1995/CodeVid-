/**
 * Errors & console bridge: window errors, unhandled rejections and console.* calls are serialized,
 * folded (identical errors are counted, not repeated), rate-limited and posted to the host as
 * cv:error / cv:log. Lists are kept for the headless report.
 */
import type { FrameMessage, LogEntry, SerializedError } from '../bridge-protocol';
import { stringifyArgs } from './stringify';
import { basename, type LogLevel } from './util';

export interface DiagnosticsHost {
  post(msg: FrameMessage): void;
  readonly channel: string;
  /** Clock time for timestamps. */
  time(): number;
  realNow(): number;
}

export interface StackFrame {
  file: string;
  line: number;
  column: number;
  /** Loaded from a URL (a CDN library), not written by the project. */
  remote?: boolean;
}

const RUNTIME_FILE = /^codevid(-3d|-export)?\.js$/;
const V8_FRAME = /^\s*at (?:.*? \()?(.+?):(\d+):(\d+)\)?\s*$/;
const OTHER_FRAME = /^(?:.*?@)?(.+?):(\d+):(\d+)\s*$/;

/** Script name for a stack/ErrorEvent file: sourceURL names stay as-is, URLs reduce to their file name. */
export function normalizeSource(file: string | undefined): string | undefined {
  if (!file) return undefined;
  let f = file.trim().replace(/^async\s+/, '');
  if (!f) return undefined;
  if (/^[a-z][a-z0-9+.-]*:/i.test(f)) {
    if (/^(blob|data):/i.test(f)) return 'inline';
    f = basename(f.replace(/^[a-z][a-z0-9+.-]*:\/\/[^/]*/i, '')) || f;
  }
  return f;
}

export function parseStack(stack: string): StackFrame[] {
  const frames: StackFrame[] = [];
  for (const raw of stack.split('\n')) {
    if (raw.includes('eval at ') || raw.includes('[native code]')) continue;
    const m = V8_FRAME.exec(raw) ?? (raw.trim().startsWith('at ') ? null : OTHER_FRAME.exec(raw.trim()));
    if (!m) continue;
    const file = normalizeSource(m[1]);
    if (!file) continue;
    const frame: StackFrame = { file, line: Number(m[2]), column: Number(m[3]) };
    if (/^https?:/i.test(m[1].trim())) frame.remote = true;
    frames.push(frame);
  }
  return frames;
}

/** The most useful frame: the first one outside the runtime bundles (the project's own code). */
export function userFrame(stack: string | undefined): StackFrame | undefined {
  if (!stack) return undefined;
  const frames = parseStack(stack);
  return frames.find((f) => !RUNTIME_FILE.test(f.file)) ?? frames[0];
}

/**
 * The project code that called a browser function the core replaces, or undefined when the caller
 * is a library or another runtime bundle. `stack` is taken inside the replacement (the core's own
 * frames come first).
 */
export function projectCaller(stack: string | undefined): StackFrame | undefined {
  const caller = stack ? parseStack(stack).find((f) => f.file !== 'codevid.js') : undefined;
  return caller && !caller.remote && !RUNTIME_FILE.test(caller.file) ? caller : undefined;
}

const MAX_DISTINCT_POSTED = 50;
const MAX_STORED_ERRORS = 100;
const MAX_POSTED_LOGS = 300;
const MAX_STORED_LOGS = 500;
const COUNT_MILESTONES = new Set([10, 100, 1000, 10000]);

export interface ErrorLocation {
  source?: string;
  line?: number;
  column?: number;
}

export class Diagnostics {
  readonly errors: SerializedError[] = [];
  readonly logs: LogEntry[] = [];
  /** Original console methods (runtime logging must not loop through the bridge). */
  readonly console: Record<LogLevel, (...args: unknown[]) => void>;
  private folded = new Map<string, SerializedError>();
  private postedDistinct = 0;
  private postedLogs = 0;
  private suppressedLogs = 0;
  private lastThrottledLog = -Infinity;
  private inConsole = false;

  constructor(private host: DiagnosticsHost) {
    const c = console as unknown as Record<LogLevel, (...a: unknown[]) => void>;
    const bind = (lv: LogLevel) => (typeof c[lv] === 'function' ? c[lv].bind(console) : () => {});
    this.console = { log: bind('log'), info: bind('info'), warn: bind('warn'), error: bind('error'), debug: bind('debug') };
  }

  /** Serialize, fold and post an error. Returns the folded record. */
  report(err: unknown, kind: SerializedError['kind'], loc?: ErrorLocation): SerializedError {
    let message: string;
    let stack: string | undefined;
    if (err instanceof Error || (err && typeof err === 'object' && 'message' in err && 'stack' in err)) {
      const e = err as Error;
      message = `${e.name || 'Error'}: ${e.message}`;
      stack = typeof e.stack === 'string' ? e.stack.split('\n').slice(0, 24).join('\n').slice(0, 4000) : undefined;
    } else if (typeof err === 'string') {
      message = err;
    } else {
      message = stringifyArgs([err], 500) || String(err);
    }
    message = message.replace(/^Uncaught (?:\(in promise\) )?/, '').slice(0, 1000);
    const frame = userFrame(stack);
    const source = frame?.file ?? normalizeSource(loc?.source);
    const line = frame?.line ?? (loc?.line || undefined);
    const column = frame?.column ?? (loc?.column || undefined);
    const key = `${kind}|${message}|${source ?? ''}|${line ?? ''}`;

    const existing = this.folded.get(key);
    if (existing) {
      existing.count = (existing.count ?? 1) + 1;
      if (COUNT_MILESTONES.has(existing.count)) this.postError(existing);
      return existing;
    }
    const rec: SerializedError = { message, kind, t: round3(this.host.time()), count: 1 };
    if (stack) rec.stack = stack;
    if (source) rec.source = source;
    if (line) rec.line = line;
    if (column) rec.column = column;
    this.folded.set(key, rec);
    if (this.errors.length < MAX_STORED_ERRORS) this.errors.push(rec);
    if (this.postedDistinct < MAX_DISTINCT_POSTED) {
      this.postedDistinct++;
      this.postError(rec);
    }
    return rec;
  }

  /** Record + post a log entry. `echo` also prints to the real console (runtime logs). */
  log(level: LogLevel, args: readonly unknown[], echo: boolean): void {
    if (echo) this.console[level](...args);
    const entry: LogEntry = { level, text: stringifyArgs(args), t: round3(this.host.time()) };
    if (this.logs.length < MAX_STORED_LOGS) this.logs.push(entry);
    if (this.postedLogs < MAX_POSTED_LOGS) {
      this.postedLogs++;
      this.host.post({ type: 'cv:log', channel: this.host.channel, entry });
      return;
    }
    // Throttled: at most one entry per second, announcing how many were dropped.
    const now = this.host.realNow();
    if (now - this.lastThrottledLog < 1000) {
      this.suppressedLogs++;
      return;
    }
    this.lastThrottledLog = now;
    if (this.suppressedLogs) {
      entry.text = `(${this.suppressedLogs} log entries suppressed) ${entry.text}`;
      this.suppressedLogs = 0;
    }
    this.host.post({ type: 'cv:log', channel: this.host.channel, entry });
  }

  /** Forward console.* to the host while still printing to the real console. */
  installConsole(): void {
    const c = console as unknown as Record<string, unknown>;
    for (const level of ['log', 'info', 'warn', 'error', 'debug'] as LogLevel[]) {
      const original = this.console[level];
      c[level] = (...args: unknown[]) => {
        original(...args);
        if (this.inConsole) return;
        this.inConsole = true;
        try {
          this.log(level, args, false);
          if (level === 'error') {
            const errArg = args.find((a) => a instanceof Error);
            // Locate the caller for plain-string errors (first frame outside the runtime).
            const site = errArg ? undefined : userFrame(new Error().stack);
            this.report(errArg ?? stringifyArgs(args, 1000), 'console', site ? { source: site.file, line: site.line, column: site.column } : undefined);
          }
        } catch {
          /* never let logging break the piece */
        } finally {
          this.inConsole = false;
        }
      };
    }
  }

  installGlobalHandlers(): void {
    window.addEventListener(
      'error',
      (ev: Event) => {
        if (ev instanceof ErrorEvent || (ev as ErrorEvent).message !== undefined) {
          const e = ev as ErrorEvent;
          const loc: ErrorLocation = { source: e.filename, line: e.lineno, column: e.colno };
          this.report(e.error ?? e.message ?? 'Unknown error', 'error', loc);
          return;
        }
        // Resource load failure (<img>, <script src>, <link>): a warning, not a crash.
        const t = ev.target as (Element & { src?: string; href?: string }) | null;
        if (t && t !== (window as unknown) && t.tagName) {
          const url = t.src || t.href || '';
          this.log('warn', [`Failed to load <${t.tagName.toLowerCase()}> ${url.slice(0, 200)}`], false);
        }
      },
      true,
    );
    window.addEventListener('unhandledrejection', (ev: PromiseRejectionEvent) => {
      this.report(ev.reason ?? 'Unhandled promise rejection', 'unhandledrejection');
    });
  }

  private postError(rec: SerializedError): void {
    this.host.post({ type: 'cv:error', channel: this.host.channel, error: { ...rec } });
  }
}

const round3 = (v: number) => Math.round(v * 1000) / 1000;
