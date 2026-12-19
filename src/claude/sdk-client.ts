/** The real Anthropic SDK client behind the AnthropicLike port. */
import Anthropic from '@anthropic-ai/sdk';
import type { AnthropicLike } from './wire';

export interface SdkClientOptions {
  apiKey: string;
  baseUrl?: string;
}

/** Per-request timeout (long agent turns stream for minutes). */
export const REQUEST_TIMEOUT_MS = 10 * 60 * 1000;

export function createSdkClient(opts: SdkClientOptions): AnthropicLike {
  return new Anthropic({
    apiKey: opts.apiKey,
    baseURL: opts.baseUrl || undefined,
    // The key never leaves this device except as a header to the API (or the user's gateway).
    dangerouslyAllowBrowser: true,
    maxRetries: 2,
    timeout: REQUEST_TIMEOUT_MS,
  });
}
