/**
 * Inline file protocol (Claude-account mode, where agents have no file-writing tools).
 * Agents write operations directly in their answer, each marker on its own line:
 *
 *   =====FILE: path=====            whole file …            =====END FILE=====
 *   =====EDIT: path=====  <<<<<<< FIND / exact text / ======= / replacement / >>>>>>> REPLACE (repeatable)  =====END EDIT=====
 *   =====DELETE: path=====
 *   =====MEDIA: image|video|speech|sound|music=====  JSON request  =====END MEDIA=====
 *   =====SHORTCUT=====  JSON ShortcutDraft  =====END SHORTCUT=====
 *   =====CONTINUE=====              (optional: "I have more to write; ask me to continue")
 *
 * `InlineParser` is streaming: feed it the whole text so far (`pushText`, onText semantics) or
 * deltas (`pushDelta`). Completed operations are returned exactly once, as soon as their block
 * closes. It tolerates CRLF, a missing final newline, code fences around blocks or around a file's
 * content, and a forgotten END marker before the next block. `end()` reports a block that was
 * still open (truncated answer) so the caller can ask the model to continue.
 */
import type { MediaCapability } from '../types';
import { parseLooseJson } from './util';

export type InlineOp =
  | { type: 'file'; path: string; content: string; implicitClose?: boolean }
  | { type: 'edit'; path: string; edits: { find: string; replace: string }[]; error?: string }
  | { type: 'delete'; path: string }
  | { type: 'media'; capability: MediaCapability; request?: Record<string, unknown>; raw: string; error?: string }
  | { type: 'shortcut'; draft?: Record<string, unknown>; raw: string; error?: string };

export type InlineBlockKind = 'file' | 'edit' | 'media' | 'shortcut';

export interface InlineTruncation {
  kind: InlineBlockKind;
  path?: string;
  capability?: MediaCapability;
  /** What arrived of the block before the answer ended. */
  partial: string;
  /** For a file block: the content as it would be written (fences and trailing blank lines removed). */
  content?: string;
}

export interface InlineEndResult {
  /** Operations completed by the final flush (in addition to those returned earlier). */
  ops: InlineOp[];
  /** A block that never closed. */
  truncated: InlineTruncation | null;
  /** The answer ended with =====CONTINUE===== or says it continues in the next message. */
  wantsContinue: boolean;
}

const MEDIA_KINDS: MediaCapability[] = ['image', 'video', 'speech', 'sound', 'music'];

