/**
 * Defense in depth for anything user-visible or logged: API keys must never appear in toasts,
 * error messages, exports or logs, even when a service echoes one back.
 */
import { settings } from './state';

const KEY_PATTERNS: RegExp[] = [
  /sk-ant-[A-Za-z0-9_-]{6,}/g, // Anthropic
  /sk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{20,}/g, // OpenAI
  /AIza[0-9A-Za-z_-]{20,}/g, // Google
  /\bBearer\s+[A-Za-z0-9._~+/=-]{12,}/gi,
  /(x-api-key|xi-api-key|api[_-]?key|authorization|key)(["']?\s*[:=]\s*["']?)[A-Za-z0-9._~+/=-]{12,}/gi,
];

function configuredKeys(): string[] {
  const s = settings.peek();
  const keys = [s.connection.apiKey, ...Object.values(s.providers.keys ?? {})];
  return keys.filter((k): k is string => typeof k === 'string' && k.length >= 8);
}

export function redactSecrets(text: string): string {
  if (!text) return text;
  let out = text;
  for (const key of configuredKeys()) out = out.split(key).join('••••');
  for (const pattern of KEY_PATTERNS) {
    out = out.replace(pattern, (match, label?: string, sep?: string) =>
      typeof label === 'string' && typeof sep === 'string' ? `${label}${sep}••••` : `${match.slice(0, 7)}••••`,
    );
  }
  return out;
}

/** Human-readable message of any thrown value, secrets removed. */
export function errorText(e: unknown, fallback = 'Something went wrong.'): string {
  let message = '';
  if (typeof e === 'string') message = e;
  else if (e && typeof e === 'object') {
    const { message: m, hint } = e as { message?: unknown; hint?: unknown };
    if (typeof m === 'string') message = m;
    if (typeof hint === 'string' && hint && !message.includes(hint)) message = message ? `${message} ${hint}` : hint;
  }
  message = message.trim();
  return redactSecrets(message || fallback);
}

export const isAbortError = (e: unknown): boolean =>
  !!e && typeof e === 'object' && ((e as { name?: unknown }).name === 'AbortError' || (e as { code?: unknown }).code === 'cancelled');
