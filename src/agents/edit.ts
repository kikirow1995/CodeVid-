/**
 * edit_file semantics: replace an exact, unique occurrence of `find` (or every occurrence with
 * replaceAll). When the text isn't found, the error shows where similar text is so the agent can
 * copy it exactly on the next try.
 */

export type EditResult = { ok: true; content: string; count: number } | { ok: false; error: string };

export interface EditSpec {
  find: string;
  replace: string;
  replaceAll?: boolean;
}

export function applyEdit(content: string, spec: EditSpec): EditResult {
  const { find, replace, replaceAll = false } = spec;
  if (typeof find !== 'string' || find.length === 0) return { ok: false, error: '`find` is empty. Copy the exact text to replace (a few whole lines are best).' };
  if (find === replace) return { ok: false, error: '`find` and `replace` are identical, so nothing would change.' };

  let positions = findAll(content, find);
  let effectiveFind = find;
  let effectiveReplace = replace;
  // Files written on Windows-style line endings: match \n against \r\n transparently.
  if (positions.length === 0 && content.includes('\r\n') && !find.includes('\r\n')) {
    effectiveFind = find.replace(/\n/g, '\r\n');
    effectiveReplace = replace.replace(/\r?\n/g, '\r\n');
    positions = findAll(content, effectiveFind);
  }
  if (positions.length === 0) return { ok: false, error: notFoundMessage(content, find) };
  if (positions.length > 1 && !replaceAll) {
    const lines = positions.slice(0, 8).map((p) => lineAt(content, p));
    return {
      ok: false,
      error: `\`find\` matches ${positions.length} places (lines ${lines.join(', ')}${positions.length > 8 ? ', …' : ''}). Include more surrounding lines so it matches exactly one place, or set replaceAll: true to change all of them.`,
    };
  }
  const targets = replaceAll ? positions : positions.slice(0, 1);
  let out = '';
  let last = 0;
  for (const pos of targets) {
    out += content.slice(last, pos) + effectiveReplace;
    last = pos + effectiveFind.length;
  }
  out += content.slice(last);
  return { ok: true, content: out, count: targets.length };
}

/** Apply several FIND/REPLACE pairs in order (inline protocol EDIT blocks). Stops at the first failure. */
export function applyEdits(content: string, edits: EditSpec[]): EditResult & { applied?: number } {
  let current = content;
  let total = 0;
  for (let i = 0; i < edits.length; i++) {
    const r = applyEdit(current, edits[i]);
    if (!r.ok) {
      const prefix = edits.length > 1 ? `Change ${i + 1} of ${edits.length}: ` : '';
      return { ok: false, error: prefix + r.error, applied: i };
    }
    current = r.content;
    total += r.count;
  }
  return { ok: true, content: current, count: total, applied: edits.length };
}

/** Non-overlapping occurrence positions. */
export function findAll(haystack: string, needle: string): number[] {
  const out: number[] = [];
  if (!needle) return out;
  let i = haystack.indexOf(needle);
  while (i !== -1) {
    out.push(i);
    i = haystack.indexOf(needle, i + needle.length);
  }
  return out;
}

export function lineAt(content: string, index: number): number {
  let n = 1;
  for (let i = 0; i < index && i < content.length; i++) if (content.charCodeAt(i) === 10) n++;
  return n;
}

const collapse = (s: string) => s.replace(/\s+/g, ' ').trim();

function notFoundMessage(content: string, find: string): string {
  const base = '`find` was not found in the file.';
  const lines = content.split('\n');

  // 1) Same text with different whitespace/indentation?
  const target = collapse(find);
  if (target.length >= 8) {
    const hit = locateCollapsed(content, target);
    if (hit) {
      const snippet = numbered(lines, hit.start, hit.end);
      return `${base} The same text exists with different whitespace or indentation at lines ${hit.start + 1}-${hit.end + 1}. Copy it exactly:\n${snippet}`;
    }
  }

  // 2) Point at the line most similar to the first meaningful line of `find`.
  const firstLine = find.split('\n').map((l) => l.trim()).find((l) => l.length >= 4);
  if (firstLine) {
    let best = -1;
    let bestScore = 0;
    const want = tokens(firstLine);
    for (let i = 0; i < lines.length; i++) {
      const t = lines[i].trim();
      if (!t) continue;
      const score = t === firstLine ? 1 : t.includes(firstLine) || firstLine.includes(t) ? 0.8 : overlap(want, tokens(t));
      if (score > bestScore) {
        bestScore = score;
        best = i;
      }
    }
    if (best >= 0 && bestScore >= 0.4) {
      const start = Math.max(0, best - 3);
      const end = Math.min(lines.length - 1, best + 6);
      return `${base} The closest match is around line ${best + 1}; the file currently reads:\n${numbered(lines, start, end)}\nRead the file again (read_file) and copy the text exactly, or rewrite the whole file with write_file.`;
    }
  }
  return `${base} The file has ${content.endsWith('\n') ? lines.length - 1 : lines.length} lines. Read it again (read_file) and copy the exact text, or rewrite the whole file with write_file.`;
}

function locateCollapsed(content: string, target: string): { start: number; end: number } | null {
  // Collapse whitespace in the whole file while remembering the line of every kept character.
  let out = '';
  const lineOf: number[] = [];
  let line = 0;
  let pendingSpace = false;
  for (let i = 0; i < content.length; i++) {
    const c = content.charCodeAt(i);
    if (c === 10) line++;
    if (c === 32 || c === 9 || c === 10 || c === 13 || c === 11 || c === 12) {
      pendingSpace = out.length > 0;
      continue;
    }
    if (pendingSpace) {
      out += ' ';
      lineOf.push(line);
      pendingSpace = false;
    }
    out += content[i];
    lineOf.push(line);
  }
  const idx = out.indexOf(target);
  if (idx < 0) return null;
  return { start: lineOf[idx], end: lineOf[Math.min(lineOf.length - 1, idx + target.length - 1)] };
}

function numbered(lines: string[], start: number, end: number): string {
  const out: string[] = [];
  for (let i = start; i <= end && i < lines.length; i++) out.push(`${String(i + 1).padStart(4)}| ${lines[i]}`);
  return out.join('\n');
}

function tokens(s: string): Set<string> {
  return new Set(s.toLowerCase().split(/[^a-z0-9_$]+/).filter((t) => t.length > 1));
}

function overlap(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let n = 0;
  for (const t of a) if (b.has(t)) n++;
  return n / Math.max(a.size, b.size);
}
