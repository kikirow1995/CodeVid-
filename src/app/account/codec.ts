/**
 * How a project is written to the user's Claude account: JSON, gzipped, as base64 text. Every
 * distinct file text is stored once, because a project's versions mostly repeat the same files.
 */
import type { StoredProject } from '../../services';
import type { ID, Project, ProjectFile, ProjectVersion } from '../../types';
import { base64ToBytes, bytesToBase64 } from '../base64';

type FileRefs = Record<string, [text: number, updatedAt: number]>;

interface PackedProject {
  /** The project without its files and versions. */
  meta: Record<string, unknown>;
  files: FileRefs;
  versions: (Omit<ProjectVersion, 'files'> & { files: FileRefs })[];
  texts: string[];
}

export function packProject(project: Project | StoredProject): string {
  const { files, versions, rev: _rev, ...meta } = project as StoredProject;
  const texts: string[] = [];
  const index = new Map<string, number>();
  const intern = (text: string): number => {
    let i = index.get(text);
    if (i === undefined) {
      i = texts.push(text) - 1;
      index.set(text, i);
    }
    return i;
  };
  // Successive texts of one file side by side: gzip only looks 32 KB back for repeats.
  for (const path of new Set([...versions.flatMap((v) => Object.keys(v.files)), ...Object.keys(files)])) {
    for (const v of versions) if (Object.hasOwn(v.files, path)) intern(v.files[path].content);
    if (Object.hasOwn(files, path)) intern(files[path].content);
  }
  const refs = (all: Record<string, ProjectFile>): FileRefs => Object.fromEntries(Object.entries(all).map(([path, f]) => [path, [intern(f.content), f.updatedAt]]));
  const packed: PackedProject = { meta, files: refs(files), versions: versions.map((v) => ({ ...v, files: refs(v.files) })), texts };
  return JSON.stringify(packed);
}

/** Throws when the text isn't a packed project. */
export function unpackProject(text: string): Project {
  const { meta, files, versions, texts } = JSON.parse(text) as PackedProject;
  const expand = (refs: FileRefs): Record<string, ProjectFile> =>
    Object.fromEntries(
      Object.entries(refs).map(([path, [i, updatedAt]]) => {
        if (typeof texts[i] !== 'string') throw new Error(`The saved copy is missing the text of ${path}.`);
        return [path, { path, content: texts[i], updatedAt }];
      }),
    );
  return { ...meta, files: expand(files), versions: versions.map((v) => ({ ...v, files: expand(v.files) })) } as unknown as Project;
}

/** Browsers without this (Safari before 16.4) keep everything on the device. */
export const canCompress = (): boolean => typeof CompressionStream === 'function' && typeof DecompressionStream === 'function';

async function through(stream: CompressionStream | DecompressionStream, bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  const writer = stream.writable.getWriter();
  // A failure also shows on the readable side, which is awaited.
  writer.write(bytes).catch(() => undefined);
  writer.close().catch(() => undefined);
  return new Uint8Array(await new Response(stream.readable).arrayBuffer());
}

export async function compress(text: string): Promise<string> {
  return bytesToBase64(await through(new CompressionStream('gzip'), new TextEncoder().encode(text)));
}

export async function expand(data: string): Promise<string> {
  return new TextDecoder().decode(await through(new DecompressionStream('gzip'), base64ToBytes(data)));
}

/** A 53-bit hash (cyrb53): tells whether two devices hold the same copy. Not for security. */
export function digest(text: string): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

/** JSON with sorted keys: equal values give equal text, whatever order a database returns the keys in. */
export function canonical(value: unknown): string {
  return (
    JSON.stringify(value, (_key, v: unknown) =>
      v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([x], [y]) => (x < y ? -1 : 1))) : v,
    ) ?? ''
  );
}

/** Key of an asset's record: ids never contain a dot. */
export const mediaKey = (projectId: ID, assetId: ID): string => `${projectId}.${assetId}`;
export const mediaOwner = (key: string): ID => key.slice(0, key.indexOf('.'));
export const mediaAsset = (key: string): ID => key.slice(key.indexOf('.') + 1);
