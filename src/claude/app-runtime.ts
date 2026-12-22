/**
 * The Claude artifact runtime (`window.claude`, contract 0.2.111): types for the `sample`
 * capability, lazy loading with a timeout, and the mapping of its error codes to ClaudeError.
 * See docs/refs/claude-artifact-runtime.md.
 */
import { ClaudeError, cancelledError, isClaudeError } from './errors';

export interface SampleTurn {
  role: 'user' | 'assistant';
  content: string;
}

export interface SampleTool {
  name: string;
  /** ≤ 1 KB. */
  description: string;
  /** ≤ 4 KB JSON schema. */
  inputSchema?: Record<string, unknown>;
  /** Result: string or plain data ≤ 32 KB. Throw to report an error to Claude. */
  execute(input: unknown, ctx?: { signal?: AbortSignal }): unknown;
}

export interface SampleOptions {
  /** `text` is the WHOLE answer so far. */
  onText?(update: { text: string; delta?: string }): void;
  signal?: AbortSignal;
  tools?: SampleTool[];
  images?: Blob[];
  modelTier?: 'quick' | 'default' | 'complex' | 'inherit';
  model?: string;
  effort?: 'low' | 'medium' | 'high';
  cache?: boolean;
}

export interface SampleResult {
  text: string;
  truncated?: boolean;
  modelTierApplied?: string;
  modelApplied?: unknown;
}

export interface SampleLimits {
  maxPromptBytes?: number;
  images?: { maxCount?: number; maxInputBytes?: number; mediaTypes?: string[] } | null;
  tools?: { maxCount?: number } | null;
  modelTiers?: string[];
}

export interface SampleFn {
  (input: string | SampleTurn[], options?: SampleOptions): Promise<SampleResult>;
  limits?(): Promise<SampleLimits>;
}

export interface ClaudeRuntime {
  use(name: string): Promise<unknown>;
}

/** `window.claude` when running inside a Claude viewer. */
export function currentRuntime(): ClaudeRuntime | undefined {
  const candidate = (globalThis as { claude?: { use?: unknown } }).claude;
  return candidate && typeof candidate.use === 'function' ? (candidate as ClaudeRuntime) : undefined;
}

export const DEFAULT_MAX_PROMPT_BYTES = 262_144;
export const USE_TIMEOUT_MS = 20_000;

function unavailable(
  message = "Claude isn't available here.",
  hint = 'Open CodeVid inside the Claude app to use your Claude account, or in your browser to use an API key.',
): ClaudeError {
  return new ClaudeError('unavailable', message, hint);
}

/** The viewer said no. Claude doesn't ask again until the app is opened anew. */
function notAllowed(): ClaudeError {
  return new ClaudeError('not_granted', "CodeVid isn't allowed to use Claude.", 'Close it, open it again, and choose Allow when Claude asks.');
}

class Timeout extends Error {}

/**
 * Resolves `claude.use('sample')` once. A slow answer is kept: a later call picks it up instead of
 * asking again; a null answer (not granted / not served) is forgotten so a later call may retry.
 */
export class SampleLoader {
  #pending: Promise<unknown> | undefined;
  #sample: SampleFn | undefined;
  #limits: Promise<SampleLimits> | undefined;

  constructor(
    private readonly runtime: () => ClaudeRuntime | undefined,
    private readonly timeoutMs = USE_TIMEOUT_MS,
  ) {}

  async get(): Promise<SampleFn> {
    if (this.#sample) return this.#sample;
    const runtime = this.runtime();
    if (!runtime) throw unavailable();
    if (!this.#pending) {
      const pending = Promise.resolve().then(() => runtime.use('sample'));
      pending.catch(() => undefined); // may settle after we stopped waiting
      this.#pending = pending;
    }
    let value: unknown;
    try {
      value = await withTimeout(this.#pending, this.timeoutMs);
    } catch (err) {
      if (!(err instanceof Timeout)) this.#pending = undefined;
      throw err instanceof Timeout ? unavailable('Claude is taking too long to connect.') : unavailable();
    }
    if (typeof value !== 'function') {
      this.#pending = undefined;
      throw unavailable();
    }
    this.#sample = value as SampleFn;
    return this.#sample;
  }

  /** limits() of the loaded sample (cached); {} when the runtime doesn't say. */
  limits(sample: SampleFn): Promise<SampleLimits> {
    this.#limits ??= (async () => {
      try {
        const limits = typeof sample.limits === 'function' ? await sample.limits() : undefined;
        return limits && typeof limits === 'object' ? limits : {};
      } catch {
        return {};
      }
    })();
    return this.#limits;
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Timeout()), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err: unknown) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

