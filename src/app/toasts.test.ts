import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearToasts, dismiss, MAX_VISIBLE_TOASTS, show } from './toasts';
import { settings, toasts } from './state';
import { DEFAULT_SETTINGS } from './defaults';

describe('toasts', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    clearToasts();
  });
  afterEach(() => {
    clearToasts();
    vi.useRealTimers();
    settings.value = DEFAULT_SETTINGS;
  });

  it('keeps at most three visible, dropping the oldest', () => {
    for (let i = 1; i <= 5; i++) show(`message ${i}`);
    expect(toasts.value).toHaveLength(MAX_VISIBLE_TOASTS);
    expect(toasts.value.map((t) => t.message)).toEqual(['message 3', 'message 4', 'message 5']);
  });

  it('auto-dismisses by kind and supports sticky toasts', () => {
    show('saved', 'success');
    show('stay', 'warn', { timeoutMs: 0 });
    vi.advanceTimersByTime(3100);
    expect(toasts.value.map((t) => t.message)).toEqual(['stay']);
    vi.advanceTimersByTime(60_000);
    expect(toasts.value.map((t) => t.message)).toEqual(['stay']);
    dismiss(toasts.value[0].id);
    expect(toasts.value).toEqual([]);
  });

  it('refreshes an identical toast instead of stacking it', () => {
    const a = show('offline', 'warn');
    vi.advanceTimersByTime(4000);
    const b = show('offline', 'warn');
    expect(b).toBe(a);
    expect(toasts.value).toHaveLength(1);
    vi.advanceTimersByTime(4000);
    expect(toasts.value).toHaveLength(1);
  });

  it('dismisses when its action runs', () => {
    const run = vi.fn();
    show('ready', 'success', { action: { label: 'Open', run } });
    toasts.value[0].action!.run();
    expect(run).toHaveBeenCalledOnce();
    expect(toasts.value).toEqual([]);
  });

  it('never shows API keys', () => {
    settings.value = { ...DEFAULT_SETTINGS, connection: { mode: 'api', apiKey: 'my-custom-gateway-key-123' } };
    show('Failed with sk-ant-api03-abcdefghijklmnop and my-custom-gateway-key-123', 'error');
    expect(toasts.value[0].message).not.toContain('abcdefghijklmnop');
    expect(toasts.value[0].message).not.toContain('my-custom-gateway-key-123');
  });

  it('ignores empty messages and clips very long ones', () => {
    expect(show('   ')).toBe('');
    show('x'.repeat(1000));
    expect(toasts.value[0].message.length).toBeLessThanOrEqual(280);
  });
});
