/**
 * runHeadless: run a project in a hidden frame with virtual time and collect the runtime's
 * HeadlessReport (frames, errors, stats). At most two checks run at once; more wait in line.
 *
 * Rejects only when the preview itself is broken (runtime cannot be fetched, the frame never
 * answers, the runtime never starts) or when aborted — problems of the piece always come back
 * as a report (ok: false, timedOut when it never finished), so QA can show them to the model.
 */
import type { HeadlessReport, LogEntry, PreviewInfoReport, SerializedError } from '../../runtime/src/bridge-protocol';
import type { HeadlessRunOptions, PreviewProject } from '../services';
import { createBoot, headlessBootOptions } from './boot';
import type { PreviewContext } from './context';
import { abortReason, onAbort, throwIfAborted } from './errors';
import { FrameLoader, createHiddenFrame } from './frame';
import { createLimiter } from './limiter';
import { addError, appendLog, sanitizeError, sanitizeInfo, sanitizeLog, syntaxErrorsAsSerialized } from './state';
import type { SyntaxIssue } from './syntax';

export const MAX_CONCURRENT_HEADLESS = 2;

export function emptyInfo(mode: PreviewInfoReport['mode'] = 'headless'): PreviewInfoReport {
  return {
    version: 'unknown',
    mode,
    stage: null,
    duration: undefined,
    uses: { three: false, audio: false, game: false, movie: false, fx: [], stage: false, extraCanvases: 0 },
    assetsMissing: [],
    fontsFailed: [],
  };
}

/** Precise acorn syntax errors first; the browser's vaguer SyntaxError reports of the same problems are dropped. */
export function mergeSyntaxErrors(errors: readonly SerializedError[], issues: readonly SyntaxIssue[]): SerializedError[] {
  if (!issues.length) return [...errors];
  return [...syntaxErrorsAsSerialized(issues), ...errors.filter((e) => !/SyntaxError/.test(e.message))];
}

const num = (v: unknown, fallback = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);

/** Validate the frame's report (frame data is untrusted) and fold in the build's syntax errors. */
export function finalizeReport(raw: unknown, issues: readonly SyntaxIssue[], realMs: number): HeadlessReport {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<HeadlessReport>;
  let errors: SerializedError[] = [];
  for (const e of Array.isArray(r.errors) ? r.errors : []) errors = addError(errors, sanitizeError(e));
  const logs = (Array.isArray(r.logs) ? r.logs : []).map(sanitizeLog);
  const frames = (Array.isArray(r.frames) ? r.frames : [])
    .filter((f) => f && f.blob instanceof Blob)
    .map((f) => ({ t: num(f.t), blob: f.blob, width: num(f.width), height: num(f.height) }));
  const s = (r.stats ?? {}) as Partial<HeadlessReport['stats']>;
  return {
    ok: r.ok === true && issues.length === 0,
    info: sanitizeInfo(r.info) ?? emptyInfo(),
    errors: mergeSyntaxErrors(errors, issues),
    logs,
    frames,
    stats: {
      simulated: num(s.simulated),
      frames: num(s.frames),
      avgFrameMs: num(s.avgFrameMs),
      maxFrameMs: num(s.maxFrameMs),
      realMs: num(s.realMs, realMs),
      blankFrames: num(s.blankFrames),
      startMs: num(s.startMs, -1),
    },
    timedOut: r.timedOut === true,
  };
}

interface Partial0 {
  info?: PreviewInfoReport;
  errors: SerializedError[];
  logs: LogEntry[];
  startedMs: number | null;
  lastTime: number;
}

export function timeoutReport(p: Partial0, issues: readonly SyntaxIssue[], realMs: number, message: string, timedOut = true): HeadlessReport {
  const errors = addError(p.errors, { message, kind: 'timeout', source: 'preview', t: p.lastTime });
  return {
    ok: false,
    info: p.info ?? emptyInfo(),
    errors: mergeSyntaxErrors(errors, issues),
    logs: p.logs,
    frames: [],
    stats: { simulated: p.lastTime, frames: 0, avgFrameMs: 0, maxFrameMs: 0, realMs, blankFrames: 0, startMs: p.startedMs ?? -1 },
    timedOut,
  };
}