const RE = {
  file: /^\s*={3,}\s*FILE\s*:\s*(.+?)\s*={3,}\s*$/i,
  edit: /^\s*={3,}\s*EDIT\s*:\s*(.+?)\s*={3,}\s*$/i,
  del: /^\s*={3,}\s*DELETE\s*:\s*(.+?)\s*={3,}\s*$/i,
  media: /^\s*={3,}\s*MEDIA\s*:\s*([a-z]+)\s*={3,}\s*$/i,
  shortcut: /^\s*={3,}\s*SHORTCUT\s*={3,}\s*$/i,
  cont: /^\s*={3,}\s*CONTINUE\s*={3,}\s*$/i,
  endFile: /^\s*={3,}\s*END\s*[-_ ]?\s*FILE\b[^=]*={3,}\s*$/i,
  endEdit: /^\s*={3,}\s*END\s*[-_ ]?\s*EDIT\b[^=]*={3,}\s*$/i,
  endMedia: /^\s*={3,}\s*END\s*[-_ ]?\s*MEDIA\b[^=]*={3,}\s*$/i,
  endShortcut: /^\s*={3,}\s*END\s*[-_ ]?\s*SHORTCUT\b[^=]*={3,}\s*$/i,
  anyEnd: /^\s*={3,}\s*END\b[^=]*={3,}\s*$/i,
  find: /^\s*<{5,9}\s*(FIND|SEARCH)\s*$/i,
  sep: /^\s*={5,9}\s*$/,
  replace: /^\s*>{5,9}\s*(REPLACE)?\s*$/i,
  fence: /^\s*(```|~~~)[\w.+-]*\s*$/,
};

const CONTINUE_PHRASE =
  /(to be continued|\[continue[sd]?\]|continu(?:e|ing|ed)\b[^.\n]{0,60}\b(?:next|following|another)\b[^.\n]{0,20}\b(?:message|response|reply|turn|part)|(?:next|following) (?:message|response|reply)[^.\n]{0,40}\bcontinu)/i;
/** An offer to the user ("happy to continue … just send another message"), not a promise to go on. */
const OFFER =
  /\?|\b(?:if you|would you|do you|want me|like me|let me know|just (?:ask|say|send|tell|reply)|ask me|you (?:can|could|might)|feel free|happy to|glad to|send (?:me )?(?:another|a new)|whenever)\b/i;

/** The prose says the answer goes on in the next message (a forgotten CONTINUE marker). */
export function saysItContinues(prose: string): boolean {
  return prose.split(/(?<=[.!?])\s+|\n+/).some((sentence) => CONTINUE_PHRASE.test(sentence) && !OFFER.test(sentence));
}

type Mode =
  | { kind: 'prose' }
  | { kind: 'file'; path: string; lines: string[] }
  | { kind: 'edit'; path: string; edits: { find: string; replace: string }[]; sub: 'between' | 'find' | 'replace'; find: string[]; replace: string[]; error?: string; raw: string[] }
  | { kind: 'media'; capability: MediaCapability; lines: string[] }
  | { kind: 'shortcut'; lines: string[] };

export class InlineParser {
  private mode: Mode = { kind: 'prose' };
  private buffer = '';
  private received = '';
  private proseText = '';
  private pending: InlineOp[] = [];
  private emitted = 0;
  private continueFlag = false;
  private ended = false;
  /** Where the prose after the newest block starts, and how many blocks there were by then. */
  private closingFrom = { blocks: 0, at: 0 };
  /** Set when pushText() received text that does not extend what was seen before (ignored). */
  diverged = false;

  /** Whole answer so far (onText semantics). Returns operations completed by the new text. */
  pushText(full: string): InlineOp[] {
    if (this.ended || full.length <= this.received.length) return [];
    const tail = this.received.slice(-64);
    if (tail && !full.startsWith(tail, this.received.length - tail.length)) {
      this.diverged = true;
      return [];
    }
    return this.pushDelta(full.slice(this.received.length));
  }

  /** Newly streamed text. Returns operations completed by it. */
  pushDelta(delta: string): InlineOp[] {
    if (this.ended || !delta) return [];
    this.received += delta;
    this.buffer += delta;
    let nl = this.buffer.indexOf('\n');
    while (nl !== -1) {
      this.line(this.buffer.slice(0, nl));
      this.buffer = this.buffer.slice(nl + 1);
      nl = this.buffer.indexOf('\n');
    }
    return this.drain();
  }

  /** The answer is complete: flush the last line and report what is still open. */
  end(): InlineEndResult {
    if (this.ended) return { ops: [], truncated: null, wantsContinue: false };
    if (this.buffer) {
      this.line(this.buffer);
      this.buffer = '';
    }
    this.ended = true;
    const truncated = this.truncation();
    const wantsContinue = this.continueFlag || saysItContinues(this.proseText.slice(-500));
    return { ops: this.drain(), truncated, wantsContinue };
  }

  /** Visible prose outside blocks (markers and fences removed). */
  get prose(): string {
    return this.proseText;
  }

  /** The prose after the last block: an answer's closing words (all of it when there was no block). */
  get closing(): string {
    return this.closingFrom.blocks === this.blocks ? this.proseText.slice(this.closingFrom.at) : '';
  }

  private get blocks(): number {
    return this.emitted + this.pending.length;
  }

  /** Total operations emitted so far. */
  get opsEmitted(): number {
    return this.emitted;
  }

  /** A block is open (being written). */
  get isOpen(): boolean {
    return this.mode.kind !== 'prose';
  }

  /** Characters received so far. */
  get receivedLength(): number {
    return this.received.length;
  }

  /** The block currently being written (for live previews). `preview` holds its first characters. */
  openBlock(previewChars = 300): { kind: InlineBlockKind; path?: string; capability?: MediaCapability; preview: string; lines: number } | null {
    const m = this.mode;
    switch (m.kind) {
      case 'prose':
        return null;
      case 'file':
        return { kind: 'file', path: m.path, preview: head(m.lines, previewChars, m.lines.length && RE.fence.test(m.lines[0]) ? 1 : 0), lines: m.lines.length };
      case 'edit':
        return { kind: 'edit', path: m.path, preview: head(m.raw, previewChars), lines: m.raw.length };
      case 'media':
        return { kind: 'media', capability: m.capability, preview: head(m.lines, previewChars), lines: m.lines.length };
      case 'shortcut':
        return { kind: 'shortcut', preview: head(m.lines, previewChars), lines: m.lines.length };
    }
  }

  private drain(): InlineOp[] {
    if (!this.pending.length) return [];
    const out = this.pending;
    this.pending = [];
    this.emitted += out.length;
    return out;
  }

  private truncation(): InlineTruncation | null {
    const m = this.mode;
    switch (m.kind) {
      case 'prose':
        return null;
      case 'file':
        return { kind: 'file', path: m.path, partial: m.lines.join('\n'), content: fileContent(m.lines) };
      case 'edit':
        return { kind: 'edit', path: m.path, partial: m.raw.join('\n') };
      case 'media':
        return { kind: 'media', capability: m.capability, partial: m.lines.join('\n') };
      case 'shortcut':
        return { kind: 'shortcut', partial: m.lines.join('\n') };
    }
  }

  private line(rawLine: string): void {
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
    const m = this.mode;
    if (m.kind === 'prose') {
      this.proseLine(line);
      return;
    }
    // A new block starting while one is open: the model forgot the END marker.
    if (isStartMarker(line)) {
      this.closeImplicitly();
      this.proseLine(line);
      return;
    }
    switch (m.kind) {
      case 'file':
        if (RE.endFile.test(line) || RE.anyEnd.test(line)) {
          this.pending.push({ type: 'file', path: m.path, content: fileContent(m.lines) });
          this.mode = { kind: 'prose' };
        } else m.lines.push(line);
        return;
      case 'edit':
        this.editLine(m, line);
        return;
      case 'media':
        if (RE.endMedia.test(line) || RE.anyEnd.test(line)) {
          this.pending.push(mediaOp(m.capability, m.lines));
          this.mode = { kind: 'prose' };
        } else m.lines.push(line);
        return;
      case 'shortcut':
        if (RE.endShortcut.test(line) || RE.anyEnd.test(line)) {
          this.pending.push(shortcutOp(m.lines));
          this.mode = { kind: 'prose' };
        } else m.lines.push(line);
        return;
    }
  }

  private proseLine(line: string): void {
    let match: RegExpExecArray | null;
    if ((match = RE.file.exec(line))) {
      this.continueFlag = false;
      this.mode = { kind: 'file', path: cleanPath(match[1]), lines: [] };
    } else if ((match = RE.edit.exec(line))) {
      this.continueFlag = false;
      this.mode = { kind: 'edit', path: cleanPath(match[1]), edits: [], sub: 'between', find: [], replace: [], raw: [] };
    } else if ((match = RE.del.exec(line))) {
      this.continueFlag = false;
      this.pending.push({ type: 'delete', path: cleanPath(match[1]) });
    } else if ((match = RE.media.exec(line))) {
      this.continueFlag = false;
      const cap = match[1].toLowerCase() as MediaCapability;
      if (MEDIA_KINDS.includes(cap)) this.mode = { kind: 'media', capability: cap, lines: [] };
      else this.pending.push({ type: 'media', capability: 'image', raw: '', error: `Unknown media kind "${match[1]}". Use image, video, speech, sound or music.` });
    } else if (RE.shortcut.test(line)) {
      this.continueFlag = false;
      this.mode = { kind: 'shortcut', lines: [] };
    } else if (RE.cont.test(line)) {
      this.continueFlag = true;
    } else if (RE.anyEnd.test(line) || RE.fence.test(line)) {
      // Stray END marker or a code fence wrapped around a block: not prose.
    } else {
      if (this.closingFrom.blocks !== this.blocks) this.closingFrom = { blocks: this.blocks, at: this.proseText.length };
      this.proseText += line + '\n';
    }
  }

  private editLine(m: Extract<Mode, { kind: 'edit' }>, line: string): void {
    if (RE.endEdit.test(line) || RE.anyEnd.test(line)) {
      this.finishEdit(m);
      this.mode = { kind: 'prose' };
      return;
    }
    m.raw.push(line);
    if (RE.find.test(line)) {
      if (m.sub === 'replace') m.edits.push({ find: m.find.join('\n'), replace: m.replace.join('\n') });
      else if (m.sub === 'find') m.error ??= 'A FIND section had no "=======" separator and no replacement.';
      m.sub = 'find';
      m.find = [];
      m.replace = [];
      return;
    }
    if (m.sub === 'find') {
      if (RE.sep.test(line)) m.sub = 'replace';
      else m.find.push(line);
      return;
    }
    if (m.sub === 'replace') {
      if (RE.replace.test(line)) {
        m.edits.push({ find: m.find.join('\n'), replace: m.replace.join('\n') });
        m.sub = 'between';
        m.find = [];
        m.replace = [];
      } else m.replace.push(line);
    }
    // 'between': fences, blank lines and commentary between pairs are ignored.
  }

  private finishEdit(m: Extract<Mode, { kind: 'edit' }>): void {
    // Tolerate a missing ">>>>>>> REPLACE" before END EDIT.
    if (m.sub === 'replace') m.edits.push({ find: m.find.join('\n'), replace: m.replace.join('\n') });
    else if (m.sub === 'find') m.error ??= 'A FIND section had no "=======" separator and no replacement.';
    const edits = m.edits.filter((e) => e.find.length > 0);
    const error = m.error ?? (edits.length ? undefined : 'The EDIT block had no complete <<<<<<< FIND / ======= / >>>>>>> REPLACE section.');
    this.pending.push(error ? { type: 'edit', path: m.path, edits, error } : { type: 'edit', path: m.path, edits });
  }

  private closeImplicitly(): void {
    const m = this.mode;
    switch (m.kind) {
      case 'file':
        this.pending.push({ type: 'file', path: m.path, content: fileContent(m.lines), implicitClose: true });
        break;
      case 'edit':
        this.finishEdit(m);
        break;
      case 'media':
        this.pending.push(mediaOp(m.capability, m.lines));
        break;
      case 'shortcut':
        this.pending.push(shortcutOp(m.lines));
        break;
    }
    this.mode = { kind: 'prose' };
  }
}

function isStartMarker(line: string): boolean {
  return RE.file.test(line) || RE.edit.test(line) || RE.del.test(line) || RE.media.test(line) || RE.shortcut.test(line);
}

function cleanPath(p: string): string {
  return p.trim().replace(/^[`'"]+|[`'"]+$/g, '').trim();
}

/** File content from block lines; removes a code fence wrapped around the whole content. */
function fileContent(lines: string[]): string {
  let body = lines;
  // Trailing blank lines before the END marker are noise.
  let end = body.length;
  while (end > 0 && body[end - 1].trim() === '') end--;
  body = body.slice(0, end);
  if (body.length >= 2 && RE.fence.test(body[0]) && /^\s*(```|~~~)\s*$/.test(body[body.length - 1])) body = body.slice(1, -1);
  return body.length ? body.join('\n') + '\n' : '';
}

function jsonBody(lines: string[]): string {
  return lines.join('\n').trim();
}

function mediaOp(capability: MediaCapability, lines: string[]): InlineOp {
  const raw = jsonBody(lines);
  const value = parseLooseJson(raw);
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { type: 'media', capability, raw, error: 'The MEDIA block must contain one JSON object, e.g. {"name": "hero.png", "prompt": "…"}.' };
  }
  return { type: 'media', capability, request: value as Record<string, unknown>, raw };
}

function shortcutOp(lines: string[]): InlineOp {
  const raw = jsonBody(lines);
  const value = parseLooseJson(raw);
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { type: 'shortcut', raw, error: 'The SHORTCUT block must contain one JSON object with name, kind, title, description, whenToUse, tags and content.' };
  }
  return { type: 'shortcut', draft: value as Record<string, unknown>, raw };
}

/** The first `maxChars` characters of `lines` from index `from` (no copying of the array). */
function head(lines: string[], maxChars: number, from = 0): string {
  let out = '';
  for (let i = from; i < lines.length && out.length < maxChars; i++) out += (i > from ? '\n' : '') + lines[i];
  return out.length > maxChars ? out.slice(0, maxChars) : out;
}

/** Remove protocol blocks from an answer, leaving the prose (for chat messages). */
export function stripInlineBlocks(text: string): string {
  const p = new InlineParser();
  p.pushText(text);
  p.end();
  return p.prose.replace(/\n{3,}/g, '\n\n').trim();
}
