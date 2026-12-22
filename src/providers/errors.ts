import type { ProviderErrorCode } from '../services';
import type { MediaCapability, ProviderId } from '../types';

export const PROVIDER_NAMES: Record<ProviderId, string> = {
  openai: 'OpenAI',
  elevenlabs: 'ElevenLabs',
  gemini: 'Google Gemini',
  fal: 'fal.ai',
};

const BILLING_HINTS: Record<ProviderId, string> = {
  openai: 'Add credits or raise the usage limit at platform.openai.com (Settings → Billing).',
  elevenlabs: 'Upgrade the plan or wait for the monthly credits to reset (elevenlabs.io → Subscription).',
  gemini: "Turn on billing for the key's project in Google AI Studio — most media models are paid-only.",
  fal: 'Top up the balance at fal.ai (Dashboard → Billing).',
};

/** Structured error thrown by every ProviderService call. `message` is safe to show to the user. */
export class ProviderError extends Error {
  readonly code: ProviderErrorCode;
  readonly provider?: ProviderId;
  readonly status?: number;
  /** Suggested wait before retrying (rate limits), when the provider said so. */
  readonly retryAfterMs?: number;

  constructor(
    code: ProviderErrorCode,
    message: string,
    init: { provider?: ProviderId; status?: number; retryAfterMs?: number; cause?: unknown } = {},
  ) {
    super(message, init.cause === undefined ? undefined : { cause: init.cause });
    this.name = 'ProviderError';
    this.code = code;
    this.provider = init.provider;
    this.status = init.status;
    this.retryAfterMs = init.retryAfterMs;
  }
}

export function isProviderError(value: unknown): value is ProviderError {
  return value instanceof ProviderError;
}

/**
 * Errors worth retrying while following a long job (the job itself is still fine): network blips,
 * one request running past its own time limit or a gateway 408/504, rate limits and 5xx. A user
 * cancel or the overall deadline aborts the job signal instead, and poll() checks that first.
 */
export function isTransient(error: ProviderError): boolean {
  if (error.code === 'network' || error.code === 'rate_limited' || error.code === 'timeout') return true;
  return error.code === 'unknown' && (error.status === undefined || error.status >= 500);
}

const MAX_DETAIL = 280;

/**
 * Removes secrets from text that came back from a provider (some echo a masked key in auth
 * errors). Known keys are removed verbatim; key-shaped tokens are masked as a second line of defence.
 */
export function redact(text: string, secrets: readonly string[] = []): string {
  let out = text;
  for (const secret of secrets) {
    if (secret && secret.length >= 6) out = out.split(secret).join('[key]');
  }
  return out
    .replace(/\bsk[-_][A-Za-z0-9_*.\-]{6,}/g, '[key]')
    .replace(/\bAIza[0-9A-Za-z_\-]{10,}/g, '[key]')
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:[0-9a-f]{8,}\b/gi, '[key]')
    .replace(/\b(?:Bearer|Key)\s+[A-Za-z0-9_.:\-]{12,}/g, '[key]')
    .replace(/[A-Za-z0-9_\-]{40,}/g, '[redacted]');
}

export function cleanDetail(text: string | undefined, secrets: readonly string[] = []): string | undefined {
  if (!text) return undefined;
  const flat = redact(String(text), secrets).replace(/\s+/g, ' ').trim();
  if (!flat) return undefined;
  return flat.length > MAX_DETAIL ? `${flat.slice(0, MAX_DETAIL - 1)}…` : flat;
}

function withDetail(detail: string | undefined, fallback = '.'): string {
  return detail ? `: ${detail.replace(/[.\s]+$/, '')}.` : fallback;
}

