import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProjectSummary } from '../types';

/** Each "window" gets its own copy of the app's modules, like a page load; they share one store. */
function memoryStore(limit = Infinity) {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (v.length > limit) throw new DOMException('full', 'QuotaExceededError');
      map.set(k, v);
    },
  };
}

async function openWindow(store: ReturnType<typeof memoryStore>, opts: { keepRoute?: boolean; now?: () => number } = {}) {
  vi.resetModules();
  const [keep, flow, studio, state] = await Promise.all([import('./keep-drafts'), import('./projects/create-flow'), import('./studio/store'), import('../app/state')]);
  keep.keepDrafts({ store, ...opts });
  return { ...flow, ...studio, ...state };
}

const leave = () => window.dispatchEvent(new Event('pagehide'));

describe('keepDrafts', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    location.hash = '';
  });
  afterEach(() => {
    vi.useRealTimers();
    location.hash = '';
  });

  it('puts a half-written prompt and its kind back after a reload', async () => {
    const store = memoryStore();
    const a = await openWindow(store);
    a.draftPrompt.value = 'A fox learns to';
    a.draftChoice.value = 'movie';
    vi.advanceTimersByTime(500);
    const b = await openWindow(store);
    expect(b.draftPrompt.value).toBe('A fox learns to');
    expect(b.draftChoice.value).toBe('movie');
  });

  it('keeps the message, its attachments and settings of each project', async () => {
    const store = memoryStore();
    const a = await openWindow(store);
    a.composerDraft('p1').value = { text: 'slower, please', attachments: ['img1'], overrides: { durationSec: 20 } };
    void a.composerDraft('p2').value; // opened, nothing typed
    leave();
    const b = await openWindow(store);
    expect(b.composerDraft('p1').value).toEqual({ text: 'slower, please', attachments: ['img1'], overrides: { durationSec: 20 } });
    expect(b.composerDraft('p2').value.text).toBe('');
    expect(JSON.parse(store.map.get('codevid:drafts')!).composer).not.toHaveProperty('p2');
  });

  it('forgets a prompt once it was sent', async () => {
    const store = memoryStore();
    const a = await openWindow(store);
    a.draftPrompt.value = 'A neon title';
    vi.advanceTimersByTime(500);
    a.draftPrompt.value = '';
    vi.advanceTimersByTime(500);
    expect((await openWindow(store)).draftPrompt.value).toBe('');
  });

  it('keeps unsaved code with the revision it started from, so a newer version by Claude still shows', async () => {
    const store = memoryStore();
    const a = await openWindow(store);
    a.setCodeDraft('p1', 'main.js', 'CV.duration(5);', 111);
    a.setCodeDraft('p1', 'main.js', 'CV.duration(6);', 222);
    vi.advanceTimersByTime(500);
    const b = await openWindow(store);
    expect(b.codeDrafts.value).toEqual({ p1: { 'main.js': { text: 'CV.duration(6);', base: 111 } } });
    b.setCodeDraft('p1', 'main.js', undefined);
    vi.advanceTimersByTime(500);
    expect((await openWindow(store)).codeDrafts.value).toEqual({});
  });

  it('drops the drafts of deleted projects', async () => {
    const store = memoryStore();
    const a = await openWindow(store);
    a.appReady.value = true;
    a.projectList.value = [{ id: 'alive' } as ProjectSummary];
    a.composerDraft('alive').value = { text: 'x', attachments: [], overrides: null };
    a.composerDraft('gone').value = { text: 'y', attachments: [], overrides: null };
    leave();
    expect(Object.keys(JSON.parse(store.map.get('codevid:drafts')!).composer)).toEqual(['alive']);
  });

  it('a second window that typed nothing leaves the first one’s drafts alone', async () => {
    const store = memoryStore();
    const a = await openWindow(store, { keepRoute: true });
    a.draftPrompt.value = 'Mine';
    vi.advanceTimersByTime(500);
    store.map.set('codevid:drafts', store.map.get('codevid:drafts')!.replace('Mine', 'Mine, edited in window one'));
    await openWindow(store, { keepRoute: true });
    leave(); // both windows hear it here; the second only refreshes the time and screen
    expect(store.map.get('codevid:drafts')).toContain('Mine');
  });

  it('keeps the words when there is no room for the code', async () => {
    const store = memoryStore(400);
    const a = await openWindow(store);
    a.setCodeDraft('p1', 'main.js', 'x'.repeat(1000), 1);
    a.draftPrompt.value = 'Keep me';
    vi.advanceTimersByTime(500);
    const b = await openWindow(store);
    expect(b.draftPrompt.value).toBe('Keep me');
    expect(b.codeDrafts.value).toEqual({});
  });

  it('starts clean from anything unreadable, and without storage', async () => {
    const store = memoryStore();
    for (const junk of ['{', '7', '[]', '{"create":{"text":4},"composer":{"p":{"text":1},"q":7},"code":{"p":{"a.js":"text"}}}', '{"create":{"text":"ok","choice":"spaceship"}}']) {
      store.map.set('codevid:drafts', junk);
      const w = await openWindow(store);
      expect(w.codeDrafts.value).toEqual({});
      expect(w.draftChoice.value).toBeNull();
      expect(w.composerDraft('p').value).toEqual({ text: '', attachments: [], overrides: null });
    }
    const keep = await import('./keep-drafts');
    expect(() => keep.keepDrafts({ store: { getItem: () => { throw new Error('blocked'); }, setItem: () => undefined } })).not.toThrow();
  });

  it('inside Claude, a page that reloads returns to its screen; one opened later starts at home', async () => {
    const store = memoryStore();
    let t = 1_000_000;
    const now = () => t;
    await openWindow(store, { keepRoute: true, now });
    location.hash = '#/studio/p1/code';
    leave();
    location.hash = '';
    t += 3000;
    await openWindow(store, { keepRoute: true, now });
    expect(location.hash).toBe('#/studio/p1/code');
    leave();
    location.hash = '';
    t += 60_000;
    await openWindow(store, { keepRoute: true, now });
    expect(location.hash).toBe('');
  });
});
