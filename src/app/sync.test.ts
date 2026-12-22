import { describe, expect, it } from 'vitest';
import { createSyncChannel, type SyncMessage } from './sync';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('sync channel', () => {
  it('delivers notices to the other windows only, and ignores foreign messages', async () => {
    const name = `codevid-sync-test-${Math.random()}`;
    const a = createSyncChannel(name)!;
    const b = createSyncChannel(name)!;
    expect(a).toBeTruthy();
    const atA: SyncMessage[] = [];
    const atB: SyncMessage[] = [];
    a.subscribe((m) => atA.push(m));
    const off = b.subscribe((m) => atB.push(m));
    a.post({ type: 'project', id: 'p1', rev: 3 });
    a.post({ type: 'settings' });
    const raw = new BroadcastChannel(name);
    raw.postMessage({ type: 'project' }); // no id
    raw.postMessage('hello');
    raw.close();
    for (let i = 0; i < 50 && atB.length < 2; i++) await wait(5);
    await wait(20);
    expect(atB).toEqual([{ type: 'project', id: 'p1', rev: 3 }, { type: 'settings' }]);
    expect(atA).toEqual([]);
    off();
    a.post({ type: 'shortcuts' });
    await wait(30);
    expect(atB).toHaveLength(2);
    a.close();
    b.close();
    a.post({ type: 'settings' }); // closed: ignored, never throws
  });
});