/** Human-readable message (with the fix) for a provider error code. */
export function friendlyMessage(
  code: ProviderErrorCode,
  provider: ProviderId | undefined,
  opts: { detail?: string; status?: number; timeoutMs?: number; viaRelay?: boolean; retryAfterMs?: number } = {},
): string {
  const name = provider ? PROVIDER_NAMES[provider] : 'The media provider';
  const { detail } = opts;
  switch (code) {
    case 'auth':
      return provider
        ? `${name} rejected the API key${detail ? ` (${detail.replace(/[.\s]+$/, '')})` : ''}. Check your ${name} key in Settings.`
        : 'The API key was rejected. Check your key in Settings.';
    case 'quota':
      return `${name} says the account is out of credits or over its quota. ${provider ? BILLING_HINTS[provider] : ''}`.trim();
    case 'rate_limited': {
      const wait = opts.retryAfterMs && opts.retryAfterMs > 1000 ? ` about ${Math.ceil(opts.retryAfterMs / 1000)} s` : ' a minute';
      return `${name} is rate-limiting requests right now. Wait${wait} and try again.`;
    }
    case 'policy':
      return `${name} blocked this request with its safety filters${withDetail(detail)} Rephrase the prompt (or pick different reference images) and try again.`;
    case 'invalid':
      return `${name} couldn't process the request${withDetail(detail)}`;
    case 'cors':
      return opts.viaRelay
        ? `The CORS relay refused the request to ${name}. Check the relay URL in Settings and that its ALLOWED_ORIGINS includes this app (see proxy/README.md).`
        : `Your browser blocked the direct call to ${name} (CORS). Deploy the CORS relay (proxy/README.md) and add its URL in Settings → Providers, then try again.`;
    case 'network':
      return opts.viaRelay
        ? `Couldn't reach the CORS relay. Check your connection and the relay URL in Settings.`
        : `Couldn't reach ${name}. Check your internet connection and try again.`;
    case 'timeout': {
      const mins = opts.timeoutMs ? Math.max(1, Math.round(opts.timeoutMs / 60000)) : undefined;
      return `${name} took too long${mins ? ` (over ${mins} min)` : ''}. Try again, or choose a faster model in Settings → Providers.`;
    }
    case 'cancelled':
      return 'Cancelled.';
    case 'no_provider':
      return 'No media provider is set up for this. Add a provider key in Settings → Providers.';
    case 'unknown':
    default:
      return `${name} returned an unexpected error${opts.status ? ` (HTTP ${opts.status})` : ''}${withDetail(detail)} Try again in a moment.`;
  }
}

export function makeError(
  code: ProviderErrorCode,
  provider: ProviderId | undefined,
  opts: { detail?: string; status?: number; timeoutMs?: number; viaRelay?: boolean; retryAfterMs?: number; cause?: unknown } = {},
): ProviderError {
  return new ProviderError(code, friendlyMessage(code, provider, opts), {
    provider,
    status: opts.status,
    retryAfterMs: opts.retryAfterMs,
    cause: opts.cause,
  });
}

export function cancelledError(provider?: ProviderId): ProviderError {
  return new ProviderError('cancelled', 'Cancelled.', { provider });
}

const CAPABILITY_WORDS: Record<MediaCapability, string> = {
  image: 'images',
  video: 'video',
  speech: 'voice-over',
  sound: 'sound effects',
  music: 'music',
};

