/**
 * Tolerant extraction of a JSON value from model text: the whole text, else the last
 * ```json fenced block, else the last balanced {...} / [...] that parses. Never evaluates code.
 */

const FENCE = /```(?:json|JSON)?[ \t]*\r?\n([\s\S]*?)```/g;

export function extractJson(text: string): unknown {
  const trimmed = text.trim();
  if (!trimmed) return undefined;
  const whole = tryParse(trimmed);
  if (whole.ok) return whole.value;

  const fenced = [...trimmed.matchAll(FENCE)].map((m) => m[1]).reverse();
  for (const block of fenced) {
    const parsed = tryParse(block.trim());
    if (parsed.ok) return parsed.value;
  }

  for (const candidate of balancedCandidates(trimmed).reverse()) {
    const parsed = tryParse(candidate);
    if (parsed.ok) return parsed.value;
  }
  return undefined;
}

function tryParse(text: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    return { ok: false };
  }
}

/** Top-level bracketed spans, skipping brackets inside JSON strings. */
function balancedCandidates(text: string): string[] {
  const spans: string[] = [];
  let depth = 0;
  let start = -1;
  let inString = false;
  let escaped = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      if (depth > 0) inString = true;
    } else if (ch === '{' || ch === '[') {
      if (depth === 0) start = i;
      depth++;
    } else if ((ch === '}' || ch === ']') && depth > 0) {
      depth--;
      if (depth === 0 && start >= 0) {
        spans.push(text.slice(start, i + 1));
        start = -1;
      }
    }
  }
  return spans;
}
