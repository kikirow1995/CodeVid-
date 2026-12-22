/**
 * A growing file kept in parts: the first ones in memory, the rest as Blobs, which browsers hold
 * outside the page's own memory (on disk once they get large). A long export therefore does not
 * have to fit in the memory a phone grants one tab. Muxers go back to fill in sizes they could not
 * know at first, so a write may land anywhere in what is already there.
 */
import { CustomSource, StreamTarget } from 'mediabunny';

const PART_SIZE = 4 * 1024 * 1024;

type Bytes = Uint8Array<ArrayBuffer>;

interface Part {
  start: number;
  end: number;
  data: Bytes | Blob;
}

function cut(p: Part, from: number, to: number): Part {
  const a = from - p.start;
  const b = to - p.start;
  return { start: from, end: to, data: p.data instanceof Blob ? p.data.slice(a, b) : p.data.subarray(a, b) };
}

export class PartFile {
  private parts: Part[] = [];
  private held = 0;
  /** Blob parts read last (reads are sequential, plus the index at the end of the file). */
  private readonly loaded: { data: Blob; bytes: Promise<Bytes> }[] = [];

  /** `memory`: bytes kept in memory before further parts go into Blobs. */
  constructor(private readonly memory = 0) {}

  get size(): number {
    return this.parts.length ? this.parts[this.parts.length - 1]!.end : 0;
  }

  /** Where a muxer writes this file. */
  target(): StreamTarget {
    const stream = new WritableStream<{ data: Bytes; position: number }>({ write: (c) => this.write(c.data, c.position) });
    return new StreamTarget(stream, { chunked: true, chunkSize: PART_SIZE });
  }

  /** Where a demuxer reads it back (only once writing is over). */
  source(): CustomSource {
    return new CustomSource({ getSize: () => this.size, read: (start, end) => this.read(start, end) });
  }

  write(data: Bytes, start: number): void {
    if (data.byteLength === 0) return;
    const end = start + data.byteLength;
    const keep = this.held + data.byteLength <= this.memory;
    if (keep) this.held += data.byteLength;
    const part: Part = { start, end, data: keep ? data.slice() : new Blob([data]) };
    if (start >= this.size) {
      if (start > this.size) this.write(new Uint8Array(start - this.size), this.size);
      this.parts.push(part);
      return;
    }
    const next: Part[] = [];
    for (const p of this.parts) {
      if (p.start < start) next.push(p.end <= start ? p : cut(p, p.start, start));
      if (p.end > end) next.push(p.start >= end ? p : cut(p, end, p.end));
    }
    next.push(part);
    this.parts = next.sort((a, b) => a.start - b.start);
  }

  async read(start: number, end: number): Promise<Bytes> {
    const out = new Uint8Array(end - start);
    for (const p of this.parts) {
      const a = Math.max(start, p.start);
      const b = Math.min(end, p.end);
      if (a >= b) continue;
      const bytes = p.data instanceof Blob ? await this.load(p.data) : p.data;
      out.set(bytes.subarray(a - p.start, b - p.start), a - start);
    }
    return out;
  }

  private load(data: Blob): Promise<Bytes> {
    const known = this.loaded.find((l) => l.data === data);
    if (known) return known.bytes;
    const bytes = data.arrayBuffer().then((b) => new Uint8Array(b));
    this.loaded.push({ data, bytes });
    if (this.loaded.length > 2) this.loaded.shift();
    return bytes;
  }

  toBlob(type: string): Blob {
    return new Blob(
      this.parts.map((p) => p.data),
      { type },
    );
  }
}
