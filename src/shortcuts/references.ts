/**
 * Finds CV.lib shortcut names referenced by project code so the preview can inline them:
 *   CV.lib.name   CV.lib?.name   CV.lib['name']   CV.lib["name"]   const { a, b: x } = CV.lib
 * CV.lib.define(…) is the registration method, not a reference.
 */

const DOT = /\bCV\s*\.\s*lib\s*(?:\?\.|\.)\s*([A-Za-z_$][\w$]*)/g;
const BRACKET = /\bCV\s*\.\s*lib\s*(?:\?\.)?\s*\[\s*(['"`])([A-Za-z_$][\w$]*)\1\s*\]/g;
const DESTRUCTURE = /\b(?:const|let|var)\s*\{([^{}]*)\}\s*=\s*(?:window\s*\.\s*)?CV\s*\.\s*lib\b/g;
const IDENT = /^[A-Za-z_$][\w$]*$/;

/** Files that never run in the preview (docs, data, styles). */
const NON_CODE = /\.(md|markdown|txt|json|css|csv|svg|xml|yml|yaml)$/i;

export function referencedNames(source: string): string[] {
  const found = new Set<string>();
  if (!source || !source.includes('lib')) return [];
  for (const m of source.matchAll(DOT)) found.add(m[1]);
  for (const m of source.matchAll(BRACKET)) found.add(m[2]);
  for (const m of source.matchAll(DESTRUCTURE)) {
    for (const part of m[1].split(',')) {
      const key = part.split(/[:=]/)[0].trim();
      if (IDENT.test(key)) found.add(key);
    }
  }
  found.delete('define');
  return [...found];
}

/** Sorted, unique CV.lib names referenced by any code file of a project. */
export function referencedIn(files: Record<string, { content: string }>): string[] {
  const names = new Set<string>();
  for (const [path, file] of Object.entries(files || {})) {
    if (NON_CODE.test(path)) continue;
    const content = typeof file === 'string' ? (file as string) : file?.content;
    if (typeof content !== 'string') continue;
    for (const n of referencedNames(content)) names.add(n);
  }
  return [...names].sort();
}
