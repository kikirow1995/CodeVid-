/**
 * src/claude — the connection to Claude and the model catalogue.
 *
 *   API key mode    → ApiConnection: Anthropic SDK, live Models API (new models appear by
 *                     themselves), manual streaming tool loop, prompt caching, refusal fallback.
 *   Claude-app mode → ClaudeAppConnection: `window.claude.use('sample')` on the viewer's own
 *                     Claude account when CodeVid runs as a Claude artifact.
 */
import type { ClaudeConnection } from '../services';
import type { ModelInfo, Settings } from '../types';
import { ApiConnection } from './api-connection';
import { ClaudeAppConnection } from './app-connection';
import { currentRuntime } from './app-runtime';

export { DEFAULT_MODEL_ID, KNOWN_MODELS, longPromptPricingFor, modelInfoFor, pricingFor, supportsServerFallback } from './catalogue';
export { clampEffort, compareNewestFirst, effortChoices, estimateCostUsd, isLongPrompt, latestModel, pickModelForTier, resolveModel, sortModels } from './model-select';
export { displayNameFor, parseModelId, tierForFamily, type ParsedModelId } from './model-id';
export { mapApiModel, type ApiModelRecord } from './model-map';
export { ClaudeError, describeError, isClaudeError, redactSecrets } from './errors';
export { ApiConnection, type ApiConnectionOptions } from './api-connection';
export { ClaudeAppConnection, type ClaudeAppConnectionOptions } from './app-connection';
export type { AgentResultDetails, ApiAgentEvents } from './agent-loop';
export { validateToolInput } from './schema-validate';
export { extractJson } from './json-extract';

export interface ConnectionEnv {
  /** Running inside Claude as an artifact (the `sample` capability may be available). */
  inClaudeApp: boolean;
  /**
   * The app's current model list (e.g. the `models` signal), used for per-model capabilities.
   * Optional: without it the connection uses its own last listModels() result, then the catalogue.
   */
  getModels?: () => readonly ModelInfo[];
}

/**
 * The connection for the current settings, or null when it can't work (no API key; Claude-app
 * mode outside Claude). Cheap: nothing is contacted until a method is called. Create a new one
 * whenever settings.connection or settings.run.refusalFallback change.
 */
export function createConnection(settings: Settings, env: ConnectionEnv): ClaudeConnection | null {
  if (settings.connection.mode === 'claude-app') return env.inClaudeApp ? new ClaudeAppConnection() : null;
  const apiKey = settings.connection.apiKey?.trim();
  if (!apiKey) return null;
  return new ApiConnection({
    apiKey,
    baseUrl: settings.connection.baseUrl,
    refusalFallback: settings.run.refusalFallback,
    getModels: env.getModels,
  });
}

/** True inside a Claude viewer (`window.claude.use` exists). Does not wait for `use()` to answer. */
export async function detectClaudeApp(): Promise<boolean> {
  return currentRuntime() !== undefined;
}
