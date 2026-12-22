import { describe, expect, it } from 'vitest';
import { createRunningNote, type RunningNoteEnv } from './running-note';

/** One device: localStorage shared by all windows, a clock, and windows that can be opened, hidden and killed. */
function device() {
  const data = new Map<string, string>();
  let now = 1_000_000;
  const storage = (m: Map<string, string>) => ({
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    key: (i: number) => [...m.keys()][i] ?? null,
    get length() {
      return m.size;
    },
  });
  const open = (session = new Map<string, string>()) => {
    const page = new EventTarget() as EventTarget & { visibilityState: DocumentVisibilityState };
    page.visibilityState = 'visible';
    const win = new EventTarget();
    const ticks = new Set<{ fn: () => void; ms: number; due: number }>();
    const env: RunningNoteEnv = {
      local: storage(data),
      session: storage(session),
      events: { page: page as unknown as Document, win: win as unknown as Window },
      now: () => now,
      every: (fn, ms) => {
        const t = { fn, ms, due: now + ms };
        ticks.add(t);
        return () => ticks.delete(t);
      },
    };
    let alive = true;
    const pump = () => {
      if (!alive) return;
      for (const t of [...ticks]) while (t.due <= now) (t.fn(), (t.due += t.ms));
    };
    windows.push(pump);
    return {
      note: createRunningNote(env),
      session,
      setHidden(hidden: boolean) {
        page.visibilityState = hidden ? 'hidden' : 'visible';
        page.dispatchEvent(new Event('visibilitychange'));
      },
      close: () => void win.dispatchEvent(new Event('pagehide')),
      /** The page hangs or its process dies: no more timers, no events. */
      kill: () => void (alive = false),
    };
  };
  const windows: (() => void)[] = [];
  return {
    data,
    open,
    pass(ms: number) {
      const end = now + ms;
      while (now < end) {
        now = Math.min(end, now + 500);
        for (const pump of windows) pump();
      }
    },
  };
}

describe('running note', () => {
  it('reports the project whose piece was running when the app was killed, once', () => {
    const d = device();
    const first = d.open();
    first.note.running('p1');
    d.pass(5000);
    first.kill();
    d.pass(8000);

    const second = d.open();
    expect(second.note.diedRunning('p1')).toBe(true);
    expect(second.note.diedRunning('p2')).toBe(false);
    second.note.forget('p1');
    expect(second.note.diedRunning('p1')).toBe(false);
    // The note was consumed: a normal start after that is clean.
    expect(d.open().note.diedRunning('p1')).toBe(false);
  });

  it('recognises a window that crashed and was reloaded at once', () => {
    const d = device();
    const first = d.open();
    first.note.running('p1');
    first.kill();
    d.pass(500);
    expect(d.open(first.session).note.diedRunning('p1')).toBe(true);
  });

  it('stays silent after a normal close, after hiding, and once the piece stopped', () => {
    for (const end of ['close', 'hide', 'stop'] as const) {
      const d = device();
      const w = d.open();
      const stop = w.note.running('p1');
      d.pass(3000);
      if (end === 'close') w.close();
      if (end === 'hide') w.setHidden(true);
      if (end === 'stop') stop();
      w.kill();
      d.pass(10_000);
      expect(d.open().note.diedRunning('p1'), end).toBe(false);
      expect(d.data.size, end).toBe(0);
    }
  });

  it('watches again when the window is shown again', () => {
    const d = device();
    const w = d.open();
    w.note.running('p1');
    w.setHidden(true);
    w.setHidden(false);
    d.pass(1000);
    w.kill();
    d.pass(10_000);
    expect(d.open().note.diedRunning('p1')).toBe(true);
  });

  it('does not mistake another live window for a crash', () => {
    const d = device();
    d.open().note.running('p1');
    d.pass(5000);
    expect(d.open().note.diedRunning('p1')).toBe(false);
  });

  it('keeps the note until every frame of the project stopped', () => {
    const d = device();
    const w = d.open();
    const player = w.note.running('p1');
    const check = w.note.running('p1');
    check();
    check();
    expect(d.data.size).toBe(1);
    player();
    expect(d.data.size).toBe(0);
  });

  it('does nothing without storage, and survives storage that throws', () => {
    const none = createRunningNote(null);
    none.running('p1')();
    expect(none.diedRunning('p1')).toBe(false);

    const d = device();
    const w = d.open();
    const broken = createRunningNote({
      local: { getItem: () => null, setItem: () => { throw new Error('quota'); }, removeItem: () => undefined, key: () => null, length: 0 },
      session: { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } },
      events: { page: { visibilityState: 'visible', addEventListener: () => undefined }, win: { addEventListener: () => undefined } },
      now: () => 0,
      every: () => () => undefined,
    } as unknown as RunningNoteEnv);
    expect(() => broken.running('p1')()).not.toThrow();
    w.kill();
  });
});
