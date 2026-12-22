/**
 * Pure assembly of the preview document from project files, runtime bundle texts and CV.lib
 * shortcut code — the "Generated project format" rules of docs/ARCHITECTURE.md:
 *
 *   <head>  base meta/style → [prelude] → codevid.js → codevid-3d.js? → codevid-export.js?
 *           → CV.lib defines → unreferenced *.css (alphabetical) → kept index.html head elements
 *   <body>  index.html body markup, project files referenced by <script src>/<link href> inlined
 *           in place → unreferenced *.js (alphabetical, main.js last) → [epilogue]
 *
 * Unreferenced scripts go right before an in-place main.js reference when index.html has one,
 * so main.js still runs last. Classic `<script defer>` tags (and `async` project files) move to
 * the end of <body>: inlined, `defer` means nothing, and `<head><script src="main.js" defer>`
 * must still run after the markup exists. Every inlined script ends with `//# sourceURL=<path>` and is
 * escaped with escapeInlineScript. Missing project files referenced by index.html become a
 * console message in the frame (visible to QA) instead of a silent CSP-blocked request.
 *
 * The project's own JS (files, inline index.html scripts, CV.lib code) runs with a guard call in
 * every loop body, and the guard is installed first in <head> (see loop-guard.ts): an endless loop
 * in the frame would otherwise freeze the app, which shares the frame's thread.
 */
import { escapeInlineScript } from '../../runtime/src/bridge-protocol';
import { escapeHtml, serializeAttrs, type HtmlAttr } from './html';
import { parseIndexHtml, type IndexSegment, type ParsedIndexHtml } from './index-html';
import { instrumentLoops, loopGuardScript } from './loop-guard';
import {
  ALLOWED_SCRIPT_HOSTS,
  compareCodePoints,
  compareScriptOrder,
  isAllowedScriptUrl,
  isCssPath,
  isExternalRef,
  isJsPath,
  isMainScript,
  resolveProjectRef,
  sourceUrlOf,
} from './paths';

export interface AssembleInput {
  title: string;
  files: Readonly<Record<string, { content: string }>>;
  bundles: { core: string; three?: string; exporter?: string };
  libs: readonly { name: string; code: string }[];
  /** Raw HTML placed in <head> before the runtime (the standalone export's bootstrap). */
  headPrelude?: string;
  /** Raw HTML placed at the very end of <body>. */
  bodyEpilogue?: string;
  /** Warnings logged in the frame's console right after the runtime loads. */
  notices?: readonly string[];
  /**
   * Install the loop guard and guard the project's loops (default true). Only the standalone
   * export leaves it out: it plays in a tab of its own, where it cannot freeze the app.
   */
  loopGuard?: boolean;
}

/** A piece of JS that ended up in the document, for syntax checking. */
export interface InlinedScript {
  file: string;
  code: string;
  module: boolean;
  /** Added to parser line numbers (inline scripts inside index.html). */
  lineOffset: number;
  /** Added to parser columns on the first line. */
  columnOffset: number;
  /** Reported position just past the original code: errors in wrapper text after it are clamped there. */
  end?: { line: number; column: number };
}

export interface AssembleOutput {
  html: string;
  scripts: InlinedScript[];
}

/** Frame base style: full-bleed black, no page scrolling, zooming or text selection. */
export const BASE_STYLE =
  'html,body{margin:0;height:100%;background:#000;overflow:hidden;touch-action:none;' +
  '-webkit-user-select:none;user-select:none;-webkit-touch-callout:none;-webkit-tap-highlight-color:transparent}';

const JS_TYPES = new Set(['', 'module', 'text/javascript', 'application/javascript', 'text/ecmascript', 'application/ecmascript']);

/** A JS string literal that is also safe inside an HTML <script> element. */
export function jsString(s: string): string {
  return JSON.stringify(s).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}

export function scriptTag(code: string, sourceUrl: string, attrs = ''): string {
  return `<script${attrs}>${escapeInlineScript(code)}\n//# sourceURL=${sourceUrlOf(sourceUrl)}</script>`;
}

export function escapeInlineStyle(css: string): string {
  return css.replace(/<\/(style)/gi, '<\\/$1');
}

