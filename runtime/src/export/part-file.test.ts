import { describe, expect, it } from 'vitest';
import { PartFile } from './part-file';

const bytes = (...v: number[]) => new Uint8Array(v);
const all = async (f: PartFile) => [...new Uint8Array(await f.toBlob('video/mp4').arrayBuffer())];

describe.each([
  ['in memory', 1024],
  ['in Blobs', 0],
  ['moving to Blobs on the way', 5],
])('PartFile %s', (_name, memory) => {
  it('takes writes that go back into what is already there', async () => {
    const f = new PartFile(memory);
    f.write(bytes(1, 2, 3, 4), 0);
    f.write(bytes(5, 6, 7, 8), 4);
    f.write(bytes(9, 10), 8);
    f.write(bytes(70, 80, 90), 6); // across two parts
    f.write(bytes(20), 1); // inside one part
    f.write(bytes(100, 110), 9); // over the end
    f.write(bytes(), 3);
    expect(f.size).toBe(11);
    expect(await all(f)).toEqual([1, 20, 3, 4, 5, 6, 70, 80, 90, 100, 110]);
    expect([...(await f.read(1, 10))]).toEqual([20, 3, 4, 5, 6, 70, 80, 90, 100]);
    expect([...(await f.read(6, 7))]).toEqual([70]);
  });

  it('fills a gap with zeros and copies what it is given', async () => {
    const f = new PartFile(memory);
    const data = bytes(1, 2);
    f.write(data, 0);
    data[0] = 99;
    f.write(bytes(3), 4);
    expect(await all(f)).toEqual([1, 2, 0, 0, 3]);
    expect(f.toBlob('video/webm').type).toBe('video/webm');
  });

  it('is written and read back through the streams a muxer uses', async () => {
    const f = new PartFile(memory);
    const target = f.target() as unknown as { _start(): void; _write(d: Uint8Array, at: number): void; _flush(): Promise<void>; _finalize(): Promise<void> };
    target._start();
    target._write(bytes(1, 2, 3), 0);
    target._write(bytes(9), 1);
    await target._flush();
    await target._finalize();
    expect(await all(f)).toEqual([1, 9, 3]);
  });
});