export function noProviderError(cap: MediaCapability, supporting: ProviderId[], extra?: string): ProviderError {
  const names = supporting.map((id) => PROVIDER_NAMES[id]);
  const list = names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} or ${names[names.length - 1]}`;
  const article = /^[aeiou]/i.test(list) ? 'an' : 'a';
  const message = extra ?? `No provider for ${CAPABILITY_WORDS[cap]} is set up. Add ${list ? `${article} ${list} key` : 'a provider key'} in Settings → Providers.`;
  return new ProviderError('no_provider', message);
}

// ─────────────────────────── HTTP error classification ───────────────────────────

/** Machine codes (OpenAI error.code, Google reasons, fal/FastAPI types) that mean "blocked by safety filters". */
const POLICY_CODE_RE = /moderation_blocked|content_policy|policy_violation|image_safety|prohibited_content|blocklist|\bsafety\b|nsfw/i;
/** Provider prose that means the same, for providers that only send text. */
const POLICY_TEXT_RE =
  /content polic|policy violation|violat(?:es|ed|ion) (?:of )?(?:our|the)? ?(?:usage |content )?polic|safety (?:system|filter|checker|reasons)|flagged (?:by|as)|(?:was|has been) blocked|prohibited|\bnsfw\b|not allowed to generate|inappropriate content|responsible ai/i;
const QUOTA_CODE_RE = /insufficient_quota|quota_exceeded|payment_required|paid_plan_required|billing|detected_unusual_activity/;
const QUOTA_TEXT_RE =
  /insufficient[_ ]quota|quota[_ ]exceeded|exceeded your current quota|billing|insufficient (?:credits|balance|funds)|out of credits|credits? (?:exhausted|balance)|exhausted balance|user is locked|payment|paid plan|limit: 0|free tier/i;
const RATE_TEXT_RE = /per ?minute|per ?second|rate[_ ]?limit|too many requests|concurrent|retry in [\d.]+ ?s|try again in/i;
/** A zero allowance (Gemini's free tier for paid-only models) never resets by waiting, whatever "retry in" says. */
const ZERO_LIMIT_RE = /\blimit: ?0(?!\d|\.\d)/i;
const AUTH_CODE_RE = /api_key_invalid|invalid_api_key|invalid_key|unauthenticated|incorrect api key|missing_permissions/;
/** A valid key without a permission (OpenAI restricted keys: "insufficient permissions … Missing scopes: …"). */
export const SCOPE_TEXT_RE = /insufficient permissions|missing scopes?\b/i;

export interface ParsedHttpError {
  code: ProviderErrorCode;
  detail?: string;
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value : undefined;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}

/** Pulls the provider's own error text and machine code out of a JSON (or text) error body. */
export function extractErrorInfo(body: unknown): { message?: string; codes: string[] } {
  const codes: string[] = [];
  const root = record(body);
  if (!root) return { message: str(body), codes };
  // OpenAI {error:{message,type,code}} · Google {error:{message,status,details:[{reason}]}}
  const err = record(root.error);
  if (err) {
    for (const k of ['code', 'type', 'status']) {
      const v = err[k];
      if (typeof v === 'string') codes.push(v);
    }
    const details = Array.isArray(err.details) ? err.details : [];
    for (const d of details) {
      const reason = record(d)?.reason;
      if (typeof reason === 'string') codes.push(reason);
    }
    return { message: str(err.message), codes };
  }
  if (typeof root.error === 'string') return { message: root.error, codes };
  // ElevenLabs {detail:{status,message}} · fal/FastAPI {detail:"…"} or {detail:[{msg,type}]}
  const detail = root.detail;
  const detailRec = record(detail);
  if (detailRec) {
    if (typeof detailRec.status === 'string') codes.push(detailRec.status);
    if (typeof detailRec.code === 'string') codes.push(detailRec.code);
    return { message: str(detailRec.message) ?? str(detailRec.msg), codes };
  }
  if (Array.isArray(detail)) {
    const first = record(detail[0]);
    if (first) {
      if (typeof first.type === 'string') codes.push(first.type);
      const loc = Array.isArray(first.loc) ? first.loc.filter((x) => typeof x === 'string' && x !== 'body').join('.') : '';
      const msg = str(first.msg) ?? str(first.message);
      return { message: msg ? (loc ? `${loc}: ${msg}` : msg) : undefined, codes };
    }
  }
  if (typeof detail === 'string') return { message: detail, codes };
  return { message: str(root.message) ?? str(root.error_message), codes };
}

/** Maps an HTTP failure to an error code using the status, the provider's machine codes and its message. */
export function classifyHttpError(status: number, body: unknown): ParsedHttpError {
  const { message, codes } = extractErrorInfo(body);
  const codeText = codes.join(' ').toLowerCase();
  const text = message ?? '';
  const clientError = status >= 400 && status < 500;

  if (POLICY_CODE_RE.test(codeText) || (clientError && status !== 429 && POLICY_TEXT_RE.test(text) && !QUOTA_TEXT_RE.test(text))) {
    return { code: 'policy', detail: message };
  }
  if (status === 402 || QUOTA_CODE_RE.test(codeText)) return { code: 'quota', detail: message };
  if (AUTH_CODE_RE.test(codeText) || status === 401) {
    // A key without a scope is still a valid key: keep the provider's explanation.
    return { code: 'auth', detail: /missing_permissions/.test(codeText) || SCOPE_TEXT_RE.test(text) || status !== 401 ? message : undefined };
  }
  if (status === 429 || /resource_exhausted|rate_limit|too_many_concurrent_requests|system_busy/.test(codeText)) {
    if (ZERO_LIMIT_RE.test(text) || (QUOTA_TEXT_RE.test(text) && !RATE_TEXT_RE.test(text))) return { code: 'quota', detail: message };
    return { code: 'rate_limited', detail: message };
  }
  if (status === 403) return { code: QUOTA_TEXT_RE.test(text) ? 'quota' : 'auth', detail: message };
  if (status === 408 || status === 504) return { code: 'timeout', detail: message };
  if (clientError) return { code: 'invalid', detail: message };
  return { code: 'unknown', detail: message };
}

export function parseRetryAfter(value: string | null): number | undefined {
  if (!value) return undefined;
  const secs = Number(value);
  if (Number.isFinite(secs) && secs >= 0) return Math.min(secs * 1000, 10 * 60_000);
  const at = Date.parse(value);
  if (Number.isFinite(at)) return Math.max(0, Math.min(at - Date.now(), 10 * 60_000));
  return undefined;
}
