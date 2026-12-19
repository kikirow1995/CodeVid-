/** Warn once per distinct message key (AI-written code often repeats a mistake every frame). */
export type WarnFn = (key: string, message?: string) => void;

export function createWarnOnce(log: (level: 'warn', ...args: unknown[]) => void, limit = 200): WarnFn {
  const seen = new Set<string>();
  return (key: string, message?: string) => {
    if (seen.has(key) || seen.size >= limit) return;
    seen.add(key);
    try {
      log('warn', `[CV.fx] ${message ?? key}`);
    } catch {
      /* logging must never break rendering */
    }
  };
}

function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length || !b.length) return a.length + b.length;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}

/** " — did you mean 'x'?" for the closest candidate within a small edit distance, else ''. */
export function didYouMean(input: unknown, candidates: readonly string[]): string {
  if (typeof input !== 'string' || !input || input.length > 40) return '';
  const a = input.toLowerCase();
  const allowed = Math.max(1, Math.min(3, Math.floor(a.length / 3)));
  let best = '';
  let bestD = allowed + 1;
  for (const c of candidates) {
    const d = editDistance(a, c.toLowerCase());
    if (d < bestD) {
      bestD = d;
      best = c;
    }
  }
  return best ? ` — did you mean '${best}'?` : '';
}
