/**
 * Splits a project's index.html into the parts the preview keeps (see "Generated project
 * format" in docs/ARCHITECTURE.md):
 *   - with a <body>: its content is the body; <style>, stylesheet/preconnect <link> and <script>
 *     elements of the head are kept, everything else in the head (title, meta, base…) is dropped;
 *   - without a <body>: the whole file is body markup (a lone <head>…</head> is still honoured).
 * Content after </body> is kept in the body, as browsers do. Scripts and stylesheet links become
 * separate segments so the assembler can inline project files in place.
 */
import { columnOf, getAttr, lineCounter, serializeAttrs, tokenizeHtml, type HtmlAttr, type HtmlToken, type StartTagToken } from './html';

export interface ScriptSegment {
  kind: 'script';
  attrs: HtmlAttr[];
  /** The src attribute, or null for an inline script. */
  src: string | null;
  /** Inline code (empty for src scripts). */
  code: string;
  /** Original markup of the whole element. */
  text: string;
  /** Where `code` starts within `text` (just after the start tag). */
  codeOffset: number;
  /** Written as <script … /> (no content, no end tag). */
  selfClosed: boolean;
  /** 1-based line and 0-based column of the first code character within index.html. */
  line: number;
  column: number;
}

export interface LinkSegment {
  kind: 'link';
  attrs: HtmlAttr[];
  href: string;
  text: string;
}

export interface MarkupSegment {
  kind: 'markup';
  text: string;
}

export type IndexSegment = MarkupSegment | ScriptSegment | LinkSegment;

export interface ParsedIndexHtml {
  head: IndexSegment[];
  body: IndexSegment[];
  /** Attributes of <body …> to carry over (e.g. ` class="dark"`), '' when none. */
  bodyAttrs: string;
}

const STRUCTURAL = new Set(['html', 'head', 'body']);
const KEPT_LINK_RELS = new Set(['stylesheet', 'preconnect', 'dns-prefetch', 'preload', 'modulepreload']);

function relTokens(tag: StartTagToken): string[] {
  return (getAttr(tag, 'rel') ?? '').toLowerCase().split(/\s+/).filter(Boolean);
}

const isDoctype = (src: string, t: HtmlToken) => t.type === 'comment' && /^<!doctype/i.test(src.slice(t.start, t.start + 9));

export function parseIndexHtml(src: string): ParsedIndexHtml {
  const tokens = tokenizeHtml(src);
  const lineOf = lineCounter(src);
  const firstStart = (name: string) => tokens.findIndex((t) => t.type === 'start' && t.name === name);
  const firstEnd = (name: string) => tokens.findIndex((t) => t.type === 'end' && t.name === name);

  const bodyAt = firstStart('body');
  const headAt = firstStart('head');
  const headEndAt = firstEnd('head');

  let head: [number, number] | null = null;
  let body: [number, number];
  if (bodyAt >= 0) {
    const from = headAt >= 0 && headAt < bodyAt ? headAt + 1 : 0;
    const to = headEndAt >= from && headEndAt < bodyAt ? headEndAt : bodyAt;
    head = [from, to];
    body = [bodyAt + 1, tokens.length];
  } else if (headEndAt >= 0) {
    head = [headAt >= 0 && headAt < headEndAt ? headAt + 1 : 0, headEndAt];
    body = [headEndAt + 1, tokens.length];
  } else {
    body = [0, tokens.length];
  }

  const scriptAt = (i: number): { seg: ScriptSegment; next: number } => {
    const tag = tokens[i] as StartTagToken;
    let j = i + 1;
    let code = '';
    let codeStart = tag.end;
    let end = tag.end;
    if (!tag.selfClosing) {
      const raw = tokens[j];
      if (raw && raw.type === 'raw') {
        code = src.slice(raw.start, raw.end);
        codeStart = raw.start;
        end = raw.end;
        j++;
      }
      const close = tokens[j];
      if (close && close.type === 'end' && close.name === 'script') {
        end = close.end;
        j++;
      }
    }
    const s = getAttr(tag, 'src');
    return {
      seg: {
        kind: 'script',
        attrs: tag.attrs,
        src: s ? s : null,
        code,
        text: src.slice(tag.start, end),
        codeOffset: codeStart - tag.start,
        selfClosed: tag.selfClosing,
        line: lineOf(codeStart),
        column: columnOf(src, codeStart),
      },
      next: j,
    };
  };

  /** Consume a raw-text element (start, raw, end) and return its markup. */
  const rawElementAt = (i: number): { text: string; next: number } => {
    const tag = tokens[i];
    let j = i + 1;
    let end = tag.end;
    if (tokens[j]?.type === 'raw') end = tokens[j++].end;
    const close = tokens[j];
    if (close && close.type === 'end' && close.name === (tag as StartTagToken).name) {
      end = close.end;
      j++;
    }
    return { text: src.slice(tag.start, end), next: j };
  };

  const headSegments: IndexSegment[] = [];
  if (head) {
    for (let i = head[0]; i < head[1]; ) {
      const t = tokens[i];
      if (t.type !== 'start') {
        i++;
        continue;
      }
      if (t.name === 'script') {
        const { seg, next } = scriptAt(i);
        headSegments.push(seg);
        i = next;
      } else if (t.name === 'style') {
        const { text, next } = rawElementAt(i);
        headSegments.push({ kind: 'markup', text });
        i = next;
      } else if (t.name === 'link') {
        const rels = relTokens(t);
        const href = getAttr(t, 'href');
        if (rels.includes('stylesheet') && href) headSegments.push({ kind: 'link', attrs: t.attrs, href, text: src.slice(t.start, t.end) });
        else if (rels.some((r) => KEPT_LINK_RELS.has(r))) headSegments.push({ kind: 'markup', text: src.slice(t.start, t.end) });
        i++;
      } else {
        i++;
      }
    }
  }

  const bodySegments: IndexSegment[] = [];
  let markStart = -1;
  let markEnd = -1;
  const flush = () => {
    if (markStart >= 0 && markEnd > markStart) bodySegments.push({ kind: 'markup', text: src.slice(markStart, markEnd) });
    markStart = markEnd = -1;
  };
  for (let i = body[0]; i < body[1]; ) {
    const t = tokens[i];
    if ((t.type === 'start' || t.type === 'end') && STRUCTURAL.has(t.name)) {
      flush();
      i++;
      continue;
    }
    if (isDoctype(src, t)) {
      flush();
      i++;
      continue;
    }
    if (t.type === 'start' && t.name === 'script') {
      flush();
      const { seg, next } = scriptAt(i);
      bodySegments.push(seg);
      i = next;
      continue;
    }
    if (t.type === 'start' && t.name === 'link' && relTokens(t).includes('stylesheet')) {
      const href = getAttr(t, 'href');
      if (href) {
        flush();
        bodySegments.push({ kind: 'link', attrs: t.attrs, href, text: src.slice(t.start, t.end) });
        i++;
        continue;
      }
    }
    if (markStart < 0) markStart = t.start;
    markEnd = t.end;
    i++;
  }
  flush();

  const bodyTag = bodyAt >= 0 ? (tokens[bodyAt] as StartTagToken) : null;
  return { head: headSegments, body: bodySegments, bodyAttrs: bodyTag ? serializeAttrs(bodyTag.attrs) : '' };
}