/** Text the runtime kept from a failed call (`e.text`), if any. */
export function partialText(err: unknown): string {
  const text = err && typeof err === 'object' ? (err as { text?: unknown }).text : undefined;
  return typeof text === 'string' ? text : '';
}

/** Maps a rejected `sample()` ({code, message, text?}) to a ClaudeError. */
export function sampleError(err: unknown): ClaudeError {
  if (isClaudeError(err)) return err;
  const code = err && typeof err === 'object' && typeof (err as { code?: unknown }).code === 'string' ? (err as { code: string }).code : '';
  const reason = err && typeof err === 'object' ? (err as { reason?: unknown }).reason : undefined;
  switch (code) {
    case 'cancelled':
      return cancelledError();
    case 'not_granted':
      return notAllowed();
    // CodeVid is running inside Claude here: these say what Claude allows, not where to open it.
    case 'sampling_disabled':
    case 'not_declared':
    case 'capability_disabled':
    case 'capability_removed':
      return unavailable("Claude can't be used from this app right now.", 'Using Claude from apps may be turned off for your account or organization. In your browser, CodeVid can use an API key instead.');
    case 'tools_unavailable':
      return unavailable("Claude's tool use isn't available here.", 'CodeVid continues without it.');
    case 'images_unavailable':
      return unavailable("Sending images to Claude isn't available here.", 'CodeVid continues without images.');
    case 'rate_limited':
      return reason === 'usage_limit'
        ? new ClaudeError('rate_limited', "You've reached your Claude usage limit.", 'Wait until it resets, then try again.')
        : new ClaudeError('rate_limited', 'Too many requests to Claude at once.', 'Wait a moment and try again.');
    case 'queue_overflow':
      return new ClaudeError('rate_limited', 'Too many requests are waiting for Claude.', 'Let the current steps finish, then try again.');
    case 'refused':
      return new ClaudeError('refused', 'Claude declined this request.', 'Try rephrasing it.');
    case 'prompt_too_large':
      return new ClaudeError('too_large', 'This request is too large for Claude in the app.', 'Ask for a smaller change. For big projects, use CodeVid in your browser with an API key.');
    case 'session_expired':
      return new ClaudeError('auth', 'Your Claude session expired.', 'Reload Claude and sign in again.');
    case 'image_rejected':
      return new ClaudeError('invalid_request', "Claude couldn't use one of the images.", 'Try a different image (JPEG, PNG, WebP or GIF).');
    case 'invalid_request':
    case 'transform_error':
      return new ClaudeError('invalid_request', 'Claude rejected the request.', 'Try again; if it keeps happening, start a new chat.');
    case 'empty_completion':
      return new ClaudeError('unknown', 'Claude returned an empty answer.', 'Try again.');
    case 'invalid_json':
      return new ClaudeError('unknown', "Claude's answer wasn't valid JSON.", 'Try again.');
    default:
      // On phones, closing Claude's permission question comes back as an upstream_error saying this.
      if (/access isn.t confirmed/i.test(String((err as { message?: unknown } | null)?.message ?? ''))) return notAllowed();
      return new ClaudeError('unknown', 'Claude had a temporary problem.', 'Try again in a moment.');
  }
}

/** Limits concurrent calls (the runtime serves about two at once per viewer). */
export class Gate {
  #active = 0;
  readonly #queue: (() => void)[] = [];

  constructor(private readonly limit: number) {}

  async run<T>(task: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    await this.#acquire(signal);
    try {
      return await task();
    } finally {
      this.#active--;
      this.#queue.shift()?.();
    }
  }

  #acquire(signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) return Promise.reject(cancelledError());
    if (this.#active < this.limit) {
      this.#active++;
      return Promise.resolve();
    }
    return new Promise<void>((resolve, reject) => {
      const start = () => {
        signal?.removeEventListener('abort', onAbort);
        this.#active++;
        resolve();
      };
      const onAbort = () => {
        const index = this.#queue.indexOf(start);
        if (index >= 0) this.#queue.splice(index, 1);
        reject(cancelledError());
      };
      this.#queue.push(start);
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }
}

const encoder = new TextEncoder();

export function utf8Bytes(text: string): number {
  return encoder.encode(text).length;
}

/** Cuts text to at most `maxBytes` UTF-8 bytes, appending a note when cut. */
export function clipBytes(text: string, maxBytes: number, note = '\n[…cut to fit the size limit]'): string {
  const bytes = encoder.encode(text);
  if (bytes.length <= maxBytes) return text;
  const room = Math.max(0, maxBytes - utf8Bytes(note));
  const head = new TextDecoder().decode(bytes.slice(0, room)).replace(/\uFFFD+$/, '');
  return head + note;
}
