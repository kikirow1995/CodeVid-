import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { closeAllSheets, KitHost, openSheet, useDiscardGuard } from './overlays';

// happy-dom runs history traversals synchronously (a browser does it a little later); the sheet code
// must not care, so the tests also cover a traversal that lands late or never.

const SCREEN = { cv: 3 };
let root: HTMLElement;

const macrotask = () => new Promise<void>((r) => setTimeout(r, 0));
/** Let queued history work (a close looks at history after the current task) run and land. */
const settle = () => act(async () => {
  await macrotask();
  await macrotask();
});
const sheets = () => document.querySelectorAll('.k-sheet').length;

function clickButton(label: string) {
  const button = [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === label);
  if (!button) throw new Error(`no "${label}" button`);
  button.click();
}

interface Opened<T> {
  done: Promise<unknown>;
  /** 'open' until the sheet's promise settles. */
  result(): T | 'open';
  close(v: T): void;
}

/** Open a sheet and let it render (and its effects run). */
async function open<T>(body: (close: (v: T) => void) => preact.VNode, dismissValue?: T): Promise<Opened<T>> {
  let value: T | 'open' = 'open';
  let close!: (v: T) => void;
  let done!: Promise<unknown>;
  await act(() => {
    done = openSheet<T>((c) => ((close = c), body(c)), { dismissValue }).then((v) => (value = v));
  });
  return { done, result: () => value, close: (v: T) => close(v) };
}

function Draft({ dirty }: { dirty: boolean }) {
  useDiscardGuard(dirty, 'Your draft will be lost.');
  return <textarea aria-label="draft" />;
}

beforeEach(async () => {
  history.replaceState(SCREEN, '', '/#/studio/p1');
  root = document.createElement('div');
  document.body.appendChild(root);
  await act(() => render(<KitHost />, root));
});

afterEach(async () => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  await act(async () => {
    await closeAllSheets();
  });
  await act(() => render(null, root));
  root.remove();
});

