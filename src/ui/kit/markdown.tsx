/**
 * Small, safe Markdown renderer for chat output (never uses innerHTML).
 * Blocks: fenced code (``` / ~~~, unclosed fence = code to end — works while streaming),
 * ATX headings, bullet/numbered lists (one level + indented continuation), blockquotes, hr, paragraphs.
 * Inline: `code`, **bold**, *italic*, ~~strike~~, [text](https://…), bare https:// links (no `_` emphasis).
 * Links: only http(s) and mailto are clickable; open in a new tab with rel=noopener.
 */
import type { ComponentChildren, VNode } from 'preact';
import { useMemo, useState } from 'preact/hooks';
import { Check, Copy } from 'lucide-preact';
import { cx } from './controls';

type Block =
  | { t: 'code'; lang: string; text: string; closed: boolean }
  | { t: 'h'; level: number; text: string }
  | { t: 'ul' | 'ol'; items: string[]; start: number }
  | { t: 'quote'; text: string }
  | { t: 'hr' }
  | { t: 'p'; text: string };

export function parseBlocks(src: string): Block[] {
  const lines = src.replace(/\r\n?/g, '\n').split('\n');
  const out: Block[] = [];
  let i = 0;
  let para: string[] = [];
  const flush = () => {
    if (para.length) out.push({ t: 'p', text: para.join('\n') });
    para = [];
  };
  while (i < lines.length) {
    const line = lines[i];
    const fence = /^\s{0,3}(`{3,}|~{3,})\s*([\w.+#-]*)\s*$/.exec(line);
    if (fence) {
      flush();
      const marker = fence[1];
      const body: string[] = [];
      i++;
      let closed = false;
      while (i < lines.length) {
        if (lines[i].trim().startsWith(marker[0].repeat(marker.length)) && lines[i].trim().replace(/[`~]/g, '') === '') {
          closed = true;
          i++;
          break;
        }
        body.push(lines[i]);
        i++;
      }
      out.push({ t: 'code', lang: fence[2] || '', text: body.join('\n'), closed });
      continue;
    }
    const h = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (h) {
      flush();
      out.push({ t: 'h', level: h[1].length, text: h[2] });
      i++;
      continue;
    }
    if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(line)) {
      flush();
      out.push({ t: 'hr' });
      i++;
      continue;
    }
    if (/^\s{0,3}>/.test(line)) {
      flush();
      const body: string[] = [];
      while (i < lines.length && /^\s{0,3}>/.test(lines[i])) {
        body.push(lines[i].replace(/^\s{0,3}>\s?/, ''));
        i++;
      }
      out.push({ t: 'quote', text: body.join('\n') });
      continue;
    }
    const li = /^\s{0,3}([-*+]|(\d{1,9})[.)])\s+(.*)$/.exec(line);
    if (li) {
      flush();
      const ordered = !!li[2];
      const items: string[] = [];
      const start = ordered ? Number(li[2]) : 1;
      while (i < lines.length) {
        const m = /^\s{0,3}([-*+]|(\d{1,9})[.)])\s+(.*)$/.exec(lines[i]);
        if (m && !!m[2] === ordered) {
          items.push(m[3]);
          i++;
          continue;
        }
        // indented continuation line
        if (items.length && /^\s{2,}\S/.test(lines[i])) {
          items[items.length - 1] += '\n' + lines[i].trim();
          i++;
          continue;
        }
        break;
      }
      out.push({ t: ordered ? 'ol' : 'ul', items, start });
      continue;
    }
    if (!line.trim()) {
      flush();
      i++;
      continue;
    }
    para.push(line);
    i++;
  }
  flush();
  return out;
}

