import { describe, expect, it } from 'vitest';
import type { Kernel, StageInternal } from '../kernel';
import { prepareTarget } from './source';

function fakeStage(aspect: number, bufferHeight: number) {
  const display = document.createElement('canvas');
  display.height = bufferHeight;
  display.width = Math.round(bufferHeight * aspect);
  const calls: (number | null)[] = [];
  const stage = {
    display,
    aspect,
    get bufferHeight() {
      return display.height;
    },
    setRenderHeight(px: number | null) {
      calls.push(px);
      if (px) {
        display.height = px;
        display.width = Math.max(2, Math.round((px * aspect) / 2) * 2);
      }
    },
  };
  return { stage: stage as unknown as StageInternal, calls, display };
}

function fakeKernel(stage: StageInternal | null, source: HTMLCanvasElement | null): Kernel {
  return { currentStage: stage, captureSource: () => source } as unknown as Kernel;
}

describe('prepareTarget', () => {
  it('re-renders the stage at exactly the output size in record mode', () => {
    const { stage, calls, display } = fakeStage(16 / 9, 360);
    const target = prepareTarget(fakeKernel(stage, display), { renderAtOutput: true, outputHeight: 1080 });
    expect(target).not.toBeNull();
    expect([target!.width, target!.height]).toEqual([1920, 1080]);
    expect(calls).toEqual([1080]);
    expect(target!.backdrop).toBeNull();
    expect(target!.canvas()).toBe(display);
  });

  it('caps the long side before choosing the render height', () => {
    const { stage, calls, display } = fakeStage(16 / 9, 360);
    const target = prepareTarget(fakeKernel(stage, display), { renderAtOutput: true, outputHeight: 3840 });
    expect([target!.width, target!.height]).toEqual([3840, 2160]);
    expect(calls).toEqual([2160]);
  });

  it('keeps the live resolution for in-preview recordings', () => {
    const { stage, calls, display } = fakeStage(9 / 16, 640);
    const target = prepareTarget(fakeKernel(stage, display), { renderAtOutput: false, outputHeight: null });
    expect(calls).toEqual([]);
    expect([target!.width, target!.height]).toEqual([360, 640]);
  });

  it('does not touch a stage that already renders at the output height', () => {
    const { stage, calls, display } = fakeStage(1, 1080);
    prepareTarget(fakeKernel(stage, display), { renderAtOutput: true, outputHeight: 1080 });
    expect(calls).toEqual([]);
  });

  it('records a raw canvas scaled to the requested height, over the page background', () => {
    const canvas = document.createElement('canvas');
    canvas.width = 800;
    canvas.height = 600;
    document.body.style.backgroundColor = 'rgb(250, 240, 230)';
    document.body.appendChild(canvas);
    try {
      const target = prepareTarget(fakeKernel(null, canvas), { renderAtOutput: true, outputHeight: 720 });
      expect([target!.width, target!.height]).toEqual([960, 720]);
      expect(target!.stage).toBeNull();
      expect(target!.backdrop).toBe('rgb(250, 240, 230)');
    } finally {
      canvas.remove();
      document.body.style.backgroundColor = '';
    }
  });

  it('caps an unspecified output height at 1080', () => {
    const canvas = document.createElement('canvas');
    canvas.width = 2560;
    canvas.height = 1440;
    const target = prepareTarget(fakeKernel(null, canvas), { renderAtOutput: false, outputHeight: null });
    expect([target!.width, target!.height]).toEqual([1920, 1080]);
  });

  it('returns null for DOM-only pieces', () => {
    expect(prepareTarget(fakeKernel(null, null), { renderAtOutput: true, outputHeight: 1080 })).toBeNull();
  });
});
