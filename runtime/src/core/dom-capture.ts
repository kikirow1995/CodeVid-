/**
 * Capture fallback for DOM-only pieces: clone the page with computed styles inlined (so animated
 * values are frozen at this instant), turn canvases/videos/blob images into data URLs, wrap it in
 * an SVG <foreignObject> and rasterize. Web fonts and pseudo-elements are not reproduced.
 */

const SKIP_TAGS = new Set(['SCRIPT', 'NOSCRIPT', 'TEMPLATE', 'LINK', 'META', 'TITLE', 'BASE']);
const MAX_ELEMENTS = 1500;

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

async function urlToDataUrl(url: string, cache: Map<string, Promise<string | null>>): Promise<string | null> {
  let p = cache.get(url);
  if (!p) {
    p = fetch(url)
      .then((res) => res.blob())
      .then(blobToDataUrl)
      .catch(() => null);
    cache.set(url, p);
  }
  return p;
}

function inlineStyle(src: Element, dst: Element): void {
  let cs: CSSStyleDeclaration;
  try {
    cs = getComputedStyle(src);
  } catch {
    return;
  }
  let css = '';
  for (let i = 0; i < cs.length; i++) {
    const name = cs[i];
    if (name.startsWith('animation') || name.startsWith('transition')) continue;
    css += `${name}:${cs.getPropertyValue(name)};`;
  }
  css += 'animation:none;transition:none;';
  dst.setAttribute('style', css);
}

/** Rasterize the document into a width×height canvas. */
export async function snapshotDom(width: number, height: number): Promise<{ canvas: HTMLCanvasElement; error?: string }> {
  const vw = Math.max(1, window.innerWidth || document.documentElement.clientWidth || width);
  const vh = Math.max(1, window.innerHeight || document.documentElement.clientHeight || height);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  const rootBg = getComputedStyle(document.documentElement).backgroundColor;
  const bodyBg = document.body ? getComputedStyle(document.body).backgroundColor : '';
  const isClear = (c: string) => !c || c === 'transparent' || /rgba\([^)]*,\s*0\)$/.test(c);
  ctx.fillStyle = !isClear(bodyBg) ? bodyBg : !isClear(rootBg) ? rootBg : '#000';
  ctx.fillRect(0, 0, width, height);
  const body = document.body;
  if (!body) return { canvas, error: 'no document body' };

  const urlCache = new Map<string, Promise<string | null>>();
  const pending: Promise<void>[] = [];
  let count = 0;

  const cloneNode = (src: Node): Node | null => {
    if (src.nodeType === 3) return document.createTextNode(src.textContent ?? '');
    if (src.nodeType !== 1) return null;
    const el = src as HTMLElement;
    if (SKIP_TAGS.has(el.tagName) || ++count > MAX_ELEMENTS) return null;
    if (el.tagName === 'CANVAS' || el.tagName === 'VIDEO') {
      const img = document.createElement('img');
      inlineStyle(el, img);
      try {
        let url: string;
        if (el.tagName === 'CANVAS') url = (el as HTMLCanvasElement).toDataURL('image/png');
        else {
          const v = el as HTMLVideoElement;
          const c = document.createElement('canvas');
          c.width = v.videoWidth || 2;
          c.height = v.videoHeight || 2;
          c.getContext('2d')?.drawImage(v, 0, 0);
          url = c.toDataURL('image/jpeg', 0.85);
        }
        img.setAttribute('src', url);
      } catch {
        /* tainted: leave empty */
      }
      return img;
    }
    const copy = el.cloneNode(false) as HTMLElement;
    inlineStyle(el, copy);
    if (el.tagName === 'IMG') {
      const src = (el as HTMLImageElement).currentSrc || (el as HTMLImageElement).src;
      copy.removeAttribute('srcset');
      if (src && !src.startsWith('data:')) {
        pending.push(
          urlToDataUrl(src, urlCache).then((d) => {
            if (d) copy.setAttribute('src', d);
            else copy.removeAttribute('src');
          }),
        );
      }
    }
    if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') copy.setAttribute('value', (el as HTMLInputElement).value);
    for (let c = el.firstChild; c; c = c.nextSibling) {
      const k = cloneNode(c);
      if (k) copy.appendChild(k);
    }
    return copy;
  };

  try {
    // XMLSerializer adds the XHTML namespace to HTML elements itself.
    const wrapper = document.createElement('div');
    inlineStyle(body, wrapper);
    wrapper.style.margin = '0';
    wrapper.style.width = `${vw}px`;
    wrapper.style.height = `${vh}px`;
    wrapper.style.overflow = 'hidden';
    for (let c = body.firstChild; c; c = c.nextSibling) {
      const k = cloneNode(c);
      if (k) wrapper.appendChild(k);
    }
    await Promise.all(pending);
    const xhtml = new XMLSerializer().serializeToString(wrapper);
    const svg =
      `<svg xmlns="http://www.w3.org/2000/svg" width="${vw}" height="${vh}" viewBox="0 0 ${vw} ${vh}">` +
      `<foreignObject x="0" y="0" width="100%" height="100%">${xhtml}</foreignObject></svg>`;
    const img = new Image();
    img.decoding = 'sync';
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('the SVG snapshot could not be rendered'));
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    });
    ctx.drawImage(img, 0, 0, width, height);
    return { canvas, error: count > MAX_ELEMENTS ? `DOM snapshot truncated at ${MAX_ELEMENTS} elements` : undefined };
  } catch (err) {
    return { canvas: placeholder(width, height, err instanceof Error ? err.message : String(err)), error: `DOM capture failed: ${err instanceof Error ? err.message : String(err)}` };
  }
}

/** Neutral placeholder frame (dark slate with a short note). */
export function placeholder(width: number, height: number, note: string): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  const ctx = c.getContext('2d')!;
  const g = ctx.createLinearGradient(0, 0, 0, height);
  g.addColorStop(0, '#1b1f2a');
  g.addColorStop(1, '#0d1017');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = 'rgba(255,255,255,0.72)';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `600 ${Math.round(height * 0.06)}px system-ui, -apple-system, sans-serif`;
  ctx.fillText('Preview capture unavailable', width / 2, height * 0.46);
  ctx.fillStyle = 'rgba(255,255,255,0.45)';
  ctx.font = `${Math.round(height * 0.035)}px system-ui, -apple-system, sans-serif`;
  ctx.fillText(note.slice(0, 80), width / 2, height * 0.56);
  return c;
}
