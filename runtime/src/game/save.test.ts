import { describe, expect, test } from 'vitest';
import type { ModuleCtx } from './context';
import { SaveStore } from './save';

function fakeMod(warnings: string[]): ModuleCtx {
  return { warn: (_key: string, msg: string) => void warnings.push(msg) } as unknown as ModuleCtx;
}

describe('CV.save', () => {
  test('round-trips JSON values, returns copies, falls back for missing keys', () => {
    const warnings: string[] = [];
    const save = new SaveStore(fakeMod(warnings)).api;
    expect(save.get('missing', 7)).toBe(7);
    save.set('best', 120);
    expect(save.get('best', 0)).toBe(120);
    const obj = { level: 3, items: ['key'] };
    save.set('progress', obj);
    obj.level = 99;
    const back = save.get('progress', { level: 0, items: [] as string[] });
    expect(back).toEqual({ level: 3, items: ['key'] });
    back.items.push('sword');
    expect(save.get('progress', { level: 0, items: [] as string[] }).items).toEqual(['key']);
    // A second store (another page load) sees the same data.
    expect(new SaveStore(fakeMod(warnings)).api.get('best', 0)).toBe(120);
    expect(warnings).toEqual([]);
  });

  test('bad keys and unserializable values warn and are ignored', () => {
    const warnings: string[] = [];
    const save = new SaveStore(fakeMod(warnings)).api;
    expect(save.get('', 5)).toBe(5);
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    save.set('cyclic', cyclic);
    expect(save.get('cyclic', 'none')).toBe('none');
    expect(warnings.length).toBe(2);
  });
});