function styleTag(css: string, sourceUrl: string, attrs = ''): string {
  return `<style${attrs}>${escapeInlineStyle(css)}\n/*# sourceURL=${sourceUrlOf(sourceUrl)} */</style>`;
}

export function consoleScript(level: 'error' | 'warn', message: string): string {
  return `<script>console.${level}(${jsString(`[CodeVid] ${message}`)})</script>`;
}

/** Shortcut code (a function expression) without trailing semicolons, so it fits inside "( … )". */
export function normalizeLibCode(code: string): string {
  return code.replace(/[\s;]+$/, '');
}

export function libSourceUrl(name: string): string {
  return `lib/${name.replace(/[^\w$.-]/g, '_')}.js`;
}

/** `<script>try{CV.lib.define("name",(CODE))}catch(e){console.error("[CV.lib name]",e)}</script>` (loops guarded unless `guard` is false). */
export function libTag(name: string, code: string, guard = true): string {
  const js = `try{CV.lib.define(${jsString(name)},(${normalizeLibCode(code)}\n))}catch(e){console.error(${jsString(`[CV.lib ${name}]`)},e)}`;
  const file = libSourceUrl(name);
  return scriptTag(guard ? instrumentLoops(js, { file }) : js, file);
}

const attrOf = (attrs: HtmlAttr[], name: string) => attrs.find((a) => a.name === name)?.value ?? undefined;
const hasAttr = (attrs: HtmlAttr[], name: string) => attrs.some((a) => a.name === name);

const EMPTY_INDEX: ParsedIndexHtml = { head: [], body: [], bodyAttrs: '' };

