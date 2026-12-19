/**
 * CV.debug: FPS meter (stage overlay at ORDER.debug, or a small DOM badge when there is no stage),
 * a design-unit grid with labels, and debug logging (also shown under the meter). Nothing is drawn
 * in record mode so exports stay clean.
 */
import type { CVApi, Off } from '../api';
import { ORDER } from '../kernel';
import { stringifyArgs } from './stringify';
import { isNum } from './util';
import type { CoreKernel } from './kernel-impl';

export type DebugApi = CVApi['debug'] & { readonly fpsOn: boolean };

export function createDebug(k: CoreKernel): DebugApi {
  let fpsOn = false;
  let offMeter: Off | null = null;
  let offBadge: Off | null = null;
  let badge: HTMLDivElement | null = null;
  let offGrid: Off | null = null;
  let gridStep = 100;
  const lines: string[] = [];
  let lastBadge = -Infinity;
  const exportMode = k.mode === 'record';

  const fpsText = () => (k.driver.manual ? 'virtual' : `${Math.round(k.driver.fps)} fps`);

  function drawMeter(ctx: CanvasRenderingContext2D): void {
    const st = k.currentStage;
    if (!st || exportMode) return;
    // Readable on small previews too: at least ~11 CSS px text.
    const cssPerUnit = (st.display.clientHeight || st.bufferHeight) / st.height;
    const s = Math.max(st.height / 1080, 0.55 / Math.max(1e-3, cssPerUnit));
    const pad = 14 * s;
    const lh = 26 * s;
    const rows = [`${fpsText()}`, `t ${k.clock.time.toFixed(2)}s  f ${k.clock.frame}${k.clock.playing ? '' : '  paused'}`, ...lines];
    ctx.font = `600 ${20 * s}px ui-monospace, SFMono-Regular, Menlo, monospace`;
    let w = 0;
    for (const r of rows) w = Math.max(w, ctx.measureText(r).width);
    const x = 24 * s;
    const y = 24 * s;
    const bw = w + pad * 2;
    const bh = rows.length * lh + pad * 1.4;
    ctx.fillStyle = 'rgba(8, 10, 16, 0.78)';
    ctx.beginPath();
    if (typeof ctx.roundRect === 'function') ctx.roundRect(x, y, bw, bh, 12 * s);
    else ctx.rect(x, y, bw, bh);
    ctx.fill();
    ctx.textBaseline = 'top';
    rows.forEach((r, i) => {
      const fps = k.driver.fps;
      ctx.fillStyle = i === 0 && !k.driver.manual ? (fps >= 50 ? '#5ee39a' : fps >= 30 ? '#ffd166' : '#ff6b6b') : i > 1 ? '#b8c0d6' : '#e8ecf4';
      ctx.fillText(r, x + pad, y + pad * 0.7 + i * lh);
    });
  }

  function updateBadge(): void {
    if (!badge) return;
    const now = k.real.now();
    if (now - lastBadge < 250) return;
    lastBadge = now;
    badge.textContent = `${fpsText()} · t ${k.clock.time.toFixed(2)}s`;
  }

  function drawGrid(ctx: CanvasRenderingContext2D): void {
    const st = k.currentStage;
    if (!st || exportMode) return;
    const step = gridStep;
    const s = st.height / 1080;
    ctx.lineWidth = 1 / st.scale;
    ctx.font = `${14 * s}px ui-monospace, Menlo, monospace`;
    ctx.textBaseline = 'top';
    for (let x = 0, i = 0; x <= st.width + 0.01; x += step, i++) {
      ctx.strokeStyle = i % 5 === 0 ? 'rgba(255,255,255,0.28)' : 'rgba(255,255,255,0.1)';
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, st.height);
      ctx.stroke();
      if (i % 5 === 0) {
        ctx.fillStyle = 'rgba(255,255,255,0.55)';
        ctx.fillText(String(Math.round(x)), x + 4 * s, 4 * s);
      }
    }
    for (let y = 0, i = 0; y <= st.height + 0.01; y += step, i++) {
      ctx.strokeStyle = i % 5 === 0 ? 'rgba(255,255,255,0.28)' : 'rgba(255,255,255,0.1)';
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(st.width, y);
      ctx.stroke();
      if (i % 5 === 0 && y > 0) {
        ctx.fillStyle = 'rgba(255,255,255,0.55)';
        ctx.fillText(String(Math.round(y)), 4 * s, y + 4 * s);
      }
    }
    ctx.strokeStyle = 'rgba(255, 79, 154, 0.55)';
    ctx.lineWidth = 2 / st.scale;
    ctx.beginPath();
    ctx.moveTo(st.cx, 0);
    ctx.lineTo(st.cx, st.height);
    ctx.moveTo(0, st.cy);
    ctx.lineTo(st.width, st.cy);
    ctx.stroke();
  }

  const api = {
    get fpsOn() {
      return fpsOn;
    },
    fps(show = true): void {
      const on = show !== false;
      if (on === fpsOn) return;
      fpsOn = on;
      if (on) {
        offMeter = k.on('draw', drawMeter, ORDER.debug);
        if (!k.currentStage && !exportMode) {
          badge = document.createElement('div');
          badge.style.cssText =
            'position:fixed;left:8px;top:8px;z-index:2147483647;padding:4px 8px;border-radius:8px;background:rgba(8,10,16,.78);' +
            'color:#e8ecf4;font:600 12px ui-monospace,Menlo,monospace;pointer-events:none';
          (document.body ?? document.documentElement).appendChild(badge);
          offBadge = k.driver.onFrameEnd(updateBadge);
        }
      } else {
        offMeter?.();
        offBadge?.();
        badge?.remove();
        offMeter = offBadge = null;
        badge = null;
      }
      k.requestRender();
    },
    log(...args: unknown[]): void {
      k.log('debug', ...args);
      lines.push(stringifyArgs(args, 80));
      if (lines.length > 6) lines.shift();
      k.requestRender();
    },
    grid(show = true, step?: number): void {
      if (isNum(step) && step >= 4) gridStep = step;
      offGrid?.();
      offGrid = null;
      if (show !== false) {
        k.stage();
        offGrid = k.on('draw', drawGrid, ORDER.debug - 1);
      }
      k.requestRender();
    },
  };
  return api;
}