export type HeadlessRunner = (project: PreviewProject, opts?: HeadlessRunOptions) => Promise<HeadlessReport>;

export function createHeadlessRunner(ctx: PreviewContext, maxConcurrent = MAX_CONCURRENT_HEADLESS): HeadlessRunner {
  const limiter = createLimiter(maxConcurrent);
  return async (project, opts = {}) => {
    const { signal, ...headless } = opts;
    throwIfAborted(signal);
    const release = await limiter.acquire(signal);
    try {
      return await runOnce(ctx, project, headless, signal);
    } finally {
      release();
    }
  };
}

async function runOnce(ctx: PreviewContext, project: PreviewProject, opts: HeadlessRunOptions, signal?: AbortSignal): Promise<HeadlessReport> {
  const { env } = ctx;
  const t0 = env.now();
  const doc = await ctx.build(project, 'headless', { signal });
  const { assets, failed } = await ctx.bootAssets(project, signal);
  throwIfAborted(signal);
  const headless = headlessBootOptions(opts);
  const boot = createBoot(project, { mode: 'headless', muted: true, volume: 1, autoplay: true, libs: doc.libs, assets, headless });
  const iframe = createHiddenFrame(ctx.doc, 'CodeVid headless check');
  const stopRunning = ctx.running(project.id);

  const partial: Partial0 = { errors: [], logs: [], startedMs: null, lastTime: 0 };
  for (const name of failed) {
    partial.logs = appendLog(partial.logs, { level: 'warn', text: `[CodeVid] Asset "${name}" could not be read from storage, so it was missing during the check.`, t: 0 });
  }

  return new Promise<HeadlessReport>((resolve, reject) => {
    let done = false;
    let deadline: unknown = null;
    let offAbort = () => {};
    const finish = (settle: () => void) => {
      if (done) return;
      done = true;
      if (deadline !== null) env.clearTimeout(deadline);
      offAbort();
      loader.dispose();
      iframe.remove();
      stopRunning();
      settle();
    };
    const elapsed = () => Math.round(env.now() - t0);

    const loader = new FrameLoader(iframe, env, ctx.timings, {
      message: (m) => {
        switch (m.type) {
          case 'cv:ready':
            partial.info = sanitizeInfo(m.info) ?? partial.info;
            break;
          case 'cv:started':
            partial.info = sanitizeInfo(m.info) ?? partial.info;
            partial.startedMs = elapsed();
            break;
          case 'cv:error':
            partial.errors = addError(partial.errors, sanitizeError(m.error));
            break;
          case 'cv:log':
            partial.logs = appendLog(partial.logs, sanitizeLog(m.entry));
            break;
          case 'cv:time':
            partial.lastTime = num(m.time, partial.lastTime);
            break;
          case 'cv:headless-result':
            finish(() => resolve(finalizeReport(m.report, doc.syntaxErrors, elapsed())));
            break;
          default:
            break;
        }
      },
      failure: (f) =>
        finish(() => {
          // The piece's own doing, so it belongs in the report; anything else is the check failing.
          if (f.stage === 'navigated') resolve(timeoutReport(partial, doc.syntaxErrors, elapsed(), f.message, false));
          else reject(new Error(f.message));
        }),
      rebooted: () =>
        finish(() =>
          resolve(
            timeoutReport(
              partial,
              doc.syntaxErrors,
              elapsed(),
              'The piece reloaded its own page during the check (location.reload). Use the CV clock to restart instead.',
              false,
            ),
          ),
        ),
    });

    const budget = headless.timeoutMs + ctx.timings.headlessMarginMs;
    deadline = env.setTimeout(() => {
      deadline = null;
      const started = partial.startedMs !== null;
      const message = `The headless check timed out after ${Math.round(budget / 1000)} s${started ? '' : ' before the piece started'}. Look for endless loops or work that never finishes.`;
      finish(() => resolve(timeoutReport(partial, doc.syntaxErrors, elapsed(), message)));
    }, budget);
    offAbort = onAbort(signal, () => finish(() => reject(abortReason(signal!))));

    loader.start(ctx.previewUrl(), Promise.resolve({ html: doc.html, boot }));
    if (!done) (ctx.doc.body ?? ctx.doc.documentElement).appendChild(iframe);
  });
}