function safeHref(url: string): string | null {
  const u = url.trim();
  if (/^https?:\/\//i.test(u) || /^mailto:/i.test(u)) return u;
  return null;
}

// No lookbehind (older iOS Safari can't parse it). Underscore emphasis is deliberately unsupported:
// identifiers like __CV_BOOT__ or snake_case names appear in chat text all the time.
const INLINE = /(`+)([\s\S]*?[^`])\1(?!`)|\*\*([\s\S]+?)\*\*|~~([\s\S]+?)~~|\*(?![\s*])([\s\S]+?)\*|\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)|(https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"])/g;

export function renderInline(text: string, keyPrefix = 'i', depth = 0): ComponentChildren[] {
  if (depth > 4) return [text];
  const out: ComponentChildren[] = [];
  const re = new RegExp(INLINE.source, 'g');
  let last = 0;
  let k = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m[0].length === 0) {
      re.lastIndex++;
      continue;
    }
    if (m.index > last) out.push(text.slice(last, m.index));
    const key = `${keyPrefix}${k++}`;
    if (m[2] !== undefined) out.push(<code key={key}>{m[2]}</code>);
    else if (m[3] !== undefined) out.push(<strong key={key}>{renderInline(m[3], key, depth + 1)}</strong>);
    else if (m[4] !== undefined) out.push(<s key={key}>{renderInline(m[4], key, depth + 1)}</s>);
    else if (m[5] !== undefined) out.push(<em key={key}>{renderInline(m[5], key, depth + 1)}</em>);
    else if (m[6] !== undefined) {
      const href = safeHref(m[7]);
      out.push(
        href ? (
          <a key={key} href={href} target="_blank" rel="noopener noreferrer">
            {renderInline(m[6], key, depth + 1)}
          </a>
        ) : (
          <span key={key}>{m[6]}</span>
        ),
      );
    } else if (m[8] !== undefined) {
      out.push(
        <a key={key} href={m[8]} target="_blank" rel="noopener noreferrer">
          {m[8]}
        </a>,
      );
    } else {
      out.push(m[0]);
    }
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  // keep explicit line breaks inside paragraphs
  return out.flatMap((part, idx) =>
    typeof part === 'string' && part.includes('\n')
      ? part.split('\n').flatMap((seg, j, arr) => (j < arr.length - 1 ? [seg, <br key={`${keyPrefix}br${idx}-${j}`} />] : [seg]))
      : [part],
  );
}

export function Markdown({ text, class: klass }: { text: string; class?: string }) {
  const blocks = useMemo(() => parseBlocks(text), [text]);
  return (
    <div class={cx('k-md', klass)}>
      {blocks.map((b, i): VNode | null => {
        switch (b.t) {
          case 'code':
            return <CodeBlock key={i} code={b.text} lang={b.lang} />;
          case 'h': {
            const Tag = (`h${Math.min(6, b.level + 2)}`) as 'h3';
            return <Tag key={i}>{renderInline(b.text, `h${i}-`)}</Tag>;
          }
          case 'ul':
            return (
              <ul key={i}>
                {b.items.map((it, j) => (
                  <li key={j}>{renderInline(it, `l${i}-${j}-`)}</li>
                ))}
              </ul>
            );
          case 'ol':
            return (
              <ol key={i} start={b.start}>
                {b.items.map((it, j) => (
                  <li key={j}>{renderInline(it, `l${i}-${j}-`)}</li>
                ))}
              </ol>
            );
          case 'quote':
            return (
              <blockquote key={i}>
                <Markdown text={b.text} />
              </blockquote>
            );
          case 'hr':
            return <hr key={i} />;
          case 'p':
            return <p key={i}>{renderInline(b.text, `p${i}-`)}</p>;
        }
        return null;
      })}
    </div>
  );
}

export function CodeBlock({ code, lang, wrap, title, maxHeight }: { code: string; lang?: string; wrap?: boolean; title?: string; maxHeight?: number }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    } catch {
      /* clipboard may be unavailable (insecure context / iframe) */
    }
  };
  return (
    <div>
      <div class="k-code__head">
        <span>{title ?? lang ?? ''}</span>
        <button type="button" class="k-btn k-btn--ghost k-btn--sm" onClick={copy} aria-label="Copy code">
          {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre class={cx('k-code', wrap && 'k-code--wrap')} style={maxHeight ? { maxHeight } : undefined}>
        <code>{code}</code>
      </pre>
    </div>
  );
}
