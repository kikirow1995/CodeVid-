import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chooseSaveStrategy, safeFilename, saveBlob } from './save-file';
import { prefetchDownloads, resetDownloadsForTests } from './claude-host';

type Nav = { share?: unknown; canShare?: unknown };

const setUA = (ua: string) => Object.defineProperty(navigator, 'userAgent', { value: ua, configurable: true });
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const DESKTOP = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';

describe('chooseSaveStrategy', () => {
  it.each([
    [{ inClaudeApp: true, canShareFiles: true, touch: true }, 'claude-downloads'],
    [{ inClaudeApp: false, canShareFiles: true, touch: true }, 'web-share'],
    [{ inClaudeApp: false, canShareFiles: true, touch: false }, 'download-link'],
    [{ inClaudeApp: false, canShareFiles: false, touch: true }, 'download-link'],
  ] as const)('%j → %s', (env, expected) => {
    expect(chooseSaveStrategy(env)).toBe(expected);
  });
});

describe('safeFilename', () => {
  it('drops folders and illegal characters', () => {
    expect(safeFilename('../a/b:c?.mp4')).toBe('bc.mp4');
    expect(safeFilename('')).toBe('codevid-export');
  });
});

describe('saveBlob', () => {
  const nav = navigator as unknown as Nav;
  let click: ReturnType<typeof vi.fn<() => void>>;

  beforeEach(() => {
    click = vi.fn<() => void>();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(click);
    URL.createObjectURL = vi.fn(() => 'blob:test');
    URL.revokeObjectURL = vi.fn();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    delete nav.share;
    delete nav.canShare;
    delete (window as { claude?: unknown }).claude;
    resetDownloadsForTests();
    setUA(DESKTOP);
  });

  it('shares on phones synchronously inside the tap', async () => {
    setUA(IPHONE);
    const share = vi.fn(() => Promise.resolve());
    nav.share = share;
    nav.canShare = vi.fn(() => true);
    const pending = saveBlob(new Blob(['x'], { type: 'video/mp4' }), 'clip.mp4', { inClaudeApp: false });
    // Called before the first await: the user activation is still valid.
    expect(share).toHaveBeenCalledOnce();
    const arg = (share.mock.calls[0] as unknown as [ShareData])[0];
    expect(arg.files?.[0].name).toBe('clip.mp4');
    expect(arg.files?.[0].type).toBe('video/mp4');
    expect(await pending).toEqual({ outcome: 'shared' });
    expect(click).not.toHaveBeenCalled();
  });

  it('reports a dismissed share sheet and an expired gesture', async () => {
    setUA(IPHONE);
    nav.canShare = vi.fn(() => true);
    nav.share = vi.fn(() => Promise.reject(Object.assign(new Error('x'), { name: 'AbortError' })));
    expect((await saveBlob(new Blob(['x']), 'a.mp4', { inClaudeApp: false })).outcome).toBe('cancelled');
    nav.share = vi.fn(() => Promise.reject(Object.assign(new Error('x'), { name: 'NotAllowedError' })));
    expect((await saveBlob(new Blob(['x']), 'a.mp4', { inClaudeApp: false })).outcome).toBe('needs-gesture');
  });

  it('falls back to a download link when sharing fails or is unsupported', async () => {
    setUA(IPHONE);
    nav.canShare = vi.fn(() => true);
    nav.share = vi.fn(() => Promise.reject(new TypeError('unsupported')));
    expect((await saveBlob(new Blob(['x']), 'a.mp4', { inClaudeApp: false })).outcome).toBe('downloaded');
    expect(click).toHaveBeenCalledOnce();
    nav.canShare = vi.fn(() => false);
    expect((await saveBlob(new Blob(['x']), 'p.codevid.json', { inClaudeApp: false })).outcome).toBe('downloaded');
  });

  it('downloads on desktop even when sharing exists', async () => {
    setUA(DESKTOP);
    nav.canShare = vi.fn(() => true);
    nav.share = vi.fn();
    expect((await saveBlob(new Blob(['x']), 'a.html', { inClaudeApp: false })).outcome).toBe('downloaded');
    expect(nav.share).not.toHaveBeenCalled();
    expect(click).toHaveBeenCalledOnce();
  });

  it('uses the Claude downloads capability inside an artifact', async () => {
    const save = vi.fn(() => Promise.resolve({ status: 'saved' }));
    (window as { claude?: unknown }).claude = { use: vi.fn(() => Promise.resolve({ save })) };
    await prefetchDownloads();
    const pending = saveBlob(new Blob(['x']), 'clip.mp4', { inClaudeApp: true });
    expect(save).toHaveBeenCalledOnce();
    expect(await pending).toEqual({ outcome: 'saved', message: 'Saved clip.mp4.' });
    save.mockImplementationOnce(() => Promise.reject({ code: 'declined' }));
    expect((await saveBlob(new Blob(['x']), 'clip.mp4', { inClaudeApp: true })).outcome).toBe('cancelled');
  });

  it('says what to do when Claude refuses a file', async () => {
    const save = vi.fn(() => Promise.resolve({ status: 'saved' }));
    (window as { claude?: unknown }).claude = { use: vi.fn(() => Promise.resolve({ save })) };
    await prefetchDownloads();
    const refused = (code: string, name: string) => {
      save.mockImplementationOnce(() => Promise.reject({ code }));
      return saveBlob(new Blob(['x']), name, { inClaudeApp: true });
    };
    const saying = (message: RegExp) => ({ message: expect.stringMatching(message) });
    // Older iPhones make a MOV when the export has sound: the other method makes an MP4.
    expect(await refused('not_signed', 'clip.mov')).toMatchObject(saying(/Real-time method to get an MP4/));
    expect(await refused('host_unavailable', 'clip.mp4')).toMatchObject(saying(/in a browser or on a computer/));
    expect(await refused('extension_not_enabled', 'a.html')).toMatchObject(saying(/can't save this file type/));
  });

  it('explains when Claude cannot save files', async () => {
    (window as { claude?: unknown }).claude = { use: vi.fn(() => Promise.resolve(null)) };
    const r = await saveBlob(new Blob(['x']), 'clip.mp4', { inClaudeApp: true });
    expect(r.outcome).toBe('unavailable');
  });
});
