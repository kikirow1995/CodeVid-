/**
 * Defence in depth for API keys: content the agents produce (files, shortcuts, error text) is
 * checked against the keys configured in settings so a key can never leak into a project,
 * the shared library or the activity feed.
 */
import type { Settings } from '../types';

export function collectSecrets(settings: Settings | undefined): string[] {
  if (!settings) return [];
  const out: string[] = [];
  if (settings.connection?.apiKey) out.push(settings.connection.apiKey);
  for (const key of Object.values(settings.providers?.keys ?? {})) if (key) out.push(key);
  return out.filter((k) => typeof k === 'string' && k.trim().length >= 8).map((k) => k.trim());
}

export function containsSecret(text: string, secrets: string[]): boolean {
  if (!text) return false;
  return secrets.some((s) => text.includes(s));
}

export function scrubSecrets(text: string, secrets: string[]): string {
  let out = text;
  for (const s of secrets) if (out.includes(s)) out = out.split(s).join('[redacted]');
  return out;
}
