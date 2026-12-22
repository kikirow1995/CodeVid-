import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CVBoot } from '../../runtime/src/bridge-protocol';
import type { PreviewProject } from '../services';
import { STANDALONE_CHANNEL, bytesToBase64, safeJson } from './export-html';
import { createPreviewService } from './index';
import { asset, messageEvent, project } from './testing';

/** The globals the standalone bootstrap and the runtime use. */
const win = window as unknown as { __CV_BOOT__?: CVBoot; CV?: unknown };

function service() {
  const blobs: Record<string, Blob> = { a1: new Blob([new Uint8Array([0, 1, 254, 255])], { type: 'image/png' }) };
  const fetch = vi.fn(async (url: string) => ({ ok: true, status: 200, text: async () => `/*${url.slice(url.lastIndexOf('/') + 1)}*/` }));
  const svc = createPreviewService({
    assets: { getBlob: async (_p, id) => blobs[id], putBlob: async () => {}, deleteBlob: async () => {} },
    shortcuts: () => ({
      referencedIn: (files) => (Object.values(files).some((f) => f.content.includes('CV.lib.wave')) ? ['wave'] : []),
      codeFor: async (names) => names.map((name) => ({ name, code: 'function (t) { return Math.sin(t); }' })),
    }),
    baseUrl: 'https://app.test/studio/',
    fetch,
    document,
  });
  return { svc, fetch };
}

const piece = (over: Partial<PreviewProject> = {}) =>
  project({
    title: 'Sun & "Moon" </title>',
    assets: [asset({ id: 'a1', name: 'logo.png', size: 4 })],
    files: { 'main.js': { path: 'main.js', content: 'const tag = "</script><b>x</b>"; CV.lib.wave(1);', updatedAt: 0 } },
    ...over,
  });

async function exported(p = piece()) {
  const { svc } = service();
  const blob = await svc.exportStandaloneHtml(p);
  const html = await blob.text();
  return { blob, html, doc: new DOMParser().parseFromString(html, 'text/html') };
}

afterEach(() => {
  delete win.__CV_BOOT__;
  delete win.CV;
  document.body.replaceChildren();
});

describe('exportStandaloneHtml', () => {
  it('writes one HTML file: asset data, then the bootstrap, then the runtime', async () => {
    const { blob, html, doc } = await exported();
    expect(blob.type).toBe('text/html;charset=utf-8');
    const data = html.indexOf('<script type="application/json" id="cv-standalone-assets">');
    const bootstrap = html.indexOf('//# sourceURL=codevid-standalone.js');
    const runtime = html.indexOf('/*codevid.js*/');
    expect(data).toBeGreaterThan(0);
    expect(data).toBeLessThan(bootstrap);
    expect(bootstrap).toBeLessThan(runtime);
    expect(doc.title).toBe('Sun & "Moon" </title>');
    const scripts = [...doc.querySelectorAll('script')];
    expect(scripts.map((s) => s.getAttribute('type') ?? 'classic')).toEqual(['application/json', 'classic', 'classic', 'classic', 'classic']);
    expect(scripts.at(-1)!.textContent).toContain('const tag = "<\\/script><b>x</b>";');
  });

  it('takes data files along and leaves notes out', async () => {
    const file = (path: string, content: string) => ({ path, content, updatedAt: 0 });
    const files = { 'main.js': file('main.js', 'CV.stage()'), 'data.json': file('data.json', '{"a":1}'), 'notes.md': file('notes.md', 'private idea') };
    const { html, doc } = await exported(piece({ assets: [], files }));
    const embedded = JSON.parse(doc.getElementById('cv-standalone-assets')!.textContent!) as { name: string; b64: string }[];
    expect(embedded.map((e) => [e.name, atob(e.b64)])).toEqual([['data.json', '{"a":1}']]);
    expect(html).not.toContain('private idea');
  });

  it('embeds the assets so the bootstrap can rebuild them, and sets a standalone boot', async () => {
    const { doc } = await exported();
    const data = doc.getElementById('cv-standalone-assets')!;
    expect(JSON.parse(data.textContent!)).toEqual([{ name: 'logo.png', mime: 'image/png', kind: 'image', size: 4, b64: bytesToBase64(new Uint8Array([0, 1, 254, 255])) }]);
    const el = document.createElement('script');
    el.type = 'application/json';
    el.id = 'cv-standalone-assets';
    el.textContent = data.textContent;
    document.body.appendChild(el);

    const code = [...doc.querySelectorAll('script')].find((s) => s.textContent!.includes('__CV_BOOT__'))!.textContent!;
    // Tests only: the app itself never evaluates code (its CSP forbids it).
    new Function(code)();
    const boot = win.__CV_BOOT__!;
    expect(Object.keys(boot).sort()).toEqual(['aspect', 'assets', 'autoplay', 'channel', 'device', 'durationHint', 'epoch', 'libs', 'mode', 'muted', 'seed', 'style', 'title', 'v', 'volume']);
    expect(boot).toMatchObject({ v: 1, channel: STANDALONE_CHANNEL, mode: 'interactive', autoplay: true, muted: false, aspect: '16:9', seed: 42, durationHint: 8, libs: ['wave'] });
    expect(boot.assets).toHaveLength(1);
    expect(boot.assets[0]).toMatchObject({ name: 'logo.png', mime: 'image/png', kind: 'image', size: 4 });
    expect([...new Uint8Array(boot.assets[0].buffer)]).toEqual([0, 1, 254, 255]);

    // Audio lock → a "Tap to play with sound" button; tapping unlocks and removes it.
    const unlock = vi.fn();
    win.CV = { audio: { unlock } };
    window.dispatchEvent(messageEvent({}, { type: 'cv:audio-locked', channel: STANDALONE_CHANNEL, locked: true }));
    expect(document.querySelector('button')).toBeNull();
    window.dispatchEvent(messageEvent(window, { type: 'cv:audio-locked', channel: STANDALONE_CHANNEL, locked: true }));
    const button = document.querySelector('button')!;
    expect(button.textContent).toContain('Tap to play with sound');
    button.click();
    expect(unlock).toHaveBeenCalledOnce();
    expect(document.querySelector('button')).toBeNull();

    // When the runtime already shows its own pill, the bootstrap adds nothing.
    const pill = document.createElement('div');
    pill.setAttribute('aria-label', 'Tap for sound');
    document.body.appendChild(pill);
    window.dispatchEvent(messageEvent(window, { type: 'cv:audio-locked', channel: STANDALONE_CHANNEL, locked: true }));
    expect(document.querySelector('button')).toBeNull();
  });

  it('keeps JSON safe inside a script element', () => {
    expect(safeJson({ a: '</script><!--', b: '\u2028' })).toBe('{"a":"\\u003c/script>\\u003c!--","b":"\\u2028"}');
  });
});