export function assembleDocument(input: AssembleInput): AssembleOutput {
  const { files } = input;
  const guard = input.loopGuard !== false;
  const guarded = (code: string, opts: Parameters<typeof instrumentLoops>[1]) => (guard ? instrumentLoops(code, opts) : code);
  const scripts: InlinedScript[] = [];
  const queued = new Set<string>();
  const referenced = new Set<string>();
  /** Deferred script tags, in document order: they run after the body markup. */
  const deferred: { html: string; main: boolean }[] = [];
  const index = files['index.html'];
  const parsed = index ? parseIndexHtml(index.content) : EMPTY_INDEX;

  const inlineFile = (path: string, module: boolean, attrs: string): string => {
    referenced.add(path);
    const code = files[path].content;
    if (!queued.has(path)) {
      queued.add(path);
      scripts.push({ file: path, code, module, lineOffset: 0, columnOffset: 0 });
    }
    return scriptTag(guarded(code, { file: path, module }), path, attrs);
  };

  /** Render one index.html segment; `main` marks an in-place main.js reference. */
  const render = (seg: IndexSegment): { html: string; main: boolean } => {
    if (seg.kind === 'markup') return { html: seg.text, main: false };
    if (seg.kind === 'link') {
      const path = resolveProjectRef(seg.href, files);
      if (path) {
        referenced.add(path);
        const media = attrOf(seg.attrs, 'media');
        return { html: styleTag(files[path].content, path, media ? ` media="${escapeHtml(media)}"` : ''), main: false };
      }
      if (!isExternalRef(seg.href)) {
        return { html: consoleScript('warn', `index.html links the stylesheet "${seg.href}", but the project has no such file.`), main: false };
      }
      return { html: seg.text, main: false };
    }
    const type = (attrOf(seg.attrs, 'type') ?? '').trim().toLowerCase();
    const module = type === 'module';
    if (seg.src !== null) {
      const path = resolveProjectRef(seg.src, files);
      const later = !module && (hasAttr(seg.attrs, 'defer') || (path !== null && hasAttr(seg.attrs, 'async')));
      const place = (part: { html: string; main: boolean }) => {
        if (!later) return part;
        deferred.push(part);
        return { html: '', main: false };
      };
      if (path) {
        const omit = ['src', 'integrity', 'crossorigin', 'charset'];
        // Module scripts keep defer/async (an inline module still honours async); moved classic ones drop them.
        const attrs = serializeAttrs(seg.attrs, later ? [...omit, 'defer', 'async'] : omit);
        return place({ html: inlineFile(path, module, attrs), main: isMainScript(path) });
      }
      if (!isExternalRef(seg.src)) {
        return {
          html: consoleScript('error', `index.html loads "${seg.src}", but the project has no such file. Create it or remove the <script> tag.`),
          main: false,
        };
      }
      const blocked = isAllowedScriptUrl(seg.src)
        ? ''
        : consoleScript('error', `"${seg.src}" cannot load: scripts may only come from ${ALLOWED_SCRIPT_HOSTS.map((h) => `https://${h}`).join(', ')}.`);
      // `<script src=… />` would swallow the following markup in a browser: close it properly.
      // A deferred CDN script at the end of <body> loads in order with the deferred project files.
      const tag = later ? `<script${serializeAttrs(seg.attrs, ['defer'])}></script>` : seg.selfClosed ? `<script${serializeAttrs(seg.attrs)}></script>` : seg.text;
      return place({ html: blocked + tag, main: false });
    }
    if (JS_TYPES.has(type) && seg.code.trim()) {
      scripts.push({ file: 'index.html', code: seg.code, module, lineOffset: seg.line - 1, columnOffset: seg.column });
      const code = guarded(seg.code, { file: 'index.html', module, lineOffset: seg.line - 1 });
      if (code !== seg.code) {
        const after = seg.codeOffset + seg.code.length;
        return { html: seg.text.slice(0, seg.codeOffset) + code + seg.text.slice(after), main: false };
      }
    }
    return { html: seg.selfClosed ? '' : seg.text, main: false };
  };

  const headParts = parsed.head.map((s) => render(s).html);
  const bodyParts = parsed.body.map(render);
  bodyParts.push(...deferred);

  const paths = Object.keys(files);
  const css = paths.filter((p) => isCssPath(p) && !referenced.has(p)).sort(compareCodePoints);
  const js = paths.filter((p) => isJsPath(p) && !referenced.has(p)).sort(compareScriptOrder);
  const cssHtml = css.map((p) => styleTag(files[p].content, p));
  const jsHtml = js.map((p) => inlineFile(p, false, '')).join('\n');

  const libHtml = input.libs.map((l) => {
    const code = normalizeLibCode(l.code);
    const lines = code.split('\n');
    const end = { line: lines.length, column: lines[lines.length - 1].length + 1 };
    scripts.push({ file: libSourceUrl(l.name), code: `(${code}\n)`, module: false, lineOffset: 0, columnOffset: -1, end });
    return libTag(l.name, l.code, guard);
  });

  const mainAt = bodyParts.findIndex((p) => p.main);
  let body = '';
  for (let i = 0; i < bodyParts.length; i++) {
    if (i === mainAt && jsHtml) body += `${jsHtml}\n`;
    body += bodyParts[i].html;
  }
  if (mainAt < 0 && jsHtml) body += `${body ? '\n' : ''}${jsHtml}`;

  const { bundles } = input;
  const html = [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, user-scalable=no">',
    `<title>${escapeHtml(input.title.trim() || 'CodeVid')}</title>`,
    `<style>${BASE_STYLE}</style>`,
    guard ? scriptTag(loopGuardScript(), 'codevid-loop-guard.js') : '',
    input.headPrelude ?? '',
    scriptTag(bundles.core, 'codevid.js'),
    bundles.three !== undefined ? scriptTag(bundles.three, 'codevid-3d.js') : '',
    bundles.exporter !== undefined ? scriptTag(bundles.exporter, 'codevid-export.js') : '',
    ...(input.notices ?? []).map((n) => consoleScript('warn', n)),
    ...libHtml,
    ...cssHtml,
    ...headParts,
    '</head>',
    `<body${parsed.bodyAttrs}>`,
    body,
    input.bodyEpilogue ?? '',
    '</body>',
    '</html>',
  ]
    .filter((part) => part !== '')
    .join('\n');

  return { html, scripts };
}

const THREE_RE = /\bCV\s*\.\s*three\b|\bCV\s*\[\s*['"]three['"]\s*\]|\bTHREE\b/;

/** The 3D bundle is needed when code mentions CV.three / THREE, or the project is an environment. */
export function detects3d(files: Readonly<Record<string, { content: string }>>, kind?: string, libCode: readonly string[] = []): boolean {
  if (kind === 'environment') return true;
  for (const path of Object.keys(files)) {
    if (/\.(?:js|html?)$/i.test(path) && THREE_RE.test(files[path].content)) return true;
  }
  return libCode.some((c) => THREE_RE.test(c));
}
