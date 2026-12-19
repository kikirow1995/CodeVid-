import { describe, expect, it } from 'vitest';
import { Overlays } from './overlays';

function fakeCtx(width = 160, height = 90) {
  const fills: string[] = [];
  const ctx = {
    canvas: { width, height },
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    fillStyle: '',
    save() {},
    restore() {},
    setTransform() {},
    fillRect(x: number, y: number, w: number, h: number) {
      fills.push(`${ctx.globalCompositeOperation} ${ctx.fillStyle} ${ctx.globalAlpha.toFixed(2)} ${x},${y},${w},${h}`);
    },
  };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, fills };
}

describe('Overlays fades', () => {
  it('fadeTo eases from clear to the color over its duration', () => {
    const o = new Overlays();
    o.fadeTo(2, '#000', 1);
    expect(o.fadeAlpha(1.9)).toBe(0);
    expect(o.fadeAlpha(2)).toBe(0);
    expect(o.fadeAlpha(2.5)).toBeCloseTo(0.5, 5);
    expect(o.fadeAlpha(3)).toBe(1);
    expect(o.fadeAlpha(30)).toBe(1);
  });

  it('fadeFrom continues from the current coverage, or from fully covered', () => {
    const o = new Overlays();
    o.fadeFrom(0, 'white', 2);
    expect(o.fadeAlpha(0)).toBe(1);
    expect(o.fadeAlpha(1)).toBeCloseTo(0.5, 5);
    expect(o.fadeAlpha(2)).toBe(0);
    o.fadeTo(5, '#000', 1);
    o.fadeFrom(5.5, '#000', 1);
    expect(o.fadeAlpha(5.5)).toBeCloseTo(0.5, 5);
    expect(o.fadeAlpha(6.5)).toBe(0);
  });

  it('is a pure function of time and drops future segments on rewind', () => {
    const o = new Overlays();
    o.fadeTo(2, '#000', 1);
    o.fadeFrom(4, '#000', 1);
    const a = [o.fadeAlpha(4.5), o.fadeAlpha(2.25), o.fadeAlpha(4.5)];
    expect(a[0]).toBe(a[2]);
    o.rewind(1);
    expect(o.fadeAlpha(3)).toBe(0);
  });

  it('draws the fade color at its coverage with an identity transform', () => {
    const o = new Overlays();
    const { ctx, fills } = fakeCtx();
    o.fadeTo(0, 'red', 1);
    o.draw(ctx, 0.5);
    expect(fills).toEqual(['source-over rgb(255,0,0) 0.50 0,0,160,90']);
  });
});

describe('Overlays flashes', () => {
  it('flashes start at full strength and decay to nothing', () => {
    const o = new Overlays();
    o.flash(1, undefined, undefined);
    const a = fakeCtx();
    o.draw(a.ctx, 1);
    expect(a.fills).toHaveLength(1);
    expect(a.fills[0]).toContain('screen rgb(255,255,255) 1.00');
    const b = fakeCtx();
    o.draw(b.ctx, 1.3);
    expect(b.fills).toEqual([]);
  });

  it('light flashes screen, dark flashes paint normally', () => {
    const o = new Overlays();
    o.flash(0, '#ff3366', 0.5);
    o.flash(0, 'black', 0.5);
    const a = fakeCtx();
    o.draw(a.ctx, 0);
    expect(a.fills).toHaveLength(2);
    expect(a.fills[0]).toContain('screen rgb(255,51,102)');
    expect(a.fills[1]).toContain('source-over rgb(0,0,0)');
  });

  it('replays after seeking back and de-duplicates identical re-adds', () => {
    const o = new Overlays();
    o.flash(1, '#fff', 0.25);
    o.flash(1, '#fff', 0.25);
    const late = fakeCtx();
    o.draw(late.ctx, 2);
    expect(late.fills).toEqual([]);
    const back = fakeCtx();
    o.draw(back.ctx, 1.05);
    expect(back.fills).toHaveLength(1);
  });

  it('tolerates bad colors and durations', () => {
    const o = new Overlays();
    o.flash(0, 'not-a-color', Number.NaN);
    const { ctx, fills } = fakeCtx();
    o.draw(ctx, 0.1);
    expect(fills).toHaveLength(1);
    expect(fills[0]).toContain('rgb(255,255,255)');
  });
});
