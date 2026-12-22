/**
 * The CV runtime reference fed to the building agents: the public API declaration (api.ts,
 * the source of truth) plus the per-module docs in runtime/docs that match the run's needs.
 * Docs appear as runtime modules finish; missing ones are simply skipped.
 *
 * Claude-account mode packs a compact variant into a byte budget: comments stripped from
 * api.ts, least relevant docs dropped first, the last doc truncated if needed.
 */
import apiDts from '../../runtime/src/api.ts?raw';
import type { RunDecision, StyleId } from '../types';
import { truncateBytes, utf8Bytes } from './util';

const RAW_DOCS: Record<string, string> = import.meta.glob('../../runtime/docs/*.md', { query: '?raw', import: 'default', eager: true });

export interface ReferenceNeeds {
  kind: RunDecision['kind'];
  needs: RunDecision['needs'];
  style: StyleId;
}

export interface ReferenceDoc {
  name: string;
  text: string;
}

export interface PackedReference {
  text: string;
  bytes: number;
  included: string[];
  dropped: string[];
  truncated: string[];
}

/** All runtime docs available in this build, by file name (e.g. "game.md"). */
export function runtimeDocs(): ReferenceDoc[] {
  return Object.entries(RAW_DOCS)
    .map(([path, text]) => ({ name: path.slice(path.lastIndexOf('/') + 1), text: typeof text === 'string' ? text : '' }))
    .filter((d) => d.text.trim().length > 0)
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function apiDeclaration(): string {
  return typeof apiDts === 'string' ? apiDts : '';
}

const NOT_FOR_AGENTS = new Set(['recorder.md', 'export.md', 'harness.md', 'status.md', 'changelog.md']);

/**
 * Relevance rank for a doc (lower = more important; undefined = leave out).
 * README.md is the master reference; module docs follow what the piece needs. The guide for the
 * kind of piece comes right after it, ahead of core.md: the compact reference (Claude-account mode)
 * often has room for only one more doc, and README's golden rules and api.ts already carry core's
 * essentials, while the game, 3D and movie conventions live only in their guides.
 */
export function docRank(name: string, n: ReferenceNeeds): number | undefined {
  const lower = name.toLowerCase();
  if (NOT_FOR_AGENTS.has(lower)) return undefined;
  const sound = n.needs.music || n.needs.sfx || n.needs.voice;
  switch (lower) {
    case 'readme.md':
      return 0;
    case 'core.md':
      return 1;
    case 'game.md':
      return n.kind === 'game' ? 0.5 : n.needs.game ? 1 : undefined;
    case 'three.md':
      return n.kind === 'environment' ? 0.5 : n.needs.threeD ? 1 : undefined;
    case 'movie.md':
      return n.kind === 'movie' ? 0.5 : n.needs.voice ? 6 : undefined;
    case 'gfx.md':
      return n.kind === 'environment' ? 5 : 2;
    case 'audio.md':
      return sound ? 3 : undefined;
    case 'fx.md':
      return n.style !== 'auto' ? 3 : 4;
    default:
      return 8;
  }
}

export function selectDocs(n: ReferenceNeeds, docs: ReferenceDoc[] = runtimeDocs()): ReferenceDoc[] {
  return docs
    .map((d) => ({ d, rank: docRank(d.name, n) }))
    .filter((x): x is { d: ReferenceDoc; rank: number } => x.rank !== undefined)
    .sort((a, b) => a.rank - b.rank || a.d.name.localeCompare(b.d.name))
    .map((x) => x.d);
}

const INTRO = 'The CodeVid runtime reference. api.ts declares the complete public API of window.CV and is the source of truth for every name and signature; the guides that follow explain how to use each part well.';

/**
 * Build the reference text. `maxBytes` (Claude-account mode) switches to the compact variant and
 * guarantees the result fits.
 */
export function buildReference(n: ReferenceNeeds, opts: { maxBytes?: number; docs?: ReferenceDoc[]; api?: string } = {}): PackedReference {
  const docs = selectDocs(n, opts.docs ?? runtimeDocs());
  const api = opts.api ?? apiDeclaration();
  const compact = opts.maxBytes !== undefined && Number.isFinite(opts.maxBytes);
  const limit = compact ? Math.max(0, opts.maxBytes as number) : FULL_LIMIT;

  const open = `<cv_reference>\n${INTRO}\n`;
  const close = '</cv_reference>';
  const apiText = compact ? compactApi(api) : api.trim();
  const fileBlock = (name: string, text: string) => `\n<file name="${name}">\n${text.trim()}\n</file>\n`;

  const included: string[] = [];
  const dropped: string[] = [];
  const truncated: string[] = [];
  let body = open;
  const fixedBytes = utf8Bytes(open) + utf8Bytes(close);

  const apiBlock = fileBlock('api.ts', apiText);
  if (fixedBytes + utf8Bytes(apiBlock) <= limit) {
    body += apiBlock;
    included.push('api.ts');
  } else {
    const room = limit - fixedBytes - utf8Bytes(fileBlock('api.ts', ''));
    if (room > 2048) {
      body += fileBlock('api.ts', truncateBytes(apiText, room));
      included.push('api.ts');
      truncated.push('api.ts');
    } else dropped.push('api.ts');
  }

  for (const d of docs) {
    const block = fileBlock(d.name, compact ? compactDoc(d.text) : d.text);
    const used = utf8Bytes(body) + utf8Bytes(close);
    if (used + utf8Bytes(block) <= limit) {
      body += block;
      included.push(d.name);
      continue;
    }
    const room = limit - used - utf8Bytes(fileBlock(d.name, ''));
    if (room >= 4096 && !truncated.length) {
      body += fileBlock(d.name, truncateBytes(compact ? compactDoc(d.text) : d.text, room));
      included.push(d.name);
      truncated.push(d.name);
    } else dropped.push(d.name);
  }
  const text = body + close;
  return { text, bytes: utf8Bytes(text), included, dropped, truncated };
}

/** Upper bound for the API-mode reference (it is cached, but cost still scales with size). */
const FULL_LIMIT = 320 * 1024;

/** api.ts without comments and blank-line runs (Claude-account mode). */
export function compactApi(src: string): string {
  return stripTsComments(src)
    .split('\n')
    .map((l) => l.replace(/\s+$/, ''))
    .filter((l, i, arr) => l.trim() !== '' || (i > 0 && arr[i - 1].trim() !== ''))
    .join('\n')
    .trim();
}

function compactDoc(md: string): string {
  return md.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** Remove // and /* *\/ comments from TypeScript source without touching string literals. */
export function stripTsComments(src: string): string {
  let out = '';
  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i];
    const next = src[i + 1];
    if (c === '/' && next === '*') {
      const end = src.indexOf('*/', i + 2);
      i = end === -1 ? n : end + 2;
      continue;
    }
    if (c === '/' && next === '/') {
      const end = src.indexOf('\n', i + 2);
      i = end === -1 ? n : end;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') {
      let j = i + 1;
      while (j < n && src[j] !== c) {
        if (src[j] === '\\') j++;
        else if (src[j] === '\n' && c !== '`') break;
        j++;
      }
      out += src.slice(i, Math.min(n, j + 1));
      i = j + 1;
      continue;
    }
    out += c;
    i++;
  }
  return out;
}