describe('sheets and the back button', () => {
  it('gives an open sheet a history entry on the same screen, so back closes the sheet, not the screen', async () => {
    const href = location.href;
    const sheet = await open<string>(() => <p>Export</p>, 'dismissed');
    expect(sheets()).toBe(1);
    expect(history.state).toEqual({ ...SCREEN, cvSheet: 1 });
    expect(location.href).toBe(href);

    await act(() => history.back());
    await settle();
    expect(sheet.result()).toBe('dismissed');
    expect(sheets()).toBe(0);
    expect(history.state).toEqual(SCREEN);
    expect(location.href).toBe(href);
  });

  it('closes only the top sheet of a stack on back', async () => {
    const below = await open<string>(() => <p>Menu</p>, 'menu dismissed');
    const top = await open<string>(() => <p>Rename</p>, 'rename dismissed');
    expect(history.state).toEqual({ ...SCREEN, cvSheet: 2 });

    await act(() => history.back());
    await settle();
    expect(top.result()).toBe('rename dismissed');
    expect(below.result()).toBe('open');
    expect(sheets()).toBe(1);
    expect(history.state).toEqual({ ...SCREEN, cvSheet: 1 });
  });

  it('removes the entry when a sheet closes by its own buttons, and settles only after that', async () => {
    const sheet = await open<string>(() => <p>Pick</p>);
    const go = vi.spyOn(history, 'go');
    sheet.close('picked');
    await Promise.resolve();
    expect(sheet.result()).toBe('open'); // code after `await openSheet()` may navigate: not before the entry is gone
    await settle();
    expect(go).toHaveBeenCalledWith(-1);
    expect(history.state).toEqual(SCREEN);
    expect(sheet.result()).toBe('picked');
  });

  it('closes only the top sheet on Escape', async () => {
    await open(() => <p>Editor</p>);
    await open(() => <p>Confirm</p>);
    await act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    await settle();
    expect(sheets()).toBe(1);
    expect(history.state).toEqual({ ...SCREEN, cvSheet: 1 });
  });

  it('leaves a screen change made right after close() alone, and skips the left-over entry on the way back', async () => {
    const sheet = await open<null>(() => <p>Generate</p>, null);
    const go = vi.spyOn(history, 'go');
    sheet.close(null);
    history.pushState({ cv: 4 }, '', '/#/settings/providers'); // what navigate() does
    await settle();
    // A back issued before that push would have undone the navigation (Chromium lands on the old entry).
    expect(go).not.toHaveBeenCalled();
    expect(sheet.result()).toBeNull();
    expect(location.hash).toBe('#/settings/providers');
    expect(history.state).toEqual({ cv: 4 });

    // Back from the new screen reaches the sheet's old entry: it is passed over, not a dead step.
    await act(() => history.back());
    await settle();
    expect(go).toHaveBeenCalledWith(-1);
    expect(location.hash).toBe('#/studio/p1');
    expect(history.state).toEqual(SCREEN);
  });

  it('closes sheets on a screen change without touching the new screen’s entry', async () => {
    const sheet = await open<null>(() => <p>Create</p>, null);
    const go = vi.spyOn(history, 'go');
    history.pushState({ cv: 4 }, '', '/#/studio/p2'); // a navigation while the sheet is open…
    await act(async () => {
      await closeAllSheets(); // …makes the shell close the screen's sheets
    });
    expect(go).not.toHaveBeenCalled();
    expect(sheet.result()).toBeNull();
    expect(sheets()).toBe(0);
    expect(location.hash).toBe('#/studio/p2');
    expect(history.state).toEqual({ cv: 4 });
  });

  it('pushes nothing while its own traversal is in flight, then gives the next sheet its entry', async () => {
    const menu = await open<string>(() => <p>Menu</p>);
    const go = history.go.bind(history);
    let delta: number | undefined;
    vi.spyOn(history, 'go').mockImplementation((d?: number) => {
      delta = d;
    });
    const push = vi.spyOn(history, 'pushState');
    menu.close('rename');
    await settle();
    expect(delta).toBe(-1); // started, not landed

    const prompt = await open<null>(() => <p>Rename</p>, null);
    await settle();
    expect(push).not.toHaveBeenCalled(); // a push now would undo the pending back in Chromium
    expect(menu.result()).toBe('open');

    await act(() => go(delta)); // the traversal lands
    await settle();
    expect(menu.result()).toBe('rename');
    expect(push).toHaveBeenCalledTimes(1);
    expect(history.state).toEqual({ ...SCREEN, cvSheet: 1 });

    await act(() => history.back());
    await settle();
    expect(prompt.result()).toBeNull();
    expect(history.state).toEqual(SCREEN);
  });

  it('stops waiting for a traversal that never lands, and still recognises its late popstate', async () => {
    const menu = await open<string>(() => <p>Menu</p>);
    const go = history.go.bind(history);
    let delta: number | undefined;
    vi.spyOn(history, 'go').mockImplementation((d?: number) => {
      delta = d;
    });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    menu.close('open');
    await act(() => void vi.advanceTimersByTime(0));
    expect(delta).toBe(-1);
    await act(() => void vi.advanceTimersByTime(1000));
    await act(async () => {
      await menu.done;
    });
    expect(menu.result()).toBe('open'); // settled with its value after the timeout

    const next = await open<null>(() => <p>Next</p>, null);
    await act(() => void vi.advanceTimersByTime(0));
    await act(() => go(delta)); // the old back finally lands: it must not close the new sheet
    await act(() => void vi.advanceTimersByTime(0));
    expect(next.result()).toBe('open');
    expect(sheets()).toBe(1);
    expect(history.state).toEqual({ ...SCREEN, cvSheet: 1 });
  });

  it('closeAllSheets settles once the entries are gone, so navigating after it sticks', async () => {
    await open(() => <p>One</p>);
    await open(() => <p>Two</p>);
    const go = vi.spyOn(history, 'go');
    await act(async () => {
      await closeAllSheets();
    });
    expect(go).toHaveBeenCalledWith(-2);
    expect(sheets()).toBe(0);
    expect(history.state).toEqual(SCREEN);
  });
});

describe('useDiscardGuard', () => {
  it('asks before back throws typed input away, and keeps the sheet unless the answer is Discard', async () => {
    const editor = await open<null>(() => <Draft dirty />, null);

    await act(() => history.back());
    await settle();
    expect(editor.result()).toBe('open');
    expect(sheets()).toBe(2); // the editor and the question, each with an entry
    expect(document.body.textContent).toContain('Your draft will be lost.');
    expect(history.state).toEqual({ ...SCREEN, cvSheet: 2 });

    await act(() => clickButton('Keep editing'));
    await settle();
    expect(editor.result()).toBe('open');
    expect(sheets()).toBe(1);
    expect(history.state).toEqual({ ...SCREEN, cvSheet: 1 });

    await act(() => history.back());
    await settle();
    await act(() => clickButton('Discard'));
    await settle();
    expect(editor.result()).toBeNull();
    expect(sheets()).toBe(0);
    expect(history.state).toEqual(SCREEN);
  });

  it('asks on Escape too, and lets a clean sheet go without asking', async () => {
    const dirty = await open<null>(() => <Draft dirty />, null);
    await act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    await settle();
    expect(sheets()).toBe(2);
    await act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); // answers the question with "keep"
    });
    await settle();
    expect(sheets()).toBe(1);
    expect(dirty.result()).toBe('open');
    dirty.close(null); // its own Save/Cancel buttons are not asked about
    await settle();
    expect(dirty.result()).toBeNull();

    const clean = await open<null>(() => <Draft dirty={false} />, null);
    await act(() => history.back());
    await settle();
    expect(clean.result()).toBeNull();
    expect(sheets()).toBe(0);
  });
});
