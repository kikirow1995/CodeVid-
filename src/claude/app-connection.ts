/**
 * ClaudeConnection through the Claude app (the viewer's own Claude account) when CodeVid runs
 * as a Claude artifact. Uses `window.claude.use('sample')`: text turns only, no system prompt,
 * a few tool rounds, no usage reporting. Never retries on its own, except to ask once more without
 * tools or images when the runtime says this viewer can't use them (`tools_unavailable`,
 * `images_unavailable`); the capabilities then drop that feature for good.
 */
import type {
  AgentImage,
  AgentResult,
  AgentRunSpec,
  AgentStopReason,
  ClaudeConnection,
  CompleteRequest,
  CompleteResult,
  ConnectionCapabilities,
} from '../services';
import type { EffortLevel, ModelInfo } from '../types';
import { ZERO_USAGE } from '../types';
import type { AgentResultDetails, ApiAgentEvents } from './agent-loop';
import {
  currentRuntime,
  DEFAULT_MAX_PROMPT_BYTES,
  Gate,
  partialText,
  sampleError,
  SampleLoader,
  type ClaudeRuntime,
  type SampleFn,
  type SampleLimits,
  type SampleOptions,
  type SampleResult,
  type SampleTurn,
} from './app-runtime';
import {
  foldSystem,
  isSampleTurns,
  messageImages,
  messageText,
  pushTurn,
  selectImages,
  toSampleTools,
  totalBytes,
} from './app-turns';
import { APP_TIER_MODELS, KNOWN_MODELS } from './catalogue';
import { ClaudeError, describeError, isAbortError } from './errors';
import { extractJson } from './json-extract';
import { appTierId, appTierOf, parseModelId } from './model-id';
import { jsonAnswerInstruction } from './request';
import { safeEmit } from './tool-runner';

export interface ClaudeAppConnectionOptions {
  /** The runtime (`window.claude`); defaults to the global one. */
  runtime?: ClaudeRuntime;
  /** How long to wait for `claude.use('sample')`. Default 20 s. */
  useTimeoutMs?: number;
}

const MAX_PARALLEL = 2;

