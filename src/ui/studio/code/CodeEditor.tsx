/** A plain, phone-friendly code editor: monospace textarea + synced line-number gutter + error markers. */
import { useLayoutEffect, useMemo, useRef } from 'preact/hooks';
import { cx } from '../../kit';
import { countLines } from '../lib/code-utils';

interface Props {
  value: string;
  onChange(value: string): void;
  readOnly?: boolean;
  /** 1-based lines to mark (syntax/runtime errors). */
  errorLines?: number[];
  label: string;
  /** Scroll to this line when it changes (e.g. tapping an error). */
  revealLine?: { line: number; seq: number };
}

export function CodeEditor({ value, onChange, readOnly, errorLines = [], label, revealLine }: Props) {
  const taRef = useRef<HTMLTextAreaElement>(null);
  const gutterRef = useRef<HTMLDivElement>(null);
  const lines = Math.max(1, countLines(value) + (value.endsWith('\n') ? 1 : 0));
  const numbers = useMemo(() => Array.from({ length: lines }, (_, i) => i + 1).join('\n'), [lines]);

  const sync = () => {
    const ta = taRef.current;
    const g = gutterRef.current;
    if (ta && g) g.style.transform = `translateY(${-ta.scrollTop}px)`;
  };
  useLayoutEffect(sync, [value]);

  useLayoutEffect(() => {
    if (!revealLine) return;
    const ta = taRef.current;
    if (!ta) return;
    const lh = parseFloat(getComputedStyle(ta).lineHeight) || 20;
    ta.scrollTop = Math.max(0, (revealLine.line - 3) * lh);
    // Put the caret on that line so the keyboard opens there.
    let offset = 0;
    for (let i = 1; i < revealLine.line; i++) {
      const nl = value.indexOf('\n', offset);
      if (nl === -1) break;
      offset = nl + 1;
    }
    ta.setSelectionRange(offset, offset);
    sync();
  }, [revealLine?.seq]);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Tab' || readOnly || e.metaKey || e.ctrlKey || e.altKey) return;
    const ta = e.currentTarget as HTMLTextAreaElement;
    e.preventDefault();
    const { selectionStart: s, selectionEnd: end } = ta;
    if (e.shiftKey) {
      const lineStart = value.lastIndexOf('\n', s - 1) + 1;
      if (value.startsWith('  ', lineStart)) {
        ta.setRangeText('', lineStart, lineStart + 2, 'preserve');
        onChange(ta.value);
      }
      return;
    }
    ta.setRangeText('  ', s, end, 'end');
    onChange(ta.value);
  };

  const marks = [...new Set(errorLines)].filter((l) => l >= 1 && l <= lines);

  return (
    <div class={cx('sd-editor', readOnly && 'sd-editor--readonly')}>
      <div class="sd-editor__gutter" aria-hidden="true">
        <div ref={gutterRef} class="sd-editor__numbers">
          {numbers}
          {marks.map((l) => (
            <span key={l} class="sd-editor__mark" style={{ top: `calc(${l - 1} * var(--sd-code-lh) + var(--sd-code-pad))` }} />
          ))}
        </div>
      </div>
      <textarea
        ref={taRef}
        class="sd-editor__input"
        value={value}
        readOnly={readOnly}
        aria-label={label}
        spellcheck={false}
        autocomplete="off"
        autocapitalize="off"
        autoCorrect="off"
        wrap="off"
        onInput={(e) => onChange((e.currentTarget as HTMLTextAreaElement).value)}
        onScroll={sync}
        onKeyDown={onKeyDown}
      />
    </div>
  );
}
