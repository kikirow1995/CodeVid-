/**
 * exportStandaloneHtml: one self-contained HTML file that plays anywhere (no app, no network
 * needed): the interactive document plus, before the runtime, a JSON element with the assets
 * (base64) and a small bootstrap that rebuilds their ArrayBuffers and sets window.__CV_BOOT__
 * (channel 'standalone', interactive, autoplay). When audio is locked, the runtime shows its own
 * "Tap for sound" pill; as a fallback for runtimes that instead post cv:audio-locked to their own
 * window at top level, the bootstrap shows a minimal "Tap to play with sound" button (never both).
 * Only project data goes in — never settings or keys.
 */
import type { PreviewProject } from '../services';
import { scriptTag } from './assemble';
import type { AssetBlob } from './boot';
import type { PreviewContext } from './context';
import { seedFromId } from './seed';

export const STANDALONE_CHANNEL = 'standalone';
const ASSETS_ELEMENT_ID = 'cv-standalone-assets';

export interface EncodedAsset {
  name: string;
  mime: string;
  kind: string;
  size: number;
  b64: string;
}

/** JSON that is also safe inside an HTML <script> element (no "<", no line separators). */
export function safeJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}

export function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  return btoa(bin);
}

/** Base64 of a blob (FileReader is native and fast; the fallback works everywhere). */
export function blobToBase64(blob: Blob): Promise<string> {
  if (typeof FileReader === 'function') {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => {
        const s = String(r.result ?? '');
        resolve(s.slice(s.indexOf(',') + 1));
      };
      r.onerror = () => reject(r.error ?? new Error('The asset could not be read.'));
      r.readAsDataURL(blob);
    });
  }
  return blob.arrayBuffer().then((b) => bytesToBase64(new Uint8Array(b)));
}

export async function encodeAssets(blobs: readonly AssetBlob[]): Promise<EncodedAsset[]> {
  return Promise.all(
    blobs.map(async ({ meta, blob }) => ({
      name: meta.name,
      mime: meta.mime || blob.type || 'application/octet-stream',
      kind: meta.kind,
      size: blob.size,
      b64: await blobToBase64(blob),
    })),
  );
}

/** Static boot fields baked into the file. */
export function standaloneConfig(project: PreviewProject, libs: readonly string[]) {
  return {
    aspect: project.aspect,
    seed: project.seed ?? seedFromId(project.id),
    style: project.style,
    durationHint: project.durationSec !== undefined && project.durationSec > 0 ? project.durationSec : undefined,
    title: project.title,
    libs: [...libs],
  };
}

/** ES5 bootstrap that runs before the runtime. Values arrive through safeJson only. */
export function standaloneBootstrap(config: ReturnType<typeof standaloneConfig>): string {
  return `(function () {
  'use strict';
  var cfg = ${safeJson(config)};
  var list = [];
  try {
    var el = document.getElementById(${safeJson(ASSETS_ELEMENT_ID)});
    list = JSON.parse((el && el.textContent) || '[]');
  } catch (e) {
    console.error('[CodeVid] The embedded assets could not be read.', e);
  }
  var assets = [];
  for (var i = 0; i < list.length; i++) {
    var a = list[i];
    try {
      var bin = atob(a.b64), bytes = new Uint8Array(bin.length);
      for (var j = 0; j < bin.length; j++) bytes[j] = bin.charCodeAt(j);
      assets.push({ name: a.name, mime: a.mime, kind: a.kind, size: bytes.length, buffer: bytes.buffer });
    } catch (e) {
      console.error('[CodeVid] Asset "' + a.name + '" could not be decoded.', e);
    }
  }
  function media(q) {
    try { return window.matchMedia(q).matches; } catch (e) { return false; }
  }
  var boot = {
    v: 1, channel: ${safeJson(STANDALONE_CHANNEL)}, mode: 'interactive', aspect: cfg.aspect, seed: cfg.seed,
    muted: false, volume: 1, autoplay: true, style: cfg.style, title: cfg.title,
    assets: assets, libs: cfg.libs, epoch: Date.now(),
    device: { touch: media('(pointer: coarse)'), reducedMotion: media('(prefers-reduced-motion: reduce)'), pixelRatio: window.devicePixelRatio || 1 }
  };
  if (cfg.durationHint) boot.durationHint = cfg.durationHint;
  window.__CV_BOOT__ = boot;

  var overlay = null;
  function hide() {
    if (overlay && overlay.parentNode) overlay.parentNode.removeChild(overlay);
    overlay = null;
  }
  function show() {
    // The runtime draws its own "Tap for sound" pill when it can: never show two.
    if (overlay || !document.body || document.querySelector('[aria-label="Tap for sound"]')) return;
    overlay = document.createElement('button');
    overlay.type = 'button';
    overlay.setAttribute('aria-label', 'Tap to play with sound');
    overlay.style.cssText = 'position:fixed;left:0;top:0;width:100%;height:100%;z-index:2147483647;margin:0;padding:0;border:0;' +
      'background:linear-gradient(rgba(0,0,0,0) 45%,rgba(0,0,0,.55));display:flex;align-items:flex-end;justify-content:center;cursor:pointer;' +
      '-webkit-tap-highlight-color:transparent;';
    var pill = document.createElement('span');
    pill.textContent = '\\u25B6\\uFE0E  Tap to play with sound';
    pill.style.cssText = 'margin-bottom:max(32px,env(safe-area-inset-bottom));min-height:44px;box-sizing:border-box;display:inline-flex;' +
      'align-items:center;padding:12px 22px;border-radius:999px;background:rgba(18,19,24,.82);color:#fff;' +
      'font:600 17px/1.2 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.4);';
    overlay.appendChild(pill);
    overlay.addEventListener('click', function () {
      try {
        var audio = window.CV && window.CV.audio;
        var p = audio && typeof audio.unlock === 'function' ? audio.unlock() : null;
        if (p && typeof p.catch === 'function') p.catch(function () {});
      } catch (e) { /* the runtime also unlocks on any gesture */ }
      hide();
    });
    document.body.appendChild(overlay);
  }
  window.addEventListener('message', function (ev) {
    var d = ev.data;
    if (ev.source !== window || !d || d.channel !== boot.channel || d.type !== 'cv:audio-locked') return;
    if (d.locked) show(); else hide();
  });
})();`;
}

export async function exportStandaloneHtml(ctx: PreviewContext, project: PreviewProject): Promise<Blob> {
  const { blobs } = await ctx.readAssets(project);
  const encoded = await encodeAssets(blobs);
  const built = await ctx.build(project, 'interactive', {
    // A file of its own plays in its own tab: no loop guard needed (or wanted in the code).
    loopGuard: false,
    // The asset data element must precede the bootstrap, which must precede the runtime.
    headPrelude: ({ libs }) =>
      `<script type="application/json" id="${ASSETS_ELEMENT_ID}">${safeJson(encoded)}</script>\n` +
      scriptTag(standaloneBootstrap(standaloneConfig(project, libs)), 'codevid-standalone.js'),
  });
  return new Blob([built.html], { type: 'text/html;charset=utf-8' });
}
