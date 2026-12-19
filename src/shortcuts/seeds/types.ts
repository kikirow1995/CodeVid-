import type { ShortcutDraft } from '../../services';

/**
 * A built-in shortcut. Bump `seedVersion` whenever its content changes: installs that still
 * hold the previous, unedited version are upgraded; edited copies are never overwritten.
 */
export interface SeedShortcut extends ShortcutDraft {
  seedVersion: number;
}

/**
 * Tagged template for code and markdown in seed files: the text is taken RAW (so "\n" inside
 * code stays an escape sequence of the generated code), escaped backticks/"${" are unescaped,
 * and the common indentation is removed.
 */
export function js(strings: TemplateStringsArray, ...values: unknown[]): string {
  let out = strings.raw[0];
  for (let i = 0; i < values.length; i++) out += String(values[i]) + strings.raw[i + 1];
  return dedent(out.replace(/\\`/g, '`').replace(/\\\$\{/g, '${'));
}

/** Same as `js`, for markdown bodies. */
export const md = js;

/** Remove the common indentation and the first/last blank lines. */
export function dedent(text: string): string {
  const lines = text.replace(/^\n/, '').replace(/\n[ \t]*$/, '').split('\n');
  let indent = Infinity;
  for (const line of lines) {
    if (!line.trim()) continue;
    const m = /^[ \t]*/.exec(line);
    indent = Math.min(indent, m ? m[0].length : 0);
  }
  if (!Number.isFinite(indent) || indent === 0) return lines.join('\n');
  return lines.map((l) => l.slice(Math.min(indent, l.length - l.trimStart().length))).join('\n');
}
