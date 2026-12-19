/**
 * ClaudeConnection over the Anthropic API with the user's own key (standalone PWA mode).
 * Construction is cheap: the SDK client is created on first use.
 */
import type { AgentResult, AgentRunSpec, ClaudeConnection, CompleteRequest, CompleteResult, ConnectionCapabilities } from '../services';
import type { ModelInfo } from '../types';
import { EFFORT_LEVELS } from '../types';
import { runAgentLoop, type AgentResultDetails } from './agent-loop';
import { completeOnce } from './api-complete';
import { modelInfoFor } from './catalogue';
import { describeError, toClaudeError, type ErrorContext } from './errors';
import { mapApiModel } from './model-map';
import { sortModels } from './model-select';
import { FeatureMemory } from './request';
import { createSdkClient } from './sdk-client';
import type { AnthropicLike } from './wire';

export interface ApiConnectionOptions {
  apiKey: string;
  /** Custom gateway; defaults to https://api.anthropic.com. */
  baseUrl?: string;
  /** Server-side refusal fallback where the model supports it (settings.run.refusalFallback). Default true. */
  refusalFallback?: boolean;
  /** The app's current model list, for per-model capabilities. Defaults to this connection's last listModels(). */
  getModels?: () => readonly ModelInfo[];
  /** Injected SDK client (tests). */
  client?: AnthropicLike;
  /** Base delay before re-sending a dropped stream (tests use 0). */
  retryDelayMs?: number;
}

/** Safety cap for paginating a (possibly misbehaving) Models endpoint. */
const MAX_LISTED_MODELS = 1000;

export class ApiConnection implements ClaudeConnection {
  readonly capabilities: ConnectionCapabilities = {
    mode: 'api',
    listModels: true,
    efforts: [...EFFORT_LEVELS],
    toolRounds: Infinity,
    toolResultImages: true,
    inputImages: true,
    fileProtocol: 'tools',
    maxParallel: 4,
    systemPrompt: true,
    usageReporting: true,
    modelChoice: true,
    maxInputBytes: Infinity,
  };

  // Private fields: the key never shows up in serialised or spread copies of the connection.
  readonly #apiKey: string;
  readonly #baseUrl: string | undefined;
  readonly #refusalFallback: boolean;
  readonly #getModels: (() => readonly ModelInfo[]) | undefined;
  readonly #retryDelayMs: number | undefined;
  readonly #features = new FeatureMemory();
  #client: AnthropicLike | undefined;
  #listed: ModelInfo[] = [];

  constructor(opts: ApiConnectionOptions) {
    this.#apiKey = opts.apiKey.trim();
    this.#baseUrl = opts.baseUrl?.trim() || undefined;
    this.#refusalFallback = opts.refusalFallback ?? true;
    this.#getModels = opts.getModels;
    this.#retryDelayMs = opts.retryDelayMs;
    this.#client = opts.client;
  }

  async testConnection(): Promise<{ ok: boolean; message: string; models?: number }> {
    try {
      const models = await this.listModels();
      const count = models.length;
      if (count === 0) return { ok: true, message: 'Connected, but no models are available to this API key.', models: 0 };
      return { ok: true, message: `Connected. ${count} model${count === 1 ? '' : 's'} available.`, models: count };
    } catch (err) {
      return { ok: false, message: describeError(toClaudeError(err, this.#errorContext())) };
    }
  }

  async listModels(): Promise<ModelInfo[]> {
    try {
      const models: ModelInfo[] = [];
      for await (const record of this.#sdk().models.list({ limit: 100 })) {
        if (record && typeof record.id === 'string' && record.id) models.push(mapApiModel(record));
        if (models.length >= MAX_LISTED_MODELS) break;
      }
      this.#listed = sortModels(models);
      return [...this.#listed];
    } catch (err) {
      throw toClaudeError(err, this.#errorContext());
    }
  }

  async runAgent(spec: AgentRunSpec): Promise<AgentResult> {
    let client: AnthropicLike;
    try {
      client = this.#sdk();
    } catch (err) {
      return this.#setupFailure(spec, err);
    }
    return runAgentLoop(spec, {
      client,
      model: modelInfoFor(spec.model, this.#models()),
      refusalFallback: this.#refusalFallback,
      features: this.#features,
      secret: this.#apiKey,
      customBaseUrl: !!this.#baseUrl,
      retryDelayMs: this.#retryDelayMs,
    });
  }

  async complete(req: CompleteRequest): Promise<CompleteResult> {
    let client: AnthropicLike;
    try {
      client = this.#sdk();
    } catch (err) {
      throw toClaudeError(err, this.#errorContext(req.model));
    }
    return completeOnce(req, {
      client,
      model: modelInfoFor(req.model, this.#models()),
      refusalFallback: this.#refusalFallback,
      features: this.#features,
      secret: this.#apiKey,
      customBaseUrl: !!this.#baseUrl,
      retryDelayMs: this.#retryDelayMs,
    });
  }

  #sdk(): AnthropicLike {
    this.#client ??= createSdkClient({ apiKey: this.#apiKey, baseUrl: this.#baseUrl });
    return this.#client;
  }

  #models(): readonly ModelInfo[] {
    const fromApp = this.#getModels?.() ?? [];
    return fromApp.length > 0 ? fromApp : this.#listed;
  }

  #errorContext(model?: string): ErrorContext {
    return { secret: this.#apiKey, model, customBaseUrl: !!this.#baseUrl };
  }

  #setupFailure(spec: AgentRunSpec, err: unknown): AgentResultDetails {
    const error = toClaudeError(err, this.#errorContext(spec.model));
    return {
      text: '',
      fullText: '',
      stopReason: 'error',
      usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      turns: 0,
      modelUsed: spec.model,
      transcript: spec.resume ?? { adapter: 'api', model: spec.model, data: [] },
      error: describeError(error),
      claudeError: error,
    };
  }
}