export class ClaudeAppConnection implements ClaudeConnection {
  readonly #caps: ConnectionCapabilities = {
    mode: 'claude-app',
    listModels: false,
    efforts: ['low', 'medium', 'high'],
    toolRounds: 4,
    toolResultImages: false,
    // Refined from sample.limits() once the runtime answered.
    inputImages: false,
    fileProtocol: 'inline',
    maxParallel: MAX_PARALLEL,
    systemPrompt: false,
    usageReporting: false,
    modelChoice: true,
    maxInputBytes: DEFAULT_MAX_PROMPT_BYTES,
  };
  readonly #loader: SampleLoader;
  readonly #gate = new Gate(MAX_PARALLEL);
  /** Features the runtime said this viewer can't use: never sent again. */
  #noTools = false;
  #noImages = false;

  constructor(opts: ClaudeAppConnectionOptions = {}) {
    const runtime = opts.runtime;
    this.#loader = new SampleLoader(() => runtime ?? currentRuntime(), opts.useTimeoutMs);
  }

  /** Live object: inputImages and maxInputBytes update once the runtime reports its limits. */
  get capabilities(): ConnectionCapabilities {
    return this.#caps;
  }

  async testConnection(opts: { ask?: boolean } = {}): Promise<{ ok: boolean; message: string; models?: number }> {
    try {
      const { sample } = await this.#ready();
      if (opts.ask) await this.#gate.run(() => sample('Answer with the single word OK.', { modelTier: 'quick', effort: 'low', cache: false }));
      return { ok: true, message: opts.ask ? 'Claude is ready.' : 'Connected to Claude through the Claude app.', models: KNOWN_MODELS.length };
    } catch (err) {
      return { ok: false, message: describeError(sampleError(err)) };
    }
  }

  async listModels(): Promise<ModelInfo[]> {
    // Only the effort levels the runtime takes, so nothing else is offered.
    return [...APP_TIER_MODELS, ...KNOWN_MODELS].map((m) => ({ ...m, efforts: m.efforts.filter((e) => this.#caps.efforts.includes(e)) }));
  }

  async runAgent(spec: AgentRunSpec): Promise<AgentResult> {
    const events = spec.events as ApiAgentEvents | undefined;
    const prior = spec.resume?.adapter === 'claude-app' && isSampleTurns(spec.resume.data) ? spec.resume.data : undefined;
    if (spec.resume && !prior) safeEmit(() => events?.onNotice?.("The earlier conversation couldn't be continued, so this step starts fresh.", 'warn'));

    const turns: SampleTurn[] = prior ? prior.map((t) => ({ ...t })) : [];
    const images: AgentImage[] = [];
    for (const message of spec.messages) {
      pushTurn(turns, message.role, messageText(message.content));
      if (message.role === 'user') images.push(...messageImages(message.content));
    }
    if (spec.outputSchema) pushTurn(turns, 'user', jsonAnswerInstruction(spec.outputSchema));
    const shaped = prior ? turns : foldSystem(turns, spec.system);

    let text = '';
    const finish = (stopReason: AgentStopReason, extra: Partial<AgentResultDetails> = {}): AgentResultDetails => ({
      text,
      fullText: text,
      stopReason,
      usage: { ...ZERO_USAGE },
      turns: 1,
      modelUsed: spec.model,
      transcript: { adapter: 'claude-app', model: spec.model, data: text ? [...shaped, { role: 'assistant', content: text }] : shaped },
      ...extra,
    });
    const fail = (error: ClaudeError, keepText = true): AgentResultDetails => {
      if (!keepText) text = '';
      return finish('error', { error: describeError(error), claudeError: error });
    };

    if (shaped.at(-1)?.role !== 'user') {
      return fail(new ClaudeError('invalid_request', 'Nothing to send: the conversation needs a new user message.'));
    }

    try {
      const { sample, limits } = await this.#ready();
      const tooBig = this.#checkSize(shaped);
      if (tooBig) return fail(tooBig);
      const picked = selectImages(images, limits);
      if (picked.skipped > 0) {
        safeEmit(() => events?.onNotice?.(`${picked.skipped} image(s) couldn't be sent to Claude in the app and were skipped.`, 'warn'));
      }
      const maxTools = limits.tools?.maxCount;
      if (maxTools !== undefined && spec.tools.length > maxTools && !this.#noTools) {
        safeEmit(() => events?.onNotice?.(`Only the first ${maxTools} tools are available to Claude in the app.`, 'warn'));
      }
      const offered = this.#noTools ? [] : maxTools !== undefined ? spec.tools.slice(0, maxTools) : spec.tools;
      const tools = toSampleTools(offered, {
        agentId: spec.agentId,
        signal: spec.signal,
        events,
      });

      safeEmit(() => events?.onTurnStart?.(1));
      const effort = appEffort(spec.effort);
      const options: SampleOptions = {
        signal: spec.signal,
        onText: textDeltas((delta) => events?.onTextDelta?.(delta), () => {
          safeEmit(() => events?.onStreamRetry?.(1, 1));
          safeEmit(() => events?.onTurnStart?.(1));
        }),
        ...modelOptions(spec.model, 'agent'),
        ...(effort ? { effort } : {}),
        // Calls with tools are never cached: the runtime wants `cache` left out of them.
        ...(tools.length > 0 ? { tools } : { cache: false }),
        ...(picked.blobs.length > 0 ? { images: picked.blobs } : {}),
      };
      const result = await this.#sample(sample, shaped, options, spec.signal, (notice) => safeEmit(() => events?.onNotice?.(notice, 'warn')));
      text = typeof result.text === 'string' ? result.text : '';
      const modelUsed = this.#modelUsed(result, spec.model, 'agent', events);
      const extra: Partial<AgentResultDetails> = { modelUsed };
      if (spec.outputSchema) {
        const output = extractJson(text);
        if (output !== undefined) extra.output = output;
      }
      return finish(result.truncated ? 'max_tokens' : 'end_turn', extra);
    } catch (err) {
      if (spec.signal.aborted || isAbortError(err)) {
        text = partialText(err) || text;
        return finish('cancelled');
      }
      const error = sampleError(err);
      if (error.code === 'refused') {
        text = ''; // the runtime withdraws a refused partial
        return finish('refusal', { refusal: {} });
      }
      text = partialText(err) || text;
      return fail(error);
    }
  }

  async complete(req: CompleteRequest): Promise<CompleteResult> {
    const turns: SampleTurn[] = [];
    const images: AgentImage[] = [];
    if (typeof req.prompt === 'string') pushTurn(turns, 'user', req.prompt);
    else {
      for (const message of req.prompt) {
        pushTurn(turns, message.role, messageText(message.content));
        if (message.role === 'user') images.push(...messageImages(message.content));
      }
    }
    if (req.jsonSchema) pushTurn(turns, 'user', jsonAnswerInstruction(req.jsonSchema));
    const shaped = foldSystem(turns, req.system ?? '');
    if (shaped.at(-1)?.role !== 'user') {
      throw new ClaudeError('invalid_request', 'Nothing to send: the prompt is empty.', 'This is a bug in CodeVid; try again.');
    }

    let sentImages = false;
    try {
      const { sample, limits } = await this.#ready();
      const tooBig = this.#checkSize(shaped);
      if (tooBig) throw tooBig;
      const picked = selectImages(images, limits);
      sentImages = picked.blobs.length > 0;
      const effort = appEffort(req.effort);
      const options: SampleOptions = {
        signal: req.signal,
        onText: textDeltas((delta) => req.onTextDelta?.(delta)),
        ...modelOptions(req.model, 'complete'),
        cache: false,
        ...(effort ? { effort } : {}),
        ...(picked.blobs.length > 0 ? { images: picked.blobs } : {}),
      };
      const result = await this.#gate.run(() => sample(shaped, options), req.signal);
      const text = typeof result.text === 'string' ? result.text : '';
      const out: CompleteResult = {
        text,
        usage: { ...ZERO_USAGE },
        modelUsed: this.#modelUsed(result, req.model, 'complete'),
        stopReason: result.truncated ? 'max_tokens' : 'end_turn',
      };
      if (req.jsonSchema) {
        const json = extractJson(text);
        if (json !== undefined) out.json = json;
      }
      return out;
    } catch (err) {
      // A one-shot answer about images (a visual review) means nothing without them: no second
      // try, but no later call sends images.
      this.#unavailable(err, { images: sentImages });
      throw sampleError(err);
    }
  }

  /** Loads `sample` and its limits, refreshing the capabilities they decide. */
  async #ready(): Promise<{ sample: SampleFn; limits: SampleLimits }> {
    const sample = await this.#loader.get();
    const limits = await this.#loader.limits(sample);
    const maxBytes = limits.maxPromptBytes;
    if (typeof maxBytes === 'number' && maxBytes > 0) this.#caps.maxInputBytes = maxBytes;
    this.#caps.inputImages = !this.#noImages && !!limits.images && (limits.images.maxCount ?? 1) > 0;
    if (this.#noTools) this.#caps.toolRounds = 0;
    return { sample, limits: this.#noImages ? { ...limits, images: null } : limits };
  }

  /**
   * One agent call. When the runtime says this viewer can't use the tools or images it carried,
   * the same request goes once more without them (each feature is dropped at most once, so this
   * never repeats a failing call).
   */
  async #sample(sample: SampleFn, turns: SampleTurn[], options: SampleOptions, signal: AbortSignal, notice: (text: string) => void): Promise<SampleResult> {
    let current = options;
    for (;;) {
      try {
        return await this.#gate.run(() => sample(turns, current), signal);
      } catch (err) {
        const dropped = signal.aborted ? undefined : this.#unavailable(err, { tools: !!current.tools?.length, images: !!current.images?.length });
        if (dropped === 'tools') {
          const { tools: _tools, ...rest } = current;
          current = { ...rest, cache: false };
          notice("Claude can't use tools here, so it works from the files in the request.");
        } else if (dropped === 'images') {
          const { images: _images, ...rest } = current;
          current = rest;
          notice("Images can't be sent to Claude here, so they were left out.");
        } else throw err;
      }
    }
  }

  /** Remembers a feature the runtime refused for this viewer; returns it when the call carried it. */
  #unavailable(err: unknown, sent: { tools?: boolean; images?: boolean }): 'tools' | 'images' | undefined {
    const code = err && typeof err === 'object' ? (err as { code?: unknown }).code : undefined;
    if (code === 'tools_unavailable' && sent.tools) {
      this.#noTools = true;
      this.#caps.toolRounds = 0;
      return 'tools';
    }
    if (code === 'images_unavailable' && sent.images) {
      this.#noImages = true;
      this.#caps.inputImages = false;
      return 'images';
    }
    return undefined;
  }

  #checkSize(turns: readonly SampleTurn[]): ClaudeError | undefined {
    const bytes = totalBytes(turns);
    if (bytes <= this.#caps.maxInputBytes) return undefined;
    const kb = (n: number) => Math.ceil(n / 1024);
    return new ClaudeError(
      'too_large',
      `This request is too large for Claude in the app (${kb(bytes)} KB of ${kb(this.#caps.maxInputBytes)} KB).`,
      'Ask for a smaller change. For big projects, use CodeVid in your browser with an API key.',
    );
  }

  #modelUsed(result: SampleResult, requested: string, use: 'agent' | 'complete', events?: ApiAgentEvents): string {
    if (typeof result.modelApplied === 'string' && result.modelApplied) return result.modelApplied;
    if (appTierOf(requested)) {
      if (!result.modelTierApplied || result.modelTierApplied === tierFor(requested, use)) return requested;
    } else if (result.modelApplied === true || result.modelApplied === undefined) return requested;
    // The runtime answered with another tier, or with a tier instead of the requested model.
    const used = appTierId(result.modelTierApplied ?? 'default');
    safeEmit(() => events?.onModelFallback?.({ from: requested, to: used, reason: 'model not available in the Claude app' }));
    return used;
  }
}

/**
 * onText gives the WHOLE answer so far; turns it into deltas. A rewrite that doesn't extend the
 * previous text (the runtime replaced it) calls `onReset` and re-sends the whole text.
 */
export function textDeltas(onDelta: (delta: string) => void, onReset?: () => void): (update: { text: string }) => void {
  let shown = '';
  return (update) => {
    const text = update && typeof update.text === 'string' ? update.text : '';
    if (text.startsWith(shown)) {
      const delta = text.slice(shown.length);
      shown = text;
      if (delta) safeEmit(() => onDelta(delta));
      return;
    }
    shown = text;
    if (onReset) safeEmit(onReset);
    if (text) safeEmit(() => onDelta(text));
  };
}

/**
 * A model the user picked is asked for by name, with its tier as the runtime's fallback. For
 * Auto only the tier goes out, so Claude uses its newest model there.
 */
function modelOptions(modelId: string, use: 'agent' | 'complete'): Pick<SampleOptions, 'model' | 'modelTier'> {
  return { modelTier: tierFor(modelId, use), ...(appTierOf(modelId) ? {} : { model: modelId }) };
}

/** Runtime model tier for a model id. Agent work never uses 'quick' (the weakest tier). */
export function tierFor(modelId: string, use: 'agent' | 'complete'): 'quick' | 'default' | 'complex' {
  const tier = appTierOf(modelId);
  if (tier) return tier === 'quick' && use === 'agent' ? 'default' : tier;
  const { family } = parseModelId(modelId);
  if (family === 'opus' || family === 'fable' || family === 'mythos') return 'complex';
  if (family === 'haiku' && use === 'complete') return 'quick';
  return 'default';
}

/** The runtime accepts low/medium/high only. */
export function appEffort(effort: EffortLevel | undefined): 'low' | 'medium' | 'high' | undefined {
  if (!effort) return undefined;
  return effort === 'xhigh' || effort === 'max' ? 'high' : effort;
}
